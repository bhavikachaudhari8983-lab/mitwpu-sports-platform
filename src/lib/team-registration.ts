// Team managers (TEAM_MANAGER staff accounts of an institution) register and manage only their own squads:
// create a team for an open tournament's team event, add verified athletes of their institution, lock the squad,
// and request replacements after locking. The organiser approves teams and replacements.
// (Relative imports only.)
import { prisma } from "./prisma";
import { ApiError } from "./api";
import { audit, type Actor } from "./audit";
import { addMember, removeMember, setCaptain, setLocked } from "./teams";
import { newRegNumber, ENTRY_LABEL, type EntryStatus } from "./entries";
import { fromLegacyStatus } from "./tournament-lifecycle";
import { normaliseName } from "./utils";

type Manager = Actor & { type: "STAFF" };

async function managerInstitution(managerId: string): Promise<string> {
  const m = await prisma.staffUser.findUnique({ where: { id: managerId }, select: { role: true, institution: true, institutionId: true, active: true } });
  if (!m || !m.active || m.role !== "TEAM_MANAGER") throw new ApiError(403, "Only team managers can do this.");
  if (!m.institution) throw new ApiError(409, "Your account has no institution set. Ask the organiser to add it.");
  return m.institution;
}

async function ownTeam(teamId: string, managerId: string) {
  const t = await prisma.team.findUnique({ where: { id: teamId }, include: { event: { include: { sport: true, tournament: true } }, members: true } });
  if (!t || t.managerId !== managerId) throw new ApiError(404, "Team not found");
  return t;
}

/** Team events the manager can enter now: open registration, scope allowing other universities (or own university). */
export async function openTeamEvents(managerId: string) {
  const inst = await managerInstitution(managerId);
  const events = await prisma.event.findMany({ where: { active: true, sport: { isTeam: true }, tournament: { isNot: null } }, include: { sport: true, tournament: true }, orderBy: [{ sport: { name: "asc" } }, { name: "asc" }] });
  return events.filter((e) => {
    const t = e.tournament!;
    const stage = fromLegacyStatus(t.status, t.registrationClosesAt);
    const now = new Date();
    if (stage !== "REGISTRATION_OPEN") return false;
    if (t.registrationOpensAt && now < t.registrationOpensAt) return false;
    if (t.registrationClosesAt && now > t.registrationClosesAt) return false;
    return t.scope !== "INTERNAL" || normaliseName(inst) === normaliseName(t.hostInstitution ?? "MIT World Peace University");
  });
}

export async function managerCreateTeam(input: { eventId: string; name: string; shortName: string; coachName: string | null; contactPhone: string | null }, actor: Manager, ip: string | null) {
  const inst = await managerInstitution(actor.id);
  const open = await openTeamEvents(actor.id);
  const ev = open.find((e) => e.id === input.eventId);
  if (!ev) throw new ApiError(409, "Registration for this event isn't open to your institution.");
  if (await prisma.team.findFirst({ where: { eventId: ev.id, name: input.name } })) throw new ApiError(409, "A team with this name is already in the event.", { name: "Already used" });
  if (ev.maxEntries != null && (await prisma.team.count({ where: { eventId: ev.id, status: { in: ["APPROVED", "PENDING_VERIFICATION"] } } })) >= ev.maxEntries) {
    throw new ApiError(409, `${ev.name} is full (${ev.maxEntries} teams).`);
  }
  const t = await prisma.team.create({
    // The team represents the manager's institution record (registry id) when linked; the text is kept for older screens.
    data: { eventId: ev.id, name: input.name.trim(), shortName: input.shortName.trim().toUpperCase(), collegeName: inst, institutionId: (await prisma.staffUser.findUnique({ where: { id: actor.id }, select: { institutionId: true } }))?.institutionId ?? null, managerId: actor.id, coachName: input.coachName?.trim() || null, contactPhone: input.contactPhone?.trim() || null, status: "INCOMPLETE", regNumber: await newRegNumber("TEAM") },
  });
  await prisma.registrationHistory.create({ data: { teamId: t.id, fromStatus: "NONE", toStatus: "INCOMPLETE", reason: "Team created by its manager", actorId: actor.id, actorName: actor.name } });
  await audit({ actor, action: "TEAM_CHANGED", entityType: "Team", entityId: t.id, summary: `Team registered by manager: ${t.name} (${inst}) for ${ev.sport.name} · ${ev.name}`, ip });
  return t;
}

export async function managerAddPlayer(teamId: string, sportsId: string, actor: Manager, ip: string | null) {
  const t = await ownTeam(teamId, actor.id);
  const s = await prisma.student.findUnique({ where: { sportsId: sportsId.trim().toUpperCase() }, select: { id: true } });
  if (!s) throw new ApiError(404, "No approved athlete has this Sports ID.", { sportsId: "Not found" });
  await addMember(t.id, s.id, actor, ip); // checks approval, registration, institution, other squads, roster size
}
export async function managerRemovePlayer(teamId: string, studentId: string, actor: Manager, ip: string | null) {
  const t = await ownTeam(teamId, actor.id);
  await removeMember(t.id, studentId, actor, ip);
}
export async function managerSetCaptain(teamId: string, studentId: string, actor: Manager, ip: string | null) {
  const t = await ownTeam(teamId, actor.id);
  await setCaptain(t.id, studentId, actor, ip);
}

/** Manager submits the squad: it is locked and waits for the organiser's verification. */
export async function managerSubmitTeam(teamId: string, actor: Manager, ip: string | null) {
  const t = await ownTeam(teamId, actor.id);
  if (!["INCOMPLETE", "REJECTED"].includes(t.status)) throw new ApiError(409, `This team is already ${ENTRY_LABEL[t.status as EntryStatus]?.toLowerCase() ?? t.status}.`);
  if (!t.captainId) throw new ApiError(409, "Choose a captain first.");
  await setLocked(t.id, true, actor, ip); // checks the minimum squad size
  await prisma.$transaction([
    prisma.team.update({ where: { id: t.id }, data: { status: "PENDING_VERIFICATION", statusReason: null } }),
    prisma.registrationHistory.create({ data: { teamId: t.id, fromStatus: t.status, toStatus: "PENDING_VERIFICATION", reason: "Squad submitted by the manager", actorId: actor.id, actorName: actor.name } }),
  ]);
}

/** Organiser decides a team: APPROVED / REJECTED / WAITLISTED / WITHDRAWN / DISQUALIFIED (reason needed except approval). */
export async function decideTeam(teamId: string, to: "APPROVED" | "REJECTED" | "WAITLISTED" | "WITHDRAWN" | "DISQUALIFIED", reason: string | null, actor: Manager, ip: string | null) {
  const t = await prisma.team.findUnique({ where: { id: teamId }, include: { event: true } });
  if (!t) throw new ApiError(404, "Team not found");
  const why = reason?.trim() || null;
  if (to !== "APPROVED" && (!why || why.length < 5)) throw new ApiError(400, "Give a reason (at least 5 characters).", { reason: "Required" });
  if (to === "APPROVED" && !t.lockedAt) throw new ApiError(409, "Lock the squad before approving the team.");
  await prisma.$transaction([
    prisma.team.update({ where: { id: teamId }, data: { status: to, statusReason: why } }),
    prisma.registrationHistory.create({ data: { teamId, fromStatus: t.status, toStatus: to, reason: why, actorId: actor.id, actorName: actor.name } }),
  ]);
  await audit({ actor, action: "TEAM_CHANGED", entityType: "Team", entityId: teamId, summary: `${t.name}: ${ENTRY_LABEL[t.status as EntryStatus] ?? t.status} → ${ENTRY_LABEL[to]}`, before: { status: t.status }, after: { status: to }, reason: why, ip });
}

/** After locking, a manager asks to swap a player; nothing changes until the organiser approves. */
export async function requestReplacement(teamId: string, outStudentId: string, inSportsId: string, reason: string, actor: Manager, ip: string | null) {
  const t = await ownTeam(teamId, actor.id);
  if (!t.lockedAt) throw new ApiError(409, "The squad isn't locked: change players directly.");
  if (!t.members.some((m) => m.studentId === outStudentId)) throw new ApiError(400, "That player isn't in the squad.");
  if (reason.trim().length < 5) throw new ApiError(400, "Give a reason (injury, exams…).", { reason: "Required" });
  const incoming = await prisma.student.findUnique({ where: { sportsId: inSportsId.trim().toUpperCase() }, select: { id: true, status: true } });
  if (!incoming || incoming.status !== "APPROVED") throw new ApiError(409, "The replacement must be a verified, approved athlete (enter their Sports ID).", { inSportsId: "Not approved" });
  const r = await prisma.replacementRequest.create({ data: { teamId, outStudentId, inStudentId: incoming.id, reason: reason.trim(), requestedBy: actor.name } });
  await audit({ actor, action: "TEAM_CHANGED", entityType: "ReplacementRequest", entityId: r.id, summary: `${t.name}: replacement requested`, reason, ip });
  return r;
}

/** Organiser approves (swap happens, with all addMember checks) or rejects a replacement. */
export async function decideReplacement(requestId: string, approve: boolean, note: string, actor: Manager, ip: string | null) {
  const r = await prisma.replacementRequest.findUnique({ where: { id: requestId }, include: { team: true } });
  if (!r || r.status !== "PENDING") throw new ApiError(404, "This request is no longer pending.");
  if (approve) {
    await setLocked(r.teamId, false, actor, ip);
    try {
      await removeMember(r.teamId, r.outStudentId, actor, ip);
      await addMember(r.teamId, r.inStudentId, actor, ip);
    } finally {
      await prisma.team.update({ where: { id: r.teamId }, data: { lockedAt: new Date() } });
    }
  }
  await prisma.replacementRequest.update({ where: { id: requestId }, data: { status: approve ? "APPROVED" : "REJECTED", decidedById: actor.id, decidedAt: new Date(), decisionNote: note.trim() || null } });
  await audit({ actor, action: "TEAM_CHANGED", entityType: "ReplacementRequest", entityId: requestId, summary: `${r.team.name}: replacement ${approve ? "approved" : "rejected"}`, reason: note, ip });
}

// Part 9: match operations on the existing Match record (Part 8 fixtures). One controlled state machine with a history
// row for every change, officials with confirmation and replacement history, match-day check-in with eligibility
// exceptions, versioned team sheets checked against the approved squad (Part 7) and eligibility (Part 6), readiness,
// substitutions and incidents. The match's legacy `status` (used by fixtures, standings and public pages) is always
// derived from the operation status here, so the two never disagree.
import { prisma } from "./prisma";
import { ApiError } from "./api";
import { audit, type Actor } from "./audit";
import { ACTIVE_OFFICIAL, DUTY_LABELS, OFFICIAL_DUTIES, configForTournament, dutiesFor, type OfficialDuty } from "./match-config";
import { rulesFor, type Rules } from "./sport-rules";
import { notifyStaff } from "./staff-notifications";

type StaffActor = Actor & { type: "STAFF" };
const actorName = (a: Actor) => (a.type === "SYSTEM" ? "System" : a.name);
const actorId = (a: Actor) => (a.type === "SYSTEM" ? null : a.id);

// ---------------------------------------------------------------- statuses
export const OP_STATUSES = ["SCHEDULED", "CHECK_IN_OPEN", "AWAITING_TEAM_SHEETS", "AWAITING_OFFICIALS", "READY", "IN_PROGRESS", "PERIOD_BREAK", "PAUSED", "SUSPENDED", "COMPLETED", "RESULT_PENDING_REVIEW", "RESULT_APPROVED", "DISPUTED", "POSTPONED", "CANCELLED", "WALKOVER"] as const;
export type OpStatus = (typeof OP_STATUSES)[number];
export const OP_LABEL: Record<OpStatus, string> = {
  SCHEDULED: "Scheduled", CHECK_IN_OPEN: "Check-in open", AWAITING_TEAM_SHEETS: "Awaiting team sheets", AWAITING_OFFICIALS: "Awaiting officials", READY: "Ready",
  IN_PROGRESS: "In progress", PERIOD_BREAK: "Period break", PAUSED: "Paused", SUSPENDED: "Suspended", COMPLETED: "Completed", RESULT_PENDING_REVIEW: "Result pending review",
  RESULT_APPROVED: "Result approved", DISPUTED: "Disputed", POSTPONED: "Postponed", CANCELLED: "Cancelled", WALKOVER: "Walkover",
};
const PRE = ["SCHEDULED", "CHECK_IN_OPEN", "AWAITING_TEAM_SHEETS", "AWAITING_OFFICIALS", "READY"];
export const PRE_MATCH: readonly string[] = PRE;
export const LIVE_OPS: readonly string[] = ["IN_PROGRESS", "PERIOD_BREAK", "PAUSED"];

/** Allowed moves. Anything else is refused. */
export const OP_MOVES: Record<OpStatus, OpStatus[]> = {
  SCHEDULED: ["CHECK_IN_OPEN", "POSTPONED", "CANCELLED", "WALKOVER"],
  CHECK_IN_OPEN: ["AWAITING_TEAM_SHEETS", "AWAITING_OFFICIALS", "READY", "SCHEDULED", "POSTPONED", "CANCELLED", "WALKOVER"],
  AWAITING_TEAM_SHEETS: ["AWAITING_OFFICIALS", "READY", "CHECK_IN_OPEN", "POSTPONED", "CANCELLED", "WALKOVER"],
  AWAITING_OFFICIALS: ["AWAITING_TEAM_SHEETS", "READY", "CHECK_IN_OPEN", "POSTPONED", "CANCELLED", "WALKOVER"],
  READY: ["IN_PROGRESS", "AWAITING_TEAM_SHEETS", "AWAITING_OFFICIALS", "CHECK_IN_OPEN", "POSTPONED", "CANCELLED", "WALKOVER"],
  IN_PROGRESS: ["PERIOD_BREAK", "PAUSED", "SUSPENDED", "COMPLETED"],
  PERIOD_BREAK: ["IN_PROGRESS", "PAUSED", "SUSPENDED", "COMPLETED"],
  PAUSED: ["IN_PROGRESS", "SUSPENDED"],
  SUSPENDED: ["IN_PROGRESS", "POSTPONED", "COMPLETED"],
  COMPLETED: ["RESULT_PENDING_REVIEW"],
  RESULT_PENDING_REVIEW: ["RESULT_APPROVED", "COMPLETED", "DISPUTED"],
  RESULT_APPROVED: ["DISPUTED", "RESULT_PENDING_REVIEW"],
  DISPUTED: ["RESULT_APPROVED", "RESULT_PENDING_REVIEW", "COMPLETED"],
  POSTPONED: ["SCHEDULED", "CANCELLED"],
  CANCELLED: ["SCHEDULED"],
  WALKOVER: ["RESULT_PENDING_REVIEW"],
};

/** The legacy match status kept in step with the operation status (fixtures, standings, public pages read it). */
export function legacyStatusOf(op: OpStatus, prevLegacy: string, resultType?: string | null): string {
  if (PRE.includes(op)) return "SCHEDULED";
  if (op === "IN_PROGRESS" || op === "PERIOD_BREAK" || op === "PAUSED" || op === "SUSPENDED") return "LIVE";
  if (op === "POSTPONED") return "POSTPONED";
  if (op === "CANCELLED") return "CANCELLED";
  if (op === "WALKOVER") return "WALKOVER";
  // completed / result states
  if (resultType === "WALKOVER" || resultType === "FORFEIT" || prevLegacy === "WALKOVER") return "WALKOVER";
  return "COMPLETED";
}

/** Derives the operation status of a match created before Part 9 (used by the upgrade and as a fallback). */
export function opStatusFromLegacy(m: { status: string; resultStatus: string; bye: boolean }): OpStatus {
  if (m.status === "LIVE") return "IN_PROGRESS";
  if (m.status === "POSTPONED") return "POSTPONED";
  if (m.status === "CANCELLED") return "CANCELLED";
  if (m.status === "COMPLETED" || m.status === "WALKOVER") {
    if (m.bye) return "RESULT_APPROVED";
    if (m.resultStatus === "DISPUTED") return "DISPUTED";
    if (m.resultStatus === "PENDING_CONFIRMATION" || m.resultStatus === "UNDER_REVIEW") return "RESULT_PENDING_REVIEW";
    return "RESULT_APPROVED";
  }
  return "SCHEDULED";
}

export type MoveOpts = { reason?: string | null; source?: "WEB" | "SYNC" | "SYSTEM"; extra?: Record<string, unknown>; resultType?: string | null };

/**
 * The only way the operation status changes. Validates the move, keeps the legacy status in step, records history and
 * audits it. `extra` = other match fields to update in the same write (startedAt, endedAt…).
 */
export async function moveOp(matchId: string, to: OpStatus, actor: Actor, opts: MoveOpts = {}) {
  const m = await prisma.match.findUnique({ where: { id: matchId }, select: { id: true, opStatus: true, status: true, matchNumber: true, roundLabel: true, event: { select: { name: true } } } });
  if (!m) throw new ApiError(404, "Match not found");
  const from = m.opStatus as OpStatus;
  if (from === to && !opts.extra) return m;
  if (from !== to && !OP_MOVES[from]?.includes(to)) throw new ApiError(409, `A match that is ${OP_LABEL[from]?.toLowerCase() ?? from} can't become ${OP_LABEL[to].toLowerCase()}.`);
  const status = legacyStatusOf(to, m.status, opts.resultType);
  // Optimistic guard: two devices racing on the same change can't both apply it.
  const r = await prisma.match.updateMany({ where: { id: matchId, opStatus: from }, data: { opStatus: to, opStatusReason: opts.reason?.trim() || null, status, ...(opts.extra ?? {}) } });
  if (!r.count) throw new ApiError(409, "The match changed at the same moment. Refresh and try again.");
  if (from !== to) {
    await prisma.matchStatusChange.create({ data: { matchId, fromStatus: from, toStatus: to, reason: opts.reason?.trim() || null, source: opts.source ?? "WEB", actorId: actorId(actor), actorName: actorName(actor) } });
    await audit({ actor, action: "MATCH_STATUS_CHANGED", entityType: "Match", entityId: matchId, summary: `${m.event.name} match ${m.matchNumber ?? ""} (${m.roundLabel}): ${OP_LABEL[from] ?? from} → ${OP_LABEL[to]}${opts.reason ? `. Reason: ${opts.reason}` : ""}`, before: { opStatus: from }, after: { opStatus: to } });
  }
  return m;
}

/**
 * Records an operation status set by an older, already-validated path (Part 8 postpone / cancel / reinstate /
 * reschedule, an organiser's paper result, byes). Writes the history row; the caller has updated the legacy status.
 */
export async function recordOpFromLegacy(matchId: string, to: OpStatus, actor: Actor, reason: string | null) {
  const m = await prisma.match.findUnique({ where: { id: matchId }, select: { opStatus: true } });
  if (!m || m.opStatus === to) return;
  await prisma.match.update({ where: { id: matchId }, data: { opStatus: to } });
  await prisma.matchStatusChange.create({ data: { matchId, fromStatus: m.opStatus, toStatus: to, reason, source: "WEB", actorId: actorId(actor), actorName: actorName(actor) } });
}

export async function opHistory(matchId: string) {
  return prisma.matchStatusChange.findMany({ where: { matchId }, orderBy: { createdAt: "asc" } });
}

// ---------------------------------------------------------------- context
export async function loadOpMatch(matchId: string) {
  const m = await prisma.match.findUnique({
    where: { id: matchId },
    include: {
      event: { include: { sport: true, tournament: { select: { id: true, name: true, status: true } } } },
      homeTeam: { include: { school: true, members: { include: { student: { select: { id: true, fullName: true, status: true, sportsId: true } } } } } },
      awayTeam: { include: { school: true, members: { include: { student: { select: { id: true, fullName: true, status: true, sportsId: true } } } } } },
      homeStudent: { select: { id: true, fullName: true, status: true, universityName: true, school: { select: { name: true } } } },
      awayStudent: { select: { id: true, fullName: true, status: true, universityName: true, school: { select: { name: true } } } },
      officials: { include: { staff: { select: { id: true, name: true } } }, orderBy: { createdAt: "asc" } },
      court: { include: { venue: true } },
    },
  });
  if (!m) throw new ApiError(404, "Match not found");
  return m;
}
export type OpMatch = Awaited<ReturnType<typeof loadOpMatch>>;
export const rulesOf = (m: { event: { rules: string | null; format: string | null; sport: { slug: string } } }): Rules => rulesFor(m.event.sport.slug, m.event.rules, m.event.format);
export const sideTeamId = (m: { homeTeamId: string | null; awayTeamId: string | null }, side: "HOME" | "AWAY") => (side === "HOME" ? m.homeTeamId : m.awayTeamId);

async function staffNotifyOfficialsAndOrganisers(m: OpMatch, n: { kind: string; title: string; body: string; dedupeKey?: string }) {
  const officials = m.officials.filter((o) => ACTIVE_OFFICIAL.includes(o.status)).map((o) => o.staffId);
  const organisers = m.event.tournamentId ? (await prisma.roleAssignment.findMany({ where: { tournamentId: m.event.tournamentId, role: { in: ["TOURNAMENT_ADMIN", "ORGANIZER"] }, status: "ACTIVE" }, select: { staffId: true } })).map((r) => r.staffId) : [];
  return notifyStaff([...officials, ...organisers], { ...n, link: `/admin/matches/${m.id}`, tournamentId: m.event.tournamentId });
}
export { staffNotifyOfficialsAndOrganisers as notifyMatchStaff };

/** Tell the athletes and team managers of a published match (once per key). */
export async function notifyParticipants(matchId: string, title: string, body: string, key: string) {
  const m = await prisma.match.findUnique({ where: { id: matchId }, select: { publishedAt: true, event: { select: { tournamentId: true } } } });
  if (!m?.publishedAt) return 0;
  const { affectedOf } = await import("./draws");
  const { notifyStudent } = await import("./notifications");
  const a = await affectedOf({ matchIds: [matchId] });
  for (const s of a.students) await notifyStudent(s, "MATCH_UPDATE", { title, body, matchId, tournamentId: m.event.tournamentId, dedupeKey: `match:${matchId}:${key}` });
  if (a.managers.size) await notifyStaff(a.managers, { kind: "MATCH", title, body, link: "/portal/fixtures", tournamentId: m.event.tournamentId, dedupeKey: `match:${matchId}:${key}` });
  return a.students.size + a.managers.size;
}

// ---------------------------------------------------------------- officials
/** Duties the organiser offers for this match's sport. */
export async function dutiesForMatch(m: OpMatch): Promise<OfficialDuty[]> {
  const cfg = await configForTournament(m.event.tournamentId);
  return dutiesFor(cfg, m.event.sportId, rulesOf(m).model);
}

async function assertOfficialFree(m: OpMatch, staffId: string) {
  if (!m.scheduledAt) return;
  const { findClashes, plannedMinutes } = await import("./match-management");
  const full = await prisma.match.findUnique({ where: { id: m.id }, include: { event: { select: { name: true, periods: true, periodMinutes: true, breakMinutes: true, sportId: true, sport: { select: { name: true } } } }, court: { include: { venue: true } }, homeTeam: { select: { name: true, members: { select: { studentId: true } } } }, awayTeam: { select: { name: true, members: { select: { studentId: true } } } }, homeStudent: { select: { id: true, fullName: true } }, awayStudent: { select: { id: true, fullName: true } }, officials: { select: { staffId: true, staff: { select: { name: true } } } } } });
  const busy = (await findClashes(full!, m.scheduledAt, plannedMinutes(full!), null, [staffId])).filter((c) => c.kind === "OFFICIAL");
  if (busy.length) throw new ApiError(409, `${busy[0].message}.`, { staffId: "Busy at this time" });
}

/**
 * Assigns a staff member to a match duty. The duty must be one the organiser offers for the sport; the person must be
 * an active official (or tournament referee/scorer) and free at that time. Re-assigning someone who was replaced
 * reactivates their row (the replacement stays in the audit history).
 */
export async function assignOfficial(matchId: string, duty: string, staffId: string, notes: string | null, actor: StaffActor, ip: string | null) {
  const m = await loadOpMatch(matchId);
  if (!(OFFICIAL_DUTIES as readonly string[]).includes(duty)) throw new ApiError(400, "Unknown duty", { duty: "Unknown" });
  const offered = await dutiesForMatch(m);
  if (!offered.includes(duty as OfficialDuty)) throw new ApiError(400, `${DUTY_LABELS[duty]} isn't a duty used for ${m.event.sport.name} in this tournament.`, { duty: "Not offered for this sport" });
  if (["RESULT_APPROVED", "CANCELLED"].includes(m.opStatus)) throw new ApiError(409, "This match is closed.");
  const staff = await prisma.staffUser.findUnique({ where: { id: staffId } });
  if (!staff || !staff.active) throw new ApiError(400, "Choose an active staff member.", { staffId: "Not active" });
  const tournamentRole = m.event.tournamentId ? await prisma.roleAssignment.findFirst({ where: { staffId, tournamentId: m.event.tournamentId, role: { in: ["REFEREE", "SCORER", "TOURNAMENT_ADMIN", "ORGANIZER"] }, status: "ACTIVE" } }) : null;
  if (!["OFFICIAL", "ADMIN", "SUPER_ADMIN"].includes(staff.role) && !tournamentRole) throw new ApiError(400, "Only officials or the tournament's referees and scorers can be assigned.", { staffId: "Not an official" });
  const active = m.officials.find((o) => o.staffId === staffId && o.duty === duty && ACTIVE_OFFICIAL.includes(o.status));
  if (active) throw new ApiError(409, `${staff.name} is already the ${DUTY_LABELS[duty].toLowerCase()}.`);
  await assertOfficialFree(m, staffId);
  const existing = m.officials.find((o) => o.staffId === staffId && o.duty === duty);
  const row = existing
    ? await prisma.matchOfficial.update({ where: { id: existing.id }, data: { status: "ASSIGNED", respondedAt: null, endedAt: null, endedById: null, endReason: null, notes: notes?.trim() || null, assignedById: actor.id } })
    : await prisma.matchOfficial.create({ data: { matchId, staffId, duty, assignedById: actor.id, notes: notes?.trim() || null } });
  await audit({ actor, action: "OFFICIAL_ASSIGNED", entityType: "Match", entityId: matchId, summary: `${staff.name} assigned as ${DUTY_LABELS[duty].toLowerCase()} for ${m.event.name} match ${m.matchNumber ?? ""}`, after: { officialId: row.id, staffId, duty }, ip });
  await notifyStaff([staffId], { kind: "MATCH_ASSIGNMENT", title: `Match assignment: ${DUTY_LABELS[duty]}`, body: `${m.event.sport.name} · ${m.event.name} (${m.roundLabel})${m.scheduledAt ? ` at ${m.scheduledAt.toISOString()}` : ""}. Confirm it from your matches.`, link: `/admin/matches/${matchId}` });
  if (PRE.includes(m.opStatus)) await refreshReadiness(matchId, actor);
  return row;
}

/** The assigned official confirms or declines. Only that person may answer. */
export async function respondAssignment(officialId: string, accept: boolean, note: string | null, actor: StaffActor, ip: string | null) {
  const o = await prisma.matchOfficial.findUnique({ where: { id: officialId }, include: { match: { select: { id: true, opStatus: true, event: { select: { name: true } } } } } });
  if (!o) throw new ApiError(404, "Assignment not found");
  if (o.staffId !== actor.id) throw new ApiError(403, "Only the assigned official can answer this assignment.");
  if (!ACTIVE_OFFICIAL.includes(o.status)) throw new ApiError(409, "This assignment is no longer active.");
  if (!accept && !(note && note.trim().length >= 5)) throw new ApiError(400, "Say why you can't take this match.", { note: "Required" });
  await prisma.matchOfficial.update({ where: { id: o.id }, data: { status: accept ? "CONFIRMED" : "DECLINED", respondedAt: new Date(), notes: note?.trim() || o.notes, ...(accept ? {} : { endedAt: new Date(), endedById: actor.id, endReason: note?.trim() }) } });
  await audit({ actor, action: "OFFICIAL_ASSIGNED", entityType: "Match", entityId: o.matchId, summary: `${actor.name} ${accept ? "confirmed" : "declined"} ${DUTY_LABELS[o.duty]?.toLowerCase() ?? o.duty} for ${o.match.event.name}${note ? `: ${note}` : ""}`, ip });
  if (!accept) {
    const m = await loadOpMatch(o.matchId);
    await staffNotifyOfficialsAndOrganisers(m, { kind: "MATCH_ASSIGNMENT", title: "An official declined a match", body: `${actor.name} can't be ${DUTY_LABELS[o.duty]?.toLowerCase()} for ${m.event.name} (${m.roundLabel}): ${note}` });
  }
  if (PRE.includes(o.match.opStatus)) await refreshReadiness(o.matchId, actor);
}

/** Replaces (or, with no replacement, removes) an assignment. The old row is kept with its reason. */
export async function endAssignment(officialId: string, replacementStaffId: string | null, reason: string, actor: StaffActor, ip: string | null) {
  const o = await prisma.matchOfficial.findUnique({ where: { id: officialId }, include: { staff: { select: { name: true } } } });
  if (!o) throw new ApiError(404, "Assignment not found");
  if (!ACTIVE_OFFICIAL.includes(o.status)) throw new ApiError(409, "This assignment is no longer active.");
  if (reason.trim().length < 5) throw new ApiError(400, "Give a reason.", { reason: "Required" });
  await prisma.matchOfficial.update({ where: { id: o.id }, data: { status: replacementStaffId ? "REPLACED" : "REMOVED", endedAt: new Date(), endedById: actor.id, endReason: reason.trim() } });
  await audit({ actor, action: "OFFICIAL_ASSIGNED", entityType: "Match", entityId: o.matchId, summary: `${o.staff.name} ${replacementStaffId ? "replaced" : "removed"} as ${DUTY_LABELS[o.duty]?.toLowerCase() ?? o.duty}: ${reason.trim()}`, ip });
  if (replacementStaffId) return assignOfficial(o.matchId, o.duty, replacementStaffId, `Replaces ${o.staff.name}: ${reason.trim()}`, actor, ip);
  const m = await prisma.match.findUnique({ where: { id: o.matchId }, select: { opStatus: true } });
  if (m && PRE.includes(m.opStatus)) await refreshReadiness(o.matchId, actor);
  return null;
}

/** Officials' notes on a match (staff only): appended to the referee notes with name and time. */
export async function addOfficialNote(matchId: string, note: string, actor: StaffActor, ip: string | null) {
  const m = await prisma.match.findUnique({ where: { id: matchId }, select: { refereeNotes: true } });
  if (!m) throw new ApiError(404, "Match not found");
  const t = note.trim();
  if (t.length < 2) throw new ApiError(400, "Write the note.", { note: "Required" });
  const line = `[${new Date().toISOString()} · ${actor.name}] ${t}`;
  await prisma.match.update({ where: { id: matchId }, data: { refereeNotes: m.refereeNotes ? `${m.refereeNotes}\n${line}` : line } });
  await audit({ actor, action: "MATCH_NOTE_ADDED", entityType: "Match", entityId: matchId, summary: `Official's note added by ${actor.name}`, ip });
}

// ---------------------------------------------------------------- check-in
export const CHECKIN_STATUSES = ["CHECKED_IN", "PRESENT", "LATE", "ABSENT", "NOT_ELIGIBLE", "EXCEPTION_REQUESTED", "EXCEPTION_APPROVED", "EXCEPTION_REJECTED"] as const;
export const CHECKIN_LABEL: Record<string, string> = {
  NOT_CHECKED_IN: "Not checked in", CHECKED_IN: "Checked in", PRESENT: "Present", LATE: "Late", ABSENT: "Absent", NOT_ELIGIBLE: "Not eligible",
  EXCEPTION_REQUESTED: "Exception requested", EXCEPTION_APPROVED: "Exception approved", EXCEPTION_REJECTED: "Exception rejected", NO_SHOW: "Absent", EXCUSED: "Excused",
};
const HERE = ["CHECKED_IN", "PRESENT", "LATE"];

/** Latest check-in row per subject of a match. */
export async function latestCheckins(matchId: string) {
  const rows = await prisma.attendance.findMany({ where: { matchId }, orderBy: { createdAt: "asc" } });
  const latest = new Map<string, (typeof rows)[number]>();
  for (const r of rows) latest.set(`${r.subjectType}:${r.subjectId}`, r);
  return latest;
}
/** Whether an approved eligibility exception exists for this athlete in this match (the latest decision counts). */
export async function hasApprovedException(matchId: string, studentId: string) {
  const rows = await prisma.attendance.findMany({ where: { matchId, subjectType: "STUDENT", subjectId: studentId, status: { in: ["EXCEPTION_REQUESTED", "EXCEPTION_APPROVED", "EXCEPTION_REJECTED"] } }, orderBy: { createdAt: "desc" }, take: 1 });
  return rows[0]?.status === "EXCEPTION_APPROVED";
}

/** Part 6 eligibility for this match's tournament, unless an exception was approved for this match. */
export async function eligibilityFlag(m: { id: string; event: { tournamentId: string | null } }, studentId: string, profileStatus: string | null): Promise<string | null> {
  const { isEligible } = await import("./verification");
  if (await isEligible(m.event.tournamentId, studentId, profileStatus)) return null;
  if (await hasApprovedException(m.id, studentId)) return null;
  return "Not eligible (verification): an exception must be approved before this athlete can play";
}

const checkinWindowOpen = (m: { opStatus: string }) => PRE.includes(m.opStatus);

async function writeAttendance(m: OpMatch, subjectType: string, subjectId: string, status: string, notes: string | null, actor: StaffActor, method = "MANUAL", rechecked = false) {
  return prisma.attendance.create({ data: { matchId: m.id, tournamentId: m.event.tournamentId, subjectType, subjectId, status, method, eligibilityRechecked: rechecked, notes: notes?.trim() || null, checkedById: actor.id, checkedByName: actor.name } });
}

/**
 * Officials record a team's arrival / presence, its manager's presence, or an athlete's attendance. Athletes are
 * checked against the match (team squad or individual entrant) and Part 6 eligibility: an ineligible athlete is
 * recorded as NOT_ELIGIBLE (never silently admitted) unless an exception was approved.
 */
export async function recordCheckin(matchId: string, subject: { type: "TEAM" | "MANAGER" | "STUDENT"; id: string }, status: string, notes: string | null, actor: StaffActor, ip: string | null, method: "QR" | "MANUAL" = "MANUAL") {
  const m = await loadOpMatch(matchId);
  if (!checkinWindowOpen(m)) throw new ApiError(409, "Check-in is closed: the match has started or finished.");
  if (!["CHECKED_IN", "PRESENT", "LATE", "ABSENT"].includes(status)) throw new ApiError(400, "Choose checked in, present, late or absent.", { status: "Invalid" });
  if (status === "ABSENT" && !notes?.trim()) throw new ApiError(400, "Add a note for an absence.", { notes: "Required" });
  if (subject.type === "TEAM" || subject.type === "MANAGER") {
    if (subject.id !== m.homeTeamId && subject.id !== m.awayTeamId) throw new ApiError(400, "This team isn't in the match.");
    const row = await writeAttendance(m, subject.type, subject.id, status, notes, actor, method);
    await audit({ actor, action: "MATCH_CHECKIN", entityType: "Match", entityId: matchId, summary: `${subject.type === "TEAM" ? "Team" : "Team manager"} ${CHECKIN_LABEL[status].toLowerCase()}: ${(subject.id === m.homeTeamId ? m.homeTeam : m.awayTeam)?.name}`, ip });
    await refreshReadiness(matchId, actor);
    return { row, flag: null };
  }
  const inTeam = [...(m.homeTeam?.members ?? []), ...(m.awayTeam?.members ?? [])].find((x) => x.studentId === subject.id);
  const indiv = m.homeStudentId === subject.id ? m.homeStudent : m.awayStudentId === subject.id ? m.awayStudent : null;
  if (!inTeam && !indiv) throw new ApiError(409, "This athlete isn't in this match (or in either squad).");
  const entry = await prisma.registration.findFirst({ where: { studentId: subject.id, eventId: m.eventId }, select: { status: true } });
  if (!inTeam && (!entry || ["WITHDRAWN", "DISQUALIFIED", "REJECTED", "CANCELLED"].includes(entry.status))) throw new ApiError(409, `The athlete's entry is ${entry?.status.toLowerCase() ?? "missing"}.`);
  let finalStatus = status, flag: string | null = null;
  if (HERE.includes(status)) {
    flag = await eligibilityFlag(m, subject.id, (inTeam?.student.status ?? indiv?.status) ?? null);
    if (flag) finalStatus = "NOT_ELIGIBLE";
  }
  const row = await writeAttendance(m, "STUDENT", subject.id, finalStatus, notes, actor, method, HERE.includes(status));
  await audit({ actor, action: "MATCH_CHECKIN", entityType: "Match", entityId: matchId, studentId: subject.id, summary: `Athlete ${CHECKIN_LABEL[finalStatus].toLowerCase()} for ${m.event.name} match ${m.matchNumber ?? ""}${flag ? ` — ${flag}` : ""}`, ip });
  await refreshReadiness(matchId, actor);
  return { row, flag };
}

/** A team manager / official asks for an eligibility exception for one athlete in this match. */
export async function requestException(matchId: string, studentId: string, reason: string, actor: StaffActor, ip: string | null) {
  const m = await loadOpMatch(matchId);
  if (!checkinWindowOpen(m)) throw new ApiError(409, "The match has started.");
  if (reason.trim().length < 10) throw new ApiError(400, "Explain the request (at least 10 characters).", { reason: "Required" });
  const member = [...(m.homeTeam?.members ?? []), ...(m.awayTeam?.members ?? [])].find((x) => x.studentId === studentId);
  const indiv = m.homeStudentId === studentId || m.awayStudentId === studentId;
  if (!member && !indiv) throw new ApiError(409, "This athlete isn't in this match.");
  await writeAttendance(m, "STUDENT", studentId, "EXCEPTION_REQUESTED", reason, actor);
  await audit({ actor, action: "MATCH_CHECKIN", entityType: "Match", entityId: matchId, studentId, summary: `Eligibility exception requested for ${m.event.name} match ${m.matchNumber ?? ""}: ${reason.trim()}`, ip });
  await staffNotifyOfficialsAndOrganisers(m, { kind: "MATCH_EXCEPTION", title: "Eligibility exception requested", body: `${m.event.name} (${m.roundLabel}): ${reason.trim()}`, dedupeKey: `match:${matchId}:exception:${studentId}:${Date.now()}` });
}

/** An authorised organiser (fixtures.override) approves or rejects a pending exception. */
export async function decideException(matchId: string, studentId: string, approve: boolean, note: string, actor: StaffActor, ip: string | null) {
  const m = await loadOpMatch(matchId);
  const last = (await prisma.attendance.findMany({ where: { matchId, subjectType: "STUDENT", subjectId: studentId, status: { in: ["EXCEPTION_REQUESTED", "EXCEPTION_APPROVED", "EXCEPTION_REJECTED"] } }, orderBy: { createdAt: "desc" }, take: 1 }))[0];
  if (!last || last.status !== "EXCEPTION_REQUESTED") throw new ApiError(409, "There is no pending exception for this athlete.");
  if (last.checkedById === actor.id) throw new ApiError(403, "The person who asked for an exception can't decide it.");
  if (note.trim().length < 5) throw new ApiError(400, "Record the decision.", { note: "Required" });
  await writeAttendance(m, "STUDENT", studentId, approve ? "EXCEPTION_APPROVED" : "EXCEPTION_REJECTED", note, actor);
  await audit({ actor, action: "MATCH_CHECKIN", entityType: "Match", entityId: matchId, studentId, summary: `Eligibility exception ${approve ? "approved" : "rejected"} for ${m.event.name} match ${m.matchNumber ?? ""}: ${note.trim()}`, ip });
  await refreshReadiness(matchId, actor);
}

// ---------------------------------------------------------------- team sheets
export type SheetInput = { players: Array<{ studentId: string; role: "STARTER" | "SUBSTITUTE"; shirt?: number | null; position?: string | null }>; captainId?: string | null; viceCaptainId?: string | null; managerName?: string | null; teamOfficial?: string | null; notes?: string | null };

/** Latest sheet of a team for a match (any status) and the latest approved one. */
export async function sheetsOf(matchId: string, teamId: string) {
  const all = await prisma.matchTeamSheet.findMany({ where: { matchId, teamId }, include: { players: true }, orderBy: { version: "desc" } });
  return { latest: all[0] ?? null, approved: all.find((s) => s.status === "APPROVED") ?? null, all };
}

/**
 * Validates a team sheet against the approved squad (Part 7), eligibility (Part 6, or an approved exception) and the
 * sport's numbers (players on the field, substitutes). Returns the problems (empty = valid).
 */
export async function sheetProblems(m: OpMatch, teamId: string, input: SheetInput): Promise<string[]> {
  const team = teamId === m.homeTeamId ? m.homeTeam : teamId === m.awayTeamId ? m.awayTeam : null;
  if (!team) return ["This team isn't in the match."];
  const p: string[] = [];
  if (!["APPROVED", "LOCKED"].includes(team.squadStatus)) p.push(`The squad isn't approved yet (${team.squadStatus.toLowerCase().replace(/_/g, " ")}).`);
  const rules = rulesOf(m);
  const ids = input.players.map((x) => x.studentId);
  if (new Set(ids).size !== ids.length) p.push("A player is listed twice.");
  const members = new Map(team.members.map((x) => [x.studentId, x]));
  for (const pl of input.players) {
    const mem = members.get(pl.studentId);
    if (!mem) { p.push("A listed player isn't in the approved squad."); continue; }
    const flag = await eligibilityFlag(m, pl.studentId, mem.student.status);
    if (flag) p.push(`${mem.student.fullName ?? "A player"}: ${flag}.`);
  }
  const starters = input.players.filter((x) => x.role === "STARTER").length;
  const subs = input.players.filter((x) => x.role === "SUBSTITUTE").length;
  if (rules.playersOnField && starters !== rules.playersOnField) p.push(`${rules.label} starts with ${rules.playersOnField} players (${starters} listed).`);
  if (!rules.playersOnField && starters < 1) p.push("List the starting players.");
  if (subs && rules.substitutionsAllowed === false) p.push(`${rules.label} has no substitutes.`);
  const maxSubs = rules.squadMax && rules.playersOnField ? rules.squadMax - rules.playersOnField : null;
  if (maxSubs != null && subs > maxSubs) p.push(`At most ${maxSubs} substitutes (${subs} listed).`);
  const shirts = input.players.map((x) => x.shirt).filter((x): x is number => x != null);
  if (new Set(shirts).size !== shirts.length) p.push("Two players have the same shirt number.");
  if (input.captainId && !ids.includes(input.captainId)) p.push("The captain must be on the sheet.");
  if (input.viceCaptainId && !ids.includes(input.viceCaptainId)) p.push("The vice-captain must be on the sheet.");
  if (input.captainId && input.captainId === input.viceCaptainId) p.push("Captain and vice-captain must be different players.");
  return p;
}

/** Submits a new version of a team's sheet. Earlier versions are kept (SUPERSEDED). */
export async function submitTeamSheet(matchId: string, teamId: string, input: SheetInput, actor: StaffActor, ip: string | null) {
  const m = await loadOpMatch(matchId);
  if (!PRE.includes(m.opStatus)) throw new ApiError(409, "The match has started: changes now go through substitutions.");
  const cfg = await configForTournament(m.event.tournamentId);
  const { approved } = await sheetsOf(matchId, teamId);
  if (approved && !cfg.lineupChangesBeforeStart) throw new ApiError(409, "Lineup changes after approval aren't allowed in this tournament.");
  const problems = await sheetProblems(m, teamId, input);
  if (problems.length) throw new ApiError(400, problems.join(" "), { players: problems[0] });
  const version = ((await prisma.matchTeamSheet.aggregate({ where: { matchId, teamId }, _max: { version: true } }))._max.version ?? 0) + 1;
  let sheet;
  try {
    sheet = await prisma.matchTeamSheet.create({ data: { matchId, teamId, version, status: "SUBMITTED", captainId: input.captainId ?? null, viceCaptainId: input.viceCaptainId ?? null, managerName: input.managerName?.trim() || null, teamOfficial: input.teamOfficial?.trim() || null, notes: input.notes?.trim() || null, submittedById: actor.id, submittedByName: actor.name, players: { create: input.players.map((x) => ({ studentId: x.studentId, role: x.role, shirt: x.shirt ?? null, position: x.position?.trim() || null })) } } });
  } catch {
    throw new ApiError(409, "Another sheet was submitted at the same moment. Refresh and check it.");
  }
  await prisma.matchTeamSheet.updateMany({ where: { matchId, teamId, version: { lt: version }, status: { in: ["SUBMITTED", "APPROVED"] } }, data: { status: "SUPERSEDED" } });
  const team = teamId === m.homeTeamId ? m.homeTeam! : m.awayTeam!;
  await audit({ actor, action: "TEAM_SHEET_SUBMITTED", entityType: "Match", entityId: matchId, summary: `Team sheet v${version} submitted for ${team.name}: ${input.players.filter((x) => x.role === "STARTER").length} starters, ${input.players.filter((x) => x.role === "SUBSTITUTE").length} substitutes`, after: { sheetId: sheet.id }, ip });
  await refreshReadiness(matchId, actor);
  return sheet;
}

/** An official approves or rejects the latest submitted sheet. Rejection needs a reason. */
export async function reviewTeamSheet(sheetId: string, approve: boolean, note: string | null, actor: StaffActor, ip: string | null) {
  const s = await prisma.matchTeamSheet.findUnique({ where: { id: sheetId } });
  if (!s) throw new ApiError(404, "Team sheet not found");
  if (s.status !== "SUBMITTED") throw new ApiError(409, `This sheet is ${s.status.toLowerCase()}.`);
  if (!approve && !(note && note.trim().length >= 5)) throw new ApiError(400, "Say what must change.", { note: "Required" });
  const m = await loadOpMatch(s.matchId);
  if (!PRE.includes(m.opStatus)) throw new ApiError(409, "The match has started.");
  if (approve) {
    const players = await prisma.matchTeamSheetPlayer.findMany({ where: { sheetId } });
    const problems = await sheetProblems(m, s.teamId, { players: players.map((x) => ({ studentId: x.studentId, role: x.role as "STARTER" | "SUBSTITUTE", shirt: x.shirt })), captainId: s.captainId, viceCaptainId: s.viceCaptainId });
    if (problems.length) throw new ApiError(409, `Can't approve: ${problems.join(" ")}`);
  }
  await prisma.matchTeamSheet.update({ where: { id: sheetId }, data: { status: approve ? "APPROVED" : "REJECTED", reviewedById: actor.id, reviewedAt: new Date(), reviewNote: note?.trim() || null } });
  await audit({ actor, action: "TEAM_SHEET_REVIEWED", entityType: "Match", entityId: s.matchId, summary: `Team sheet v${s.version} ${approve ? "approved" : "rejected"}${note ? `: ${note}` : ""}`, ip });
  await refreshReadiness(s.matchId, actor);
}

// ---------------------------------------------------------------- readiness
export type ReadinessItem = { key: string; label: string; ok: boolean; detail?: string };

/** Everything that must be true before the match may start, with what is missing. */
export async function matchReadiness(matchId: string): Promise<{ items: ReadinessItem[]; ready: boolean; suggested: OpStatus }> {
  const m = await loadOpMatch(matchId);
  const cfg = await configForTournament(m.event.tournamentId);
  const rules = rulesOf(m);
  const items: ReadinessItem[] = [];
  items.push({ key: "published", label: "Fixture published", ok: !!m.publishedAt });
  items.push({ key: "scheduled", label: "Time set", ok: !!m.scheduledAt });
  items.push({ key: "sides", label: "Both sides known", ok: !!(m.homeTeamId || m.homeStudentId) && !!(m.awayTeamId || m.awayStudentId) });
  items.push({ key: "engine", label: "Live scoring available for this sport", ok: rules.supported !== false && rules.model !== "MARKS", detail: rules.supported === false ? `${m.event.sport.name} has no scoring engine: enter the result from the paper scoresheet.` : rules.model === "MARKS" ? "Timed / measured events use marks and placings." : undefined });
  const active = m.officials.filter((o) => ACTIVE_OFFICIAL.includes(o.status));
  const scorer = active.find((o) => ["SCOREKEEPER", "REFEREE", "UMPIRE", "CHIEF_REFEREE"].includes(o.duty));
  items.push({ key: "officials", label: "A scoring official assigned", ok: !!scorer });
  if (cfg.requireOfficialConfirmation) items.push({ key: "confirmed", label: "Officials confirmed", ok: active.length > 0 && active.every((o) => o.status === "CONFIRMED"), detail: active.filter((o) => o.status !== "CONFIRMED").map((o) => `${o.staff.name} (${DUTY_LABELS[o.duty]}) hasn't confirmed`).join("; ") || undefined });
  const ci = await latestCheckins(matchId);
  if (m.event.sport.isTeam) {
    for (const [side, team] of [["Home", m.homeTeam], ["Away", m.awayTeam]] as const) {
      if (!team) continue;
      const t = ci.get(`TEAM:${team.id}`);
      items.push({ key: `arrived-${side}`, label: `${team.name} checked in`, ok: !!t && ["PRESENT", "LATE"].includes(t.status), detail: t ? `${CHECKIN_LABEL[t.status]} (${t.checkedByName})` : "Not checked in" });
      if (cfg.requireTeamSheets) {
        const { approved, latest } = await sheetsOf(matchId, team.id);
        items.push({ key: `sheet-${side}`, label: `${team.name} team sheet approved`, ok: !!approved, detail: approved ? `v${approved.version}` : latest ? `v${latest.version} ${latest.status.toLowerCase()}` : "Not submitted" });
        if (approved) {
          const sheetPlayers = approved.players.map((p) => p.studentId);
          const blocked = sheetPlayers.filter((id) => ci.get(`STUDENT:${id}`)?.status === "NOT_ELIGIBLE");
          if (blocked.length) items.push({ key: `eligible-${side}`, label: `${team.name}: every listed player eligible`, ok: false, detail: `${blocked.length} player(s) flagged not eligible at check-in` });
        }
      }
    }
  } else {
    for (const st of [m.homeStudent, m.awayStudent]) {
      if (!st) continue;
      const c = ci.get(`STUDENT:${st.id}`);
      items.push({ key: `present-${st.id}`, label: `${st.fullName ?? "Athlete"} present and eligible`, ok: !!c && ["PRESENT", "LATE", "CHECKED_IN"].includes(c.status), detail: c ? CHECKIN_LABEL[c.status] : "Not checked in" });
    }
  }
  const ready = items.every((i) => i.ok);
  const sheetMissing = items.some((i) => i.key.startsWith("sheet-") && !i.ok);
  const officialsMissing = items.some((i) => (i.key === "officials" || i.key === "confirmed") && !i.ok);
  const suggested: OpStatus = ready ? "READY" : sheetMissing ? "AWAITING_TEAM_SHEETS" : officialsMissing ? "AWAITING_OFFICIALS" : "CHECK_IN_OPEN";
  return { items, ready, suggested };
}

/**
 * Keeps a pre-match status in step with readiness once check-in is open: Awaiting team sheets / officials, or back to
 * Check-in open. READY is only reached by an official marking it (markReady); it drops back if readiness is lost.
 */
export async function refreshReadiness(matchId: string, actor: Actor) {
  const m = await prisma.match.findUnique({ where: { id: matchId }, select: { opStatus: true } });
  if (!m || !["CHECK_IN_OPEN", "AWAITING_TEAM_SHEETS", "AWAITING_OFFICIALS", "READY"].includes(m.opStatus)) return;
  const r = await matchReadiness(matchId);
  let to: OpStatus = r.suggested === "READY" ? (m.opStatus === "READY" ? "READY" : "CHECK_IN_OPEN") : r.suggested;
  if (m.opStatus !== "READY" && r.ready) to = m.opStatus as OpStatus; // stays until an official marks it Ready
  if (to !== m.opStatus) await moveOp(matchId, to, actor, { source: "SYSTEM", reason: "Readiness changed" });
}

/** Opens match-day check-in (from the configured time before the start, or any time by an organiser). */
export async function openCheckIn(matchId: string, actor: StaffActor, opts: { organiser: boolean }) {
  const m = await loadOpMatch(matchId);
  if (m.opStatus !== "SCHEDULED") throw new ApiError(409, `Check-in can only open for a scheduled match (this one is ${OP_LABEL[m.opStatus as OpStatus]?.toLowerCase()}).`);
  if (!m.publishedAt) throw new ApiError(409, "The fixture isn't published yet.");
  if (!(m.homeTeamId || m.homeStudentId) || !(m.awayTeamId || m.awayStudentId)) throw new ApiError(409, "Both sides aren't known yet.");
  const cfg = await configForTournament(m.event.tournamentId);
  if (!opts.organiser) {
    if (!m.scheduledAt) throw new ApiError(409, "The match has no time yet.");
    if (m.scheduledAt.getTime() - Date.now() > cfg.checkInOpensMinutes * 60_000) throw new ApiError(409, `Check-in opens ${cfg.checkInOpensMinutes} minutes before the start.`);
  }
  await moveOp(matchId, "CHECK_IN_OPEN", actor, { reason: "Check-in opened" });
  await refreshReadiness(matchId, actor);
}

/** An official confirms readiness. Refused, with the missing items, unless everything is in place. */
export async function markReady(matchId: string, actor: StaffActor) {
  const m = await prisma.match.findUnique({ where: { id: matchId }, select: { opStatus: true } });
  if (!m) throw new ApiError(404, "Match not found");
  if (!["CHECK_IN_OPEN", "AWAITING_TEAM_SHEETS", "AWAITING_OFFICIALS"].includes(m.opStatus)) throw new ApiError(409, "Open check-in first.");
  const r = await matchReadiness(matchId);
  if (!r.ready) throw new ApiError(409, `Not ready: ${r.items.filter((i) => !i.ok).map((i) => `${i.label}${i.detail ? ` (${i.detail})` : ""}`).join("; ")}.`);
  await moveOp(matchId, "READY", actor, { reason: "Readiness checks completed" });
  const full = await loadOpMatch(matchId);
  await staffNotifyOfficialsAndOrganisers(full, { kind: "MATCH_READY", title: `Match ready: ${full.event.name}`, body: `${full.roundLabel} is ready to start.`, dedupeKey: `match:${matchId}:ready` });
  await notifyParticipants(matchId, `Match ready: ${full.event.sport.name} · ${full.event.name}`, `${full.roundLabel} is ready to start${full.court ? ` at ${full.court.venue.name} · ${full.court.name}` : ""}.`, "ready");
}

// ---------------------------------------------------------------- on-field players and substitutions
/** Who is on the field for a team now: the approved sheet's starters, then every (not undone) substitution in order. */
export async function onField(matchId: string, teamId: string) {
  const { approved } = await sheetsOf(matchId, teamId);
  const field = new Set((approved?.players ?? []).filter((p) => p.role === "STARTER").map((p) => p.studentId));
  const subs = await prisma.matchSubstitution.findMany({ where: { matchId, teamId, reversedAt: null }, orderBy: { createdAt: "asc" } });
  const cameOff = new Set<string>();
  for (const s of subs) { field.delete(s.outStudentId); field.add(s.inStudentId); cameOff.add(s.outStudentId); }
  return { field, sheet: approved, subs, cameOff };
}

/** Checks a substitution against the sport's rules and the team sheet. Returns the reason it's refused, or null. */
export async function substitutionProblem(matchId: string, teamId: string, outId: string, inId: string, rules: Rules): Promise<string | null> {
  if (rules.substitutionsAllowed !== true) return `${rules.label} doesn't use substitutions.`;
  if (outId === inId) return "A player can't replace themselves.";
  const { field, sheet, subs, cameOff } = await onField(matchId, teamId);
  if (!sheet) return "The team has no approved team sheet.";
  const listed = new Set(sheet.players.map((p) => p.studentId));
  if (!listed.has(inId)) return "The incoming player isn't on the approved team sheet.";
  if (!field.has(outId)) return "The outgoing player isn't on the field.";
  if (field.has(inId)) return "The incoming player is already on the field.";
  if (cameOff.has(inId) && !rules.rollingSubstitutions) return `Players who came off can't return in ${rules.label}.`;
  const sentOff = await prisma.matchIncident.findFirst({ where: { matchId, studentId: inId, type: "RED_CARD", reviewStatus: { not: "DISMISSED" } } });
  if (sentOff) return "That player was sent off.";
  if (rules.substitutes != null && !rules.rollingSubstitutions && subs.length >= rules.substitutes) return `All ${rules.substitutes} substitutions have been used.`;
  return null;
}

// ---------------------------------------------------------------- incidents
export const INCIDENT_TYPES = ["INJURY", "DISCIPLINARY", "YELLOW_CARD", "RED_CARD", "TECHNICAL_FOUL", "PROTEST", "EQUIPMENT", "WEATHER", "VENUE", "SAFETY", "OFFICIAL_DECISION", "INTERRUPTION", "OTHER"] as const;
export const INCIDENT_LABEL: Record<string, string> = { INJURY: "Injury", DISCIPLINARY: "Disciplinary", YELLOW_CARD: "Yellow card", RED_CARD: "Red card", TECHNICAL_FOUL: "Technical foul", PROTEST: "Protest", EQUIPMENT: "Equipment issue", WEATHER: "Weather", VENUE: "Venue issue", SAFETY: "Safety issue", OFFICIAL_DECISION: "Official decision", INTERRUPTION: "Match interruption", OTHER: "Other" };
/** Injury and safety incidents carry personal information: match staff only. */
export const SENSITIVE_INCIDENTS: readonly string[] = ["INJURY", "SAFETY", "DISCIPLINARY"];

export type IncidentInput = { type: string; side?: "HOME" | "AWAY" | null; studentId?: string | null; description: string; period?: string | null; clockMs?: number | null; sensitive?: boolean | null; clientEventId?: string | null };

export async function recordIncident(matchId: string, input: IncidentInput, actor: StaffActor, ip: string | null) {
  const m = await loadOpMatch(matchId);
  if (!(INCIDENT_TYPES as readonly string[]).includes(input.type)) throw new ApiError(400, "Unknown incident type", { type: "Unknown" });
  if (input.description.trim().length < 3) throw new ApiError(400, "Describe the incident.", { description: "Required" });
  if (input.studentId) {
    const ok = [...(m.homeTeam?.members ?? []), ...(m.awayTeam?.members ?? [])].some((x) => x.studentId === input.studentId) || m.homeStudentId === input.studentId || m.awayStudentId === input.studentId;
    if (!ok) throw new ApiError(400, "That athlete isn't in this match.", { studentId: "Not in this match" });
  }
  const teamId = input.side ? sideTeamId(m, input.side) : null;
  const row = await prisma.matchIncident.create({ data: { matchId, clientEventId: input.clientEventId ?? null, type: input.type, side: input.side ?? null, teamId, studentId: input.studentId ?? null, period: input.period ?? null, clockMs: input.clockMs ?? null, description: input.description.trim(), sensitive: input.sensitive ?? SENSITIVE_INCIDENTS.includes(input.type), recordedById: actor.id, recordedByName: actor.name, officialId: actor.id } });
  await audit({ actor, action: "MATCH_INCIDENT", entityType: "Match", entityId: matchId, summary: `${INCIDENT_LABEL[input.type]} recorded in ${m.event.name} match ${m.matchNumber ?? ""}`, after: { incidentId: row.id }, ip });
  if (["RED_CARD", "SAFETY", "INJURY", "PROTEST"].includes(input.type)) await staffNotifyOfficialsAndOrganisers(m, { kind: "MATCH_INCIDENT", title: `${INCIDENT_LABEL[input.type]}: ${m.event.name}`, body: `${m.roundLabel}. Review it on the match page.`, dedupeKey: `incident:${row.id}` });
  return row;
}

export async function reviewIncident(incidentId: string, status: "UNDER_REVIEW" | "RESOLVED" | "DISMISSED", resolution: string | null, actor: StaffActor, ip: string | null, matchId?: string) {
  const i = await prisma.matchIncident.findUnique({ where: { id: incidentId } });
  if (!i || (matchId && i.matchId !== matchId)) throw new ApiError(404, "Incident not found");
  if (status !== "UNDER_REVIEW" && !(resolution && resolution.trim().length >= 3)) throw new ApiError(400, "Record the resolution.", { resolution: "Required" });
  await prisma.matchIncident.update({ where: { id: incidentId }, data: { reviewStatus: status, resolution: resolution?.trim() || i.resolution, reviewedById: actor.id, reviewedAt: new Date() } });
  await audit({ actor, action: "MATCH_INCIDENT", entityType: "Match", entityId: i.matchId, summary: `Incident ${INCIDENT_LABEL[i.type]?.toLowerCase()} → ${status.toLowerCase().replace("_", " ")}${resolution ? `: ${resolution}` : ""}`, ip });
}

// ---------------------------------------------------------------- live control (web, online)
/** Starts (or, after a suspension/rescheduling, restarts) the match. Needs READY unless an organiser overrides. */
export async function startMatch(matchId: string, actor: Actor, opts: { override?: string | null; source?: "WEB" | "SYNC" } = {}) {
  const m = await loadOpMatch(matchId);
  await (await import("./tournament-workflows")).assertMatchOperable(matchId);
  if (rulesOf(m).supported === false) throw new ApiError(409, `Live scoring isn't available for ${m.event.sport.name}. Enter the result from the paper scoresheet.`);
  if (m.opStatus === "SUSPENDED") {
    await moveOp(matchId, "IN_PROGRESS", actor, { reason: opts.override || "Resumed after suspension", source: opts.source });
    return;
  }
  if (m.opStatus !== "READY") {
    if (!opts.override || opts.override.trim().length < 10 || !PRE.includes(m.opStatus) || m.opStatus === "SCHEDULED") throw new ApiError(409, m.opStatus === "SCHEDULED" ? "Open check-in and complete the readiness checks first." : `The match isn't ready (${OP_LABEL[m.opStatus as OpStatus]?.toLowerCase()}).`);
    await moveOp(matchId, "READY", actor, { reason: `Readiness overridden: ${opts.override.trim()}`, source: opts.source });
  }
  await moveOp(matchId, "IN_PROGRESS", actor, { reason: "Match started", source: opts.source, extra: { startedAt: m.startedAt ?? new Date(), resultStatus: "LIVE" } });
  await staffNotifyOfficialsAndOrganisers(m, { kind: "MATCH_STARTED", title: `Started: ${m.event.name}`, body: `${m.roundLabel} is in progress.`, dedupeKey: `match:${matchId}:started` });
  await notifyParticipants(matchId, `Match started: ${m.event.sport.name} · ${m.event.name}`, `${m.roundLabel} has started.`, "started");
}

export async function pauseMatch(matchId: string, reason: string, actor: Actor, source: "WEB" | "SYNC" = "WEB") {
  if (reason.trim().length < 3) throw new ApiError(400, "Say why play is paused.", { reason: "Required" });
  const m = await loadOpMatch(matchId);
  await moveOp(matchId, "PAUSED", actor, { reason, source });
  await staffNotifyOfficialsAndOrganisers(m, { kind: "MATCH_PAUSED", title: `Paused: ${m.event.name}`, body: `${m.roundLabel}: ${reason}`, dedupeKey: `match:${matchId}:paused:${Date.now()}` });
  await notifyParticipants(matchId, `Match paused: ${m.event.name}`, `${m.roundLabel}: ${reason}`, `paused:${Date.now()}`);
}
export async function resumeMatch(matchId: string, actor: Actor, source: "WEB" | "SYNC" = "WEB") {
  const m = await loadOpMatch(matchId);
  if (m.opStatus !== "PAUSED" && m.opStatus !== "SUSPENDED") throw new ApiError(409, "The match isn't paused.");
  await (await import("./tournament-workflows")).assertMatchOperable(matchId);
  await moveOp(matchId, "IN_PROGRESS", actor, { reason: "Play resumed", source });
  await notifyParticipants(matchId, `Match resumed: ${m.event.name}`, `${m.roundLabel} has resumed.`, `resumed:${Date.now()}`);
}

/**
 * Suspends a match that can't continue today. Score and events are kept. With `reschedule`, the fixture goes to
 * Postponed so the organiser reschedules it in fixtures (Part 8); when it restarts, scoring continues from the same
 * events.
 */
export async function suspendMatch(matchId: string, reason: string, reschedule: boolean, actor: Actor, source: "WEB" | "SYNC" = "WEB") {
  if (reason.trim().length < 5) throw new ApiError(400, "Say why the match is suspended.", { reason: "Required" });
  const m = await loadOpMatch(matchId);
  if (m.opStatus !== "SUSPENDED") await moveOp(matchId, "SUSPENDED", actor, { reason, source });
  if (reschedule) {
    await moveOp(matchId, "POSTPONED", actor, { reason: `Suspended, to be rescheduled: ${reason}`, source, extra: { statusReason: `Suspended: ${reason}` } });
    await prisma.scheduleChange.create({ data: { matchId, kind: "POSTPONED", before: JSON.stringify({ scheduledAt: m.scheduledAt?.toISOString() ?? null, status: "LIVE" }), after: JSON.stringify({ scheduledAt: null, status: "POSTPONED" }), reason: `Suspended during play: ${reason}`, affected: "[]", actorId: actorId(actor), actorName: actorName(actor) } });
  }
  await staffNotifyOfficialsAndOrganisers(m, { kind: "MATCH_SUSPENDED", title: `Suspended: ${m.event.name}`, body: `${m.roundLabel}: ${reason}${reschedule ? " — needs a new time in fixtures." : ""}`, dedupeKey: `match:${matchId}:suspended:${Date.now()}` });
  await notifyParticipants(matchId, `Match suspended: ${m.event.name}`, `${m.roundLabel}: ${reason}. The score so far is kept.`, `suspended:${Date.now()}`);
}

/** Closes play. The score is final from the events; the result is then submitted for review (results.ts). */
export async function completeMatch(matchId: string, actor: Actor, source: "WEB" | "SYNC" = "WEB") {
  const m = await loadOpMatch(matchId);
  if (!["IN_PROGRESS", "PERIOD_BREAK", "SUSPENDED"].includes(m.opStatus)) throw new ApiError(409, "Only a match in progress can be completed.");
  await moveOp(matchId, "COMPLETED", actor, { reason: "Match completed", source, extra: { endedAt: new Date() } });
  await staffNotifyOfficialsAndOrganisers(m, { kind: "MATCH_COMPLETED", title: `Completed: ${m.event.name}`, body: `${m.roundLabel}: result to be submitted and reviewed.`, dedupeKey: `match:${matchId}:completed` });
}

export const dutyLabel = (d: string) => DUTY_LABELS[d] ?? d;

// ---------------------------------------------------------------- scheduled job
/**
 * "Match approaching" notices: once per match (reminderSentAt), to the athletes and team managers of published
 * fixtures and to the assigned officials, for matches starting within the configured window (the job runs hourly, so
 * the window looked at is that plus an hour).
 */
export async function remindUpcomingMatches(now = new Date()) {
  const soon = await prisma.match.findMany({ where: { reminderSentAt: null, publishedAt: { not: null }, bye: false, opStatus: { in: ["SCHEDULED", "CHECK_IN_OPEN", "AWAITING_TEAM_SHEETS", "AWAITING_OFFICIALS", "READY"] }, scheduledAt: { gt: now, lte: new Date(now.getTime() + 25 * 3600_000) } }, select: { id: true, scheduledAt: true, event: { select: { tournamentId: true } } } });
  let sent = 0;
  for (const s of soon) {
    const { configForTournament } = await import("./match-config");
    const cfg = await configForTournament(s.event.tournamentId);
    if (s.scheduledAt!.getTime() - now.getTime() > (cfg.checkInOpensMinutes + 60) * 60_000) continue;
    const claimed = await prisma.match.updateMany({ where: { id: s.id, reminderSentAt: null }, data: { reminderSentAt: now } });
    if (!claimed.count) continue;
    const m = await loadOpMatch(s.id);
    const when = m.scheduledAt!.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", day: "numeric", month: "short" });
    await notifyParticipants(s.id, `Match soon: ${m.event.sport.name} · ${m.event.name}`, `${m.roundLabel} at ${when}${m.court ? `, ${m.court.venue.name} · ${m.court.name}` : ""}. Arrive in time for check-in.`, "approaching");
    await notifyStaff(m.officials.filter((o) => ACTIVE_OFFICIAL.includes(o.status)).map((o) => o.staffId), { kind: "MATCH_APPROACHING", title: `Match soon: ${m.event.name}`, body: `${m.roundLabel} at ${when}.`, link: `/admin/matches/${s.id}`, tournamentId: m.event.tournamentId, dedupeKey: `match:${s.id}:approaching` });
    sent++;
  }
  return sent;
}

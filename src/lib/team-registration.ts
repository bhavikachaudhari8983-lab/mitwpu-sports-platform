// Team managers (TEAM_MANAGER staff accounts of an institution) register and manage only their own squads:
// create a team for an open tournament's team event, add verified athletes of their institution, lock the squad,
// and request replacements after locking. The organiser approves teams and replacements.
// (Relative imports only.)
import { prisma } from "./prisma";
import { ApiError } from "./api";
import type { Actor } from "./audit";
import { decide } from "./entries";
import { contextOf, institutionCheck, windowState } from "./registration-rules";
import { registerTeam, resubmitRegistration, submitRegistration, teamMember } from "./registration-service";

type Manager = Actor & { type: "STAFF" };
const viewer = (a: Manager) => ({ type: "STAFF" as const, id: a.id, name: a.name, role: a.role });

async function ownTeam(teamId: string, managerId: string) {
  const t = await prisma.team.findUnique({ where: { id: teamId }, include: { event: { include: { sport: true, tournament: true } }, members: true } });
  if (!t || t.managerId !== managerId) throw new ApiError(404, "Team not found");
  return t;
}

/** Team events the manager's institution can enter now, according to each tournament's settings (Part 5). */
export async function openTeamEvents(managerId: string) {
  const m = await prisma.staffUser.findUnique({ where: { id: managerId }, select: { role: true, active: true, institutionId: true } });
  if (!m || !m.active || m.role !== "TEAM_MANAGER") throw new ApiError(403, "Only team managers can do this.");
  if (!m.institutionId) return [];
  const events = await prisma.event.findMany({ where: { active: true, sport: { isTeam: true }, tournament: { isNot: null } }, include: { sport: true, tournament: true }, orderBy: [{ sport: { name: "asc" } }, { name: "asc" }] });
  const out: typeof events = [];
  const cache = new Map<string, boolean>();
  for (const e of events) {
    const tid = e.tournamentId!;
    if (!cache.has(tid)) {
      const ctx = await contextOf(tid);
      cache.set(tid, !windowState(ctx).problem && ctx.modes.includes("TEAM") && !(await institutionCheck(ctx, m.institutionId, false)).problem);
    }
    if (cache.get(tid)) out.push(e);
  }
  return out;
}

export async function managerCreateTeam(input: { eventId: string; name: string; shortName: string; coachName: string | null; contactPhone: string | null }, actor: Manager, ip: string | null) {
  const { id } = await registerTeam({ ...input, delegationId: null }, viewer(actor), ip);
  return prisma.team.findUniqueOrThrow({ where: { id } });
}
export async function managerAddPlayer(teamId: string, sportsId: string, actor: Manager, ip: string | null) {
  await ownTeam(teamId, actor.id);
  await teamMember(teamId, "add", { sportsId }, viewer(actor), ip);
}
export async function managerRemovePlayer(teamId: string, studentId: string, actor: Manager, ip: string | null) {
  await ownTeam(teamId, actor.id);
  await teamMember(teamId, "remove", { studentId }, viewer(actor), ip);
}
export async function managerSetCaptain(teamId: string, studentId: string, actor: Manager, ip: string | null) {
  await ownTeam(teamId, actor.id);
  await teamMember(teamId, "captain", { studentId }, viewer(actor), ip);
}
/** Manager submits the squad (locked from then on): the registration workflow checks sizes, documents and capacity. */
export async function managerSubmitTeam(teamId: string, actor: Manager, ip: string | null) {
  await ownTeam(teamId, actor.id);
  const t = await prisma.team.findUniqueOrThrow({ where: { id: teamId }, select: { status: true } });
  if (t.status === "CORRECTION_REQUESTED") return resubmitRegistration("team", teamId, "Squad corrected", viewer(actor), ip);
  return submitRegistration("team", teamId, viewer(actor), ip);
}

/** Organiser decides a team (competition page): mapped onto the registration workflow, each with its own permission. */
export async function decideTeam(teamId: string, to: "APPROVED" | "REJECTED" | "WAITLISTED" | "WITHDRAWN" | "DISQUALIFIED", reason: string | null, actor: Manager, ip: string | null) {
  await decide("team", teamId, to, reason, actor, ip);
}

/** Replacement requests now follow the squad workflow (Part 7): rules, limits, deadlines, eligibility, history. */
export async function requestReplacement(teamId: string, outStudentId: string, inSportsId: string, reason: string, actor: Manager, ip: string | null) {
  const { requestReplacement: req } = await import("./squad-management");
  return req(teamId, { outStudentId, inSportsId, reasonCategory: "OTHER", reason }, viewer(actor), ip);
}
/** Organiser decision on a replacement (competition page). */
export async function decideReplacement(requestId: string, approve: boolean, note: string, actor: Manager, ip: string | null) {
  const { decideReplacement: decide2 } = await import("./squad-management");
  return decide2(requestId, approve ? "APPROVED" : "REJECTED", note, viewer(actor), ip);
}

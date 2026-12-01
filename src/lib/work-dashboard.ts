// Read models for the staff dashboards (platform administrator, tournament staff, officials). Everything is counted
// from real records; nothing is estimated. A viewer only ever sees tournaments they administer or hold a role in.
// (Relative imports only.)
import { prisma } from "./prisma";
import { activeAssignments, can, isGlobalAdmin, TOURNAMENT_ROLE_LABEL, type PermissionSubject } from "./permissions";
import { MAIN_PATH, PHASE_TONE, fromLegacyStatus, phaseOf, stageBlocker, statusText, STATUS_LABEL, type LifecycleStatus } from "./tournament-lifecycle";

const WAITING = ["SUBMITTED", "PENDING_REVIEW", "PENDING_DOCUMENTS", "CORRECTION_REQUESTED", "RESUBMITTED", "PENDING_VERIFICATION", "INCOMPLETE"];
const OPEN_CASES = ["NOT_STARTED", "PENDING", "UNDER_REVIEW", "NEEDS_CORRECTION"];
const LIVE_OPS = ["IN_PROGRESS", "PERIOD_BREAK", "PAUSED"];
const fmtDay = (iso: string) => new Date(`${iso}T12:00:00+05:30`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
const istDayBounds = (d = new Date()) => {
  const day = new Date(d.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);
  return { from: new Date(`${day}T00:00:00+05:30`), to: new Date(`${day}T23:59:59.999+05:30`) };
};

export type TournamentCard = {
  id: string; name: string; slug: string; stage: string; status: string; tone: "success" | "info" | "warning" | "danger" | "neutral";
  dates: string | null; roles: string[]; waitingEntries: number | null; squadsPending: number | null; openCases: number | null;
  liveMatches: number; matchesToday: number; nextLabel: string | null; nextBlocker: string | null;
};

/** The tournaments this person works on: every unarchived one for platform administrators, otherwise their assignments. */
export async function myTournamentIds(viewer: PermissionSubject): Promise<{ ids: string[]; roles: Map<string, string[]> }> {
  const roles = new Map<string, string[]>();
  if (isGlobalAdmin(viewer)) {
    const ts = await prisma.tournament.findMany({ where: { status: { notIn: ["ARCHIVED"] } }, select: { id: true }, orderBy: [{ startDate: { sort: "asc", nulls: "last" } }] });
    return { ids: ts.map((t) => t.id), roles };
  }
  for (const a of await activeAssignments(viewer.id)) if (a.tournamentId) roles.set(a.tournamentId, [...(roles.get(a.tournamentId) ?? []), TOURNAMENT_ROLE_LABEL[a.role] ?? a.role]);
  return { ids: [...roles.keys()], roles };
}

/** One card per tournament: stage, what is waiting (only the counts the viewer may see), today's matches, next blocker. */
export async function tournamentCards(ids: string[], viewer: PermissionSubject, roles: Map<string, string[]> = new Map(), limit = 8): Promise<TournamentCard[]> {
  const ts = await prisma.tournament.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, slug: true, status: true, registrationClosesAt: true, startDate: true, endDate: true, updatedAt: true } });
  // Most active first: in progress, then registration and verification, then the rest; archived never.
  const rank = (s: string) => ["TOURNAMENT_IN_PROGRESS", "SUSPENDED", "FIXTURES_GENERATED", "PARTICIPANTS_CONFIRMED", "VERIFICATION", "REGISTRATION_CLOSED", "REGISTRATION_OPEN", "PUBLISHED", "APPROVED", "UNDER_REVIEW", "DRAFT", "POSTPONED", "COMPLETED", "RESULTS_VERIFIED", "CERTIFICATES_ISSUED", "CANCELLED"].indexOf(s);
  const sorted = ts.map((t) => ({ ...t, stage: fromLegacyStatus(t.status, t.registrationClosesAt) })).sort((a, b) => rank(a.stage) - rank(b.stage) || a.name.localeCompare(b.name)).slice(0, limit);
  const { from, to } = istDayBounds();
  return Promise.all(sorted.map(async (t) => {
    const scope = { tournamentId: t.id };
    const [seeRegs, seeVer, seeTeams] = await Promise.all([can(viewer, "registrations.view", scope), can(viewer, "verification.view", scope), can(viewer, "teams.view", scope)]);
    const idx = MAIN_PATH.indexOf(t.stage as (typeof MAIN_PATH)[number]);
    const next = idx >= 0 && idx < MAIN_PATH.length - 1 ? MAIN_PATH[idx + 1] : null;
    const [waitingEntries, squadsPending, openCases, liveMatches, matchesToday, nextBlocker] = await Promise.all([
      seeRegs ? prisma.registration.count({ where: { event: { tournamentId: t.id }, status: { in: WAITING } } }) : null,
      seeTeams ? prisma.team.count({ where: { tournamentId: t.id, squadStatus: "PENDING_REVIEW" } }) : null,
      seeVer ? prisma.verificationCase.count({ where: { tournamentId: t.id, status: { in: OPEN_CASES } } }) : null,
      prisma.match.count({ where: { event: { tournamentId: t.id }, bye: false, opStatus: { in: LIVE_OPS } } }),
      prisma.match.count({ where: { event: { tournamentId: t.id }, bye: false, scheduledAt: { gte: from, lte: to }, status: { not: "CANCELLED" } } }),
      next && !["DRAFT", "ARCHIVED"].includes(t.stage) ? stageBlocker(t.id, next) : Promise.resolve(null),
    ]);
    return {
      id: t.id, name: t.name, slug: t.slug, stage: t.stage, status: statusText(t.stage), tone: PHASE_TONE[phaseOf(t.stage)],
      dates: t.startDate ? `${fmtDay(t.startDate)}${t.endDate && t.endDate !== t.startDate ? ` – ${fmtDay(t.endDate)}` : ""}` : null, roles: roles.get(t.id) ?? [],
      waitingEntries, squadsPending, openCases, liveMatches, matchesToday,
      nextLabel: next ? STATUS_LABEL[next as LifecycleStatus] : null, nextBlocker,
    };
  }));
}

/** Platform-wide tournament numbers for administrators. */
export async function tournamentOverview() {
  const rows = await prisma.tournament.findMany({ select: { status: true, registrationClosesAt: true, startDate: true } });
  const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
  const stages = rows.map((r) => ({ stage: fromLegacyStatus(r.status, r.registrationClosesAt), start: r.startDate }));
  const count = (f: (s: { stage: string; start: string | null }) => boolean) => stages.filter(f).length;
  return {
    total: rows.length,
    inProgress: count((s) => ["TOURNAMENT_IN_PROGRESS", "SUSPENDED"].includes(s.stage)),
    registration: count((s) => s.stage === "REGISTRATION_OPEN"),
    upcoming: count((s) => ["PUBLISHED", "REGISTRATION_OPEN", "REGISTRATION_CLOSED", "VERIFICATION", "PARTICIPANTS_CONFIRMED", "FIXTURES_GENERATED"].includes(s.stage) && (!s.start || s.start >= today)),
    awaitingApproval: count((s) => s.stage === "UNDER_REVIEW"),
    drafts: count((s) => s.stage === "DRAFT"),
  };
}

export type Duty = { id: string; matchId: string; duty: string; status: string; when: Date | null; title: string; event: string; tournament: string | null; where: string | null; live: boolean; opStatus: string };
/** The viewer's own match duties (Part 9 MatchOfficial), live or within the next 7 days, soonest first. */
export async function myDuties(staffId: string, days = 7): Promise<Duty[]> {
  const until = new Date(Date.now() + days * 86_400_000);
  const rows = await prisma.matchOfficial.findMany({
    where: { staffId, status: { in: ["ASSIGNED", "CONFIRMED"] }, match: { bye: false, status: { notIn: ["CANCELLED", "COMPLETED", "WALKOVER"] }, OR: [{ opStatus: { in: LIVE_OPS } }, { scheduledAt: { lte: until } }, { scheduledAt: null }] } },
    include: { match: { include: { event: { include: { tournament: { select: { name: true } } } }, homeTeam: { select: { name: true } }, awayTeam: { select: { name: true } }, homeStudent: { select: { fullName: true } }, awayStudent: { select: { fullName: true } }, court: { include: { venue: { select: { name: true } } } } } } },
    take: 30,
  });
  return rows.map((r) => ({
    id: r.id, matchId: r.matchId, duty: r.duty, status: r.status, when: r.match.scheduledAt, opStatus: r.match.opStatus,
    title: `${r.match.homeTeam?.name ?? r.match.homeStudent?.fullName ?? "To be decided"} v ${r.match.awayTeam?.name ?? r.match.awayStudent?.fullName ?? "To be decided"}`,
    event: r.match.event.name, tournament: r.match.event.tournament?.name ?? null,
    where: r.match.court ? `${r.match.court.venue.name} · ${r.match.court.name}` : null, live: LIVE_OPS.includes(r.match.opStatus),
  })).sort((a, b) => Number(b.live) - Number(a.live) || (a.when?.getTime() ?? Infinity) - (b.when?.getTime() ?? Infinity));
}

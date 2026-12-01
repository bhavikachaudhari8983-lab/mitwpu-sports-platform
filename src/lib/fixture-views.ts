// Part 8: fixture statuses, placeholders, lists, overviews, conflicts and exports.
//
// The 13 fixture statuses are derived from stored facts (operational status, publication, entrants, time, court and
// schedule history), so they can't drift apart from what live scoring and scheduling record. The stored status only
// changes through controlled transitions (scheduling, postpone/cancel/reinstate in match-management.ts; live and
// completed in match operations, Part 9).
import { prisma } from "./prisma";
import { ApiError } from "./api";
import { sideOf } from "./competition";
import { csvCell } from "./tournament-reports";
import { formatIst, toIstLocal } from "./tournaments";
import { isPublishable } from "./result-status";

export const FIXTURE_STATUSES = ["DRAFT", "SCHEDULED", "PENDING_CONFIRMATION", "PUBLISHED", "READY", "IN_PROGRESS", "COMPLETED", "POSTPONED", "RESCHEDULED", "CANCELLED", "WALKOVER", "BYE", "AWAITING_PARTICIPANTS"] as const;
export type FixtureStatus = (typeof FIXTURE_STATUSES)[number];
export const FIXTURE_STATUS_LABEL: Record<FixtureStatus, string> = {
  DRAFT: "Draft", SCHEDULED: "Scheduled (not published)", PENDING_CONFIRMATION: "Pending confirmation", PUBLISHED: "Published", READY: "Ready",
  IN_PROGRESS: "In progress", COMPLETED: "Completed", POSTPONED: "Postponed", RESCHEDULED: "Rescheduled", CANCELLED: "Cancelled",
  WALKOVER: "Walkover", BYE: "Bye", AWAITING_PARTICIPANTS: "Awaiting participants",
};
export const FIXTURE_STATUS_HELP: Record<FixtureStatus, string> = {
  DRAFT: "In a draft draw, no time yet. Only organisers see it.",
  SCHEDULED: "Has a time but isn't published yet. Only organisers see it.",
  PENDING_CONFIRMATION: "The draw is approved; the fixture is waiting to be published.",
  PUBLISHED: "Public, but still missing a time or a court.",
  READY: "Public, both sides known, time and court set.",
  IN_PROGRESS: "Being played (match operations).",
  COMPLETED: "Finished (match operations).",
  POSTPONED: "Postponed; waiting for a new time.",
  RESCHEDULED: "Public and moved after publication (history kept).",
  CANCELLED: "Cancelled (can be reinstated).",
  WALKOVER: "Decided without play.",
  BYE: "No opponent: the entrant goes straight through.",
  AWAITING_PARTICIPANTS: "Waits for the winner/loser of an earlier match.",
};

/** Badge tone per fixture status (matches the UI Badge tones). */
export const FS_TONE: Record<FixtureStatus, "success" | "warning" | "danger" | "info" | "neutral"> = {
  DRAFT: "neutral", SCHEDULED: "neutral", PENDING_CONFIRMATION: "warning", PUBLISHED: "info", READY: "success", IN_PROGRESS: "danger", COMPLETED: "success",
  POSTPONED: "warning", RESCHEDULED: "info", CANCELLED: "danger", WALKOVER: "neutral", BYE: "neutral", AWAITING_PARTICIPANTS: "neutral",
};

/** Stored operational statuses and the moves allowed between them (enforced in match-management / live scoring). */
export const STORED_MOVES: Record<string, string[]> = {
  SCHEDULED: ["LIVE", "POSTPONED", "CANCELLED", "COMPLETED", "WALKOVER"],
  LIVE: ["POSTPONED", "COMPLETED", "WALKOVER"],
  POSTPONED: ["SCHEDULED", "CANCELLED"],
  CANCELLED: ["SCHEDULED"],
  COMPLETED: [],
  WALKOVER: [],
};

type StatusInput = { bye: boolean; status: string; publishedAt: Date | null; scheduledAt: Date | null; courtId: string | null; hasHome: boolean; hasAway: boolean; rescheduled: boolean; drawStatus: string | null };
export function fixtureStatus(m: StatusInput): FixtureStatus {
  if (m.bye) return "BYE";
  if (m.status === "LIVE") return "IN_PROGRESS";
  if (m.status === "COMPLETED") return "COMPLETED";
  if (m.status === "WALKOVER") return "WALKOVER";
  if (m.status === "CANCELLED") return "CANCELLED";
  if (m.status === "POSTPONED") return "POSTPONED";
  if (!m.hasHome || !m.hasAway) return "AWAITING_PARTICIPANTS";
  if (!m.publishedAt) {
    if (m.drawStatus === "APPROVED" || m.drawStatus === "LOCKED" || m.drawStatus === "PUBLISHED") return "PENDING_CONFIRMATION";
    return m.scheduledAt ? "SCHEDULED" : "DRAFT";
  }
  if (m.rescheduled) return "RESCHEDULED";
  return m.scheduledAt && m.courtId ? "READY" : "PUBLISHED";
}

/** "Winner of Match 4" / "Loser of Match 7" for a side not yet known. */
export function placeholders(ms: Array<{ id: string; matchNumber: number | null; nextMatchId: string | null; nextSide: string | null; loserNextMatchId: string | null; loserNextSide: string | null }>) {
  const out = new Map<string, string>(); // `${matchId}:${side}` → text
  for (const f of ms) {
    if (f.nextMatchId && f.nextSide) out.set(`${f.nextMatchId}:${f.nextSide}`, `Winner of Match ${f.matchNumber ?? "?"}`);
    if (f.loserNextMatchId && f.loserNextSide) out.set(`${f.loserNextMatchId}:${f.loserNextSide}`, `Loser of Match ${f.matchNumber ?? "?"}`);
  }
  return out;
}

export type FixtureFilters = { eventId?: string; status?: string; date?: string; venueId?: string; courtId?: string; entrant?: string; round?: string; group?: string; q?: string; published?: "yes" | "no" };
export type Audience = { kind: "STAFF_ALL" } | { kind: "PUBLIC" } | { kind: "ENTRANT"; teamIds: string[]; studentIds: string[] } | { kind: "OFFICIAL"; staffId: string };

const include = {
  event: { include: { sport: true } },
  court: { include: { venue: true } },
  draw: { select: { version: true, status: true, approvedById: true } },
  homeTeam: { include: { school: true } }, awayTeam: { include: { school: true } },
  homeStudent: { select: { id: true, fullName: true, universityName: true, school: { select: { name: true } } } },
  awayStudent: { select: { id: true, fullName: true, universityName: true, school: { select: { name: true } } } },
  officials: { include: { staff: { select: { name: true } } } },
  scheduleChanges: { where: { kind: { in: ["RESCHEDULED", "COURT_CHANGED"] as string[] } }, select: { createdAt: true }, orderBy: { createdAt: "desc" as const }, take: 1 },
} as const;

export type FixtureRow = Awaited<ReturnType<typeof fixtureRows>>[number];

/**
 * Fixtures of a tournament for one audience. PUBLIC and ENTRANT audiences only ever get published fixtures; OFFICIAL
 * gets only the fixtures they are assigned to; STAFF_ALL (fixtures.view) gets everything, including drafts.
 */
export async function fixtureRows(tournamentId: string | null, filters: FixtureFilters, audience: Audience) {
  const where: Record<string, unknown> = tournamentId ? { event: { tournamentId } } : {};
  const and: object[] = [];
  if (audience.kind !== "STAFF_ALL") and.push({ publishedAt: { not: null } }, { bye: false });
  if (audience.kind === "ENTRANT") and.push({ OR: [{ homeTeamId: { in: audience.teamIds } }, { awayTeamId: { in: audience.teamIds } }, { homeStudentId: { in: audience.studentIds } }, { awayStudentId: { in: audience.studentIds } }] });
  if (audience.kind === "OFFICIAL") { and.length = 0; and.push({ officials: { some: { staffId: audience.staffId } } }); }
  if (filters.eventId) where.eventId = filters.eventId;
  if (filters.courtId) where.courtId = filters.courtId;
  if (filters.venueId) where.court = { venueId: filters.venueId };
  if (filters.round) where.roundLabel = filters.round;
  if (filters.group) where.group = filters.group;
  if (filters.published === "yes") and.push({ publishedAt: { not: null } });
  if (filters.published === "no") and.push({ publishedAt: null });
  if (filters.date && /^\d{4}-\d{2}-\d{2}$/.test(filters.date)) {
    const from = new Date(`${filters.date}T00:00:00+05:30`);
    and.push({ scheduledAt: { gte: from, lt: new Date(from.getTime() + 86_400_000) } });
  }
  if (filters.entrant) {
    const [k, id] = filters.entrant.split(":");
    if (k === "t") and.push({ OR: [{ homeTeamId: id }, { awayTeamId: id }] });
    if (k === "s") and.push({ OR: [{ homeStudentId: id }, { awayStudentId: id }] });
  }
  if (and.length) where.AND = and;
  const ms = await prisma.match.findMany({ where, include, orderBy: [{ scheduledAt: "asc" }, { eventId: "asc" }, { matchNumber: "asc" }] });
  // Placeholders need every match of the events involved (feeders may be filtered out of this list).
  const eventIds = [...new Set(ms.map((m) => m.eventId))];
  const links = await prisma.match.findMany({ where: { eventId: { in: eventIds } }, select: { id: true, matchNumber: true, nextMatchId: true, nextSide: true, loserNextMatchId: true, loserNextSide: true } });
  const ph = placeholders(links);
  const staff = audience.kind === "STAFF_ALL" || audience.kind === "OFFICIAL";
  let rows = ms.map((m) => {
    const h = sideOf(m, "HOME"), a = sideOf(m, "AWAY");
    const rescheduled = !!m.publishedAt && !!m.scheduleChanges[0] && m.scheduleChanges[0].createdAt > m.publishedAt;
    const fs = fixtureStatus({ bye: m.bye, status: m.status, publishedAt: m.publishedAt, scheduledAt: m.scheduledAt, courtId: m.courtId, hasHome: !!h, hasAway: !!a, rescheduled, drawStatus: m.draw?.status ?? null });
    const pub = isPublishable(m.resultStatus);
    return {
      id: m.id, eventId: m.eventId, event: `${m.event.sport.name} · ${m.event.name}`, sportId: m.event.sportId, isTeam: m.event.sport.isTeam,
      number: m.matchNumber, stage: m.stage, round: m.roundLabel, roundNo: m.round, group: m.group, bracket: m.bracket, division: m.division,
      home: h?.name ?? ph.get(`${m.id}:HOME`) ?? (m.bye ? "—" : "To be decided"), away: a?.name ?? ph.get(`${m.id}:AWAY`) ?? (m.bye ? "Bye" : "To be decided"),
      homeKey: h?.key ?? null, awayKey: a?.key ?? null, homeKnown: !!h, awayKnown: !!a,
      homeInst: h?.institution ?? "", awayInst: a?.institution ?? "",
      scheduledAt: m.scheduledAt, when: formatIst(m.scheduledAt), whenLocal: toIstLocal(m.scheduledAt),
      courtId: m.courtId, venueId: m.court?.venueId ?? null, venue: m.court ? m.court.venue.name : m.venue, court: m.court?.name ?? null,
      status: m.status, statusReason: m.statusReason, fixtureStatus: fs, fixtureLabel: FIXTURE_STATUS_LABEL[fs],
      published: !!m.publishedAt, publishedAt: m.publishedAt,
      officials: m.officials.map((o) => `${o.staff.name} (${o.duty === "REFEREE" ? "referee" : "scorer"})`),
      score: pub && m.homeScore != null ? `${m.homeScore}–${m.awayScore}` : null,
      notes: staff ? m.notes : null, drawVersion: m.draw?.version ?? null, drawStatus: m.draw?.status ?? null,
      updatedAt: m.updatedAt.toISOString(), bye: m.bye,
    };
  });
  if (filters.status) rows = rows.filter((r) => r.fixtureStatus === filters.status);
  if (filters.q) { const q = filters.q.toLowerCase(); rows = rows.filter((r) => `${r.home} ${r.away} ${r.event} ${r.round}`.toLowerCase().includes(q)); }
  return rows;
}

/** Overlapping fixtures already on the schedule (same court, team or athlete), for the organiser overview. */
export async function scheduleConflicts(tournamentId: string) {
  const ms = await prisma.match.findMany({
    where: { event: { tournamentId }, bye: false, status: { in: ["SCHEDULED", "LIVE"] }, scheduledAt: { not: null } },
    include: { event: { select: { name: true, periods: true, periodMinutes: true } }, homeTeam: { select: { members: { select: { studentId: true } } } }, awayTeam: { select: { members: { select: { studentId: true } } } } },
    orderBy: { scheduledAt: "asc" },
  });
  const span = (m: (typeof ms)[number]) => { const s = m.scheduledAt!.getTime(); const len = m.durationMin ?? (m.event.periods && m.event.periodMinutes ? m.event.periods * m.event.periodMinutes + 20 : 45); return [s, s + len * 60_000]; };
  const people = (m: (typeof ms)[number]) => new Set([m.homeStudentId, m.awayStudentId, m.homeTeamId, m.awayTeamId, ...(m.homeTeam?.members ?? []).map((x) => x.studentId), ...(m.awayTeam?.members ?? []).map((x) => x.studentId)].filter((x): x is string => !!x));
  const out: Array<{ a: string; b: string; kind: "COURT" | "ENTRANT"; text: string }> = [];
  for (let i = 0; i < ms.length; i++) {
    const [s1, e1] = span(ms[i]);
    const p1 = people(ms[i]);
    for (let j = i + 1; j < ms.length; j++) {
      const [s2] = span(ms[j]);
      if (s2 >= e1) break;
      if (ms[i].courtId && ms[i].courtId === ms[j].courtId) out.push({ a: ms[i].id, b: ms[j].id, kind: "COURT", text: `Match ${ms[i].matchNumber} (${ms[i].event.name}) and match ${ms[j].matchNumber} (${ms[j].event.name}) overlap on the same court at ${formatIst(ms[j].scheduledAt)}` });
      else if ([...people(ms[j])].some((x) => p1.has(x))) out.push({ a: ms[i].id, b: ms[j].id, kind: "ENTRANT", text: `Match ${ms[i].matchNumber} (${ms[i].event.name}) and match ${ms[j].matchNumber} (${ms[j].event.name}) share a team or athlete at overlapping times` });
      void s1;
    }
  }
  return out;
}

/** Per-event summary for the organiser's fixtures overview. */
export async function fixtureOverview(tournamentId: string) {
  const t = await prisma.tournament.findUnique({ where: { id: tournamentId }, select: { id: true, name: true } });
  if (!t) throw new ApiError(404, "Tournament not found");
  const [events, rows, conflicts, heats] = await Promise.all([
    prisma.event.findMany({ where: { tournamentId, active: true }, include: { sport: true, draws: { where: { status: { not: "SUPERSEDED" } }, orderBy: { version: "desc" }, take: 1 }, _count: { select: { draws: true } } }, orderBy: [{ sport: { name: "asc" } }, { name: "asc" }] }),
    fixtureRows(tournamentId, {}, { kind: "STAFF_ALL" }),
    scheduleConflicts(tournamentId),
    prisma.heat.groupBy({ by: ["eventId"], where: { event: { tournamentId } }, _count: { _all: true } }),
  ]);
  const heatCount = new Map(heats.map((h) => [h.eventId, h._count._all]));
  const perEvent = events.map((e) => {
    const mine = rows.filter((r) => r.eventId === e.id && !r.bye);
    const counts: Partial<Record<FixtureStatus, number>> = {};
    for (const r of mine) counts[r.fixtureStatus] = (counts[r.fixtureStatus] ?? 0) + 1;
    const d = e.draws[0];
    return {
      id: e.id, name: `${e.sport.name} · ${e.name}`, format: e.format, draw: d ? { id: d.id, version: d.version, status: d.status, method: d.method } : null, versions: e._count.draws,
      total: mine.length, heats: heatCount.get(e.id) ?? 0, counts, unscheduled: mine.filter((r) => !r.scheduledAt && ["SCHEDULED"].includes(r.status)).length, unpublished: mine.filter((r) => !r.published).length,
    };
  });
  const totals: Partial<Record<FixtureStatus, number>> = {};
  for (const r of rows) if (!r.bye) totals[r.fixtureStatus] = (totals[r.fixtureStatus] ?? 0) + 1;
  return { t, perEvent, totals, conflicts, total: rows.filter((r) => !r.bye).length };
}

/** CSV of a fixture list (formula-safe cells; opens in Excel). */
export function fixturesCsv(rows: FixtureRow[], staff: boolean) {
  const head = ["Match", "Event", "Stage", "Round", "Group", "Home", "Away", "Date and time (IST)", "Venue", "Court", "Status", ...(staff ? ["Published", "Officials", "Notes", "Draw version"] : [])];
  const body = rows.filter((r) => !r.bye).map((r) => [r.number, r.event, r.stage ?? "", r.round, r.group ?? "", r.home, r.away, r.scheduledAt ? r.when : "", r.venue ?? "", r.court ?? "", r.fixtureLabel + (r.statusReason ? ` (${r.statusReason})` : ""), ...(staff ? [r.published ? "Yes" : "No", r.officials.join("; "), r.notes ?? "", r.drawVersion ?? ""] : [])]);
  return "﻿" + [head, ...body].map((row) => row.map(csvCell).join(",")).join("\r\n");
}

/** Who the viewer is, for fixture visibility: teams they manage or play in, and their own entries. */
export async function entrantAudience(viewer: { staffId?: string; staffRole?: string; studentId?: string }): Promise<Audience> {
  const teamIds = new Set<string>(), studentIds = new Set<string>();
  if (viewer.staffId) {
    const { myInstitutionIds } = await import("./permissions");
    const insts = viewer.staffRole ? await myInstitutionIds({ id: viewer.staffId, role: viewer.staffRole }) : [];
    for (const t of await prisma.team.findMany({ where: { OR: [{ managerId: viewer.staffId }, ...(insts.length ? [{ institutionId: { in: insts } }] : [])] }, select: { id: true } })) teamIds.add(t.id);
  }
  if (viewer.studentId) {
    studentIds.add(viewer.studentId);
    for (const m of await prisma.teamMember.findMany({ where: { studentId: viewer.studentId }, select: { teamId: true } })) teamIds.add(m.teamId);
  }
  return { kind: "ENTRANT", teamIds: [...teamIds], studentIds: [...studentIds] };
}

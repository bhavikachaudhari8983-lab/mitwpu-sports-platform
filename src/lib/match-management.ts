// Match management: venues & courts, scheduling with clash checks, postpone / cancel / reinstate, and match officials.
import { prisma } from "./prisma";
import { ApiError } from "./api";
import { can } from "./permissions";
import { audit, type Actor } from "./audit";
import { formatIst } from "./tournaments";
import type { StaffSession } from "./rbac";

export const MATCH_DUTIES = ["SCOREKEEPER", "REFEREE"] as const;
export type MatchDuty = (typeof MATCH_DUTIES)[number];
export const DUTY_LABEL: Record<MatchDuty, string> = { SCOREKEEPER: "Scorer", REFEREE: "Referee" };

/** Matches that occupy their time slot (finished, postponed and cancelled ones don't block a court or a team). */
const ACTIVE_STATUSES = ["SCHEDULED", "LIVE"];
const DEFAULT_MINUTES = 45;

/** Planned length in minutes: set per match, else from the event format (periods × minutes + 20 changeover), else 45. */
export function plannedMinutes(m: { durationMin: number | null; event: { periods: number | null; periodMinutes: number | null } }): number {
  if (m.durationMin) return m.durationMin;
  if (m.event.periods && m.event.periodMinutes) return m.event.periods * m.event.periodMinutes + 20;
  return DEFAULT_MINUTES;
}

// ---------- venues & courts ----------
const cleanName = (s: string) => s.trim().replace(/\s+/g, " ");

export async function createVenue(name: string, address: string | null, actor: Actor, ip: string | null) {
  const n = cleanName(name);
  if (await prisma.venue.findUnique({ where: { name: n } })) throw new ApiError(409, "A venue with this name already exists.", { name: "Already exists" });
  const v = await prisma.venue.create({ data: { name: n, address: address?.trim() || null } });
  await audit({ actor, action: "COMPETITION_CHANGED", entityType: "Venue", entityId: v.id, summary: `Venue added: ${n}`, ip });
  return v;
}

export async function addCourt(venueId: string, name: string, actor: Actor, ip: string | null) {
  const v = await prisma.venue.findUnique({ where: { id: venueId } });
  if (!v) throw new ApiError(404, "Venue not found");
  const n = cleanName(name);
  if (await prisma.court.findUnique({ where: { venueId_name: { venueId, name: n } } })) throw new ApiError(409, "This venue already has a court with that name.", { name: "Already exists" });
  const c = await prisma.court.create({ data: { venueId, name: n } });
  await audit({ actor, action: "COMPETITION_CHANGED", entityType: "Court", entityId: c.id, summary: `Court added: ${v.name} · ${n}`, ip });
  return c;
}

export async function setCourtActive(courtId: string, active: boolean, actor: Actor, ip: string | null) {
  const c = await prisma.court.update({ where: { id: courtId }, data: { active }, include: { venue: true } });
  await audit({ actor, action: "COMPETITION_CHANGED", entityType: "Court", entityId: c.id, summary: `Court ${c.venue.name} · ${c.name} ${active ? "re-opened" : "closed"}`, ip });
}

// ---------- clash checks ----------
export type Clash = { kind: "COURT" | "ENTRANT" | "OFFICIAL" | "REST" | "VENUE"; matchId: string | null; message: string };

const matchInclude = {
  event: { select: { name: true, periods: true, periodMinutes: true, breakMinutes: true, sportId: true, sport: { select: { name: true } } } },
  court: { include: { venue: true } },
  homeTeam: { select: { name: true, members: { select: { studentId: true } } } },
  awayTeam: { select: { name: true, members: { select: { studentId: true } } } },
  homeStudent: { select: { id: true, fullName: true } },
  awayStudent: { select: { id: true, fullName: true } },
  officials: { select: { staffId: true, staff: { select: { name: true } } } },
} as const;

type FullMatch = NonNullable<Awaited<ReturnType<typeof loadMatch>>>;
function loadMatch(id: string) {
  return prisma.match.findUnique({ where: { id }, include: matchInclude });
}

/** Every athlete taking part in a match: individual athletes and every member of each team. */
function athletesOf(m: Pick<FullMatch, "homeTeam" | "awayTeam" | "homeStudent" | "awayStudent">): Set<string> {
  const ids = new Set<string>();
  if (m.homeStudent) ids.add(m.homeStudent.id);
  if (m.awayStudent) ids.add(m.awayStudent.id);
  for (const t of [m.homeTeam, m.awayTeam]) for (const mem of t?.members ?? []) ids.add(mem.studentId);
  return ids;
}

const label = (m: Pick<FullMatch, "event" | "roundLabel">) => `${m.event.sport.name} · ${m.event.name} (${m.roundLabel})`;

// ---------- schedule history ----------
type Snapshot = { scheduledAt: string | null; courtId: string | null; court: string | null; status: string; statusReason: string | null };
export function snapshot(m: { scheduledAt: Date | null; courtId: string | null; status: string; statusReason: string | null; court?: { name: string; venue: { name: string } } | null }): Snapshot {
  return { scheduledAt: m.scheduledAt?.toISOString() ?? null, courtId: m.courtId, court: m.court ? `${m.court.venue.name} · ${m.court.name}` : null, status: m.status, statusReason: m.statusReason };
}
/** Teams/athletes affected by a change to this match (names only, for the notice and the record). */
function affectedNames(m: { homeTeam?: { name: string } | null; awayTeam?: { name: string } | null; homeStudent?: { fullName: string | null } | null; awayStudent?: { fullName: string | null } | null }): string[] {
  return [m.homeTeam?.name, m.awayTeam?.name, m.homeStudent?.fullName, m.awayStudent?.fullName].filter((x): x is string => !!x);
}
/** Preserves the old schedule: one ScheduleChange row per change, never edited. */
export async function recordScheduleChange(matchId: string, kind: string, before: Snapshot, after: Snapshot, reason: string | null, affected: string[], actor: Actor) {
  // Tell the affected athletes and team managers, but only about published fixtures (drafts aren't public yet).
  // A first-time schedule isn't a change.
  if (kind !== "SCHEDULED") {
    const when = after.scheduledAt ? formatIst(new Date(after.scheduledAt)) : "time to be announced";
    const words: Record<string, string> = { RESCHEDULED: `has moved to ${when}${after.court ? ` at ${after.court}` : ""}`, COURT_CHANGED: `has moved to ${after.court ?? "another court"} (${when})`, POSTPONED: "has been postponed", CANCELLED: "has been cancelled", REINSTATED: `is back on the schedule: ${when}`, ENTRANT_CHANGED: "has a change of opponent" };
    const m = await prisma.match.findUnique({ where: { id: matchId }, select: { roundLabel: true, publishedAt: true, event: { select: { name: true, tournamentId: true, sport: { select: { name: true } } } } } });
    if (m?.publishedAt) {
      const { affectedOf, tellAffected } = await import("./draws");
      await tellAffected(await affectedOf({ matchIds: [matchId] }), { title: `Schedule change: ${m.event.sport.name} · ${m.event.name}`, body: `Your match (${m.roundLabel}) ${words[kind] ?? "has changed"}.${before.scheduledAt && kind === "RESCHEDULED" ? ` It was ${formatIst(new Date(before.scheduledAt))}.` : ""}${reason ? ` Reason: ${reason}` : ""}`, link: "/status", matchId, tournamentId: m.event.tournamentId });
    }
  }
  await prisma.scheduleChange.create({
    data: {
      matchId, kind, before: JSON.stringify(before), after: JSON.stringify(after), reason, affected: JSON.stringify(affected),
      actorId: actor.type === "SYSTEM" ? null : actor.id, actorName: actor.type === "SYSTEM" ? "System" : actor.name,
    },
  });
}

/** The schedule history of a match, newest first, with the old and new values parsed. */
export async function scheduleHistory(matchId: string) {
  const rows = await prisma.scheduleChange.findMany({ where: { matchId }, orderBy: { createdAt: "desc" } });
  return rows.map((r) => ({ ...r, before: JSON.parse(r.before) as Snapshot, after: JSON.parse(r.after) as Snapshot, affected: r.affected ? (JSON.parse(r.affected) as string[]) : [] }));
}

// ---------- venue rules ----------
const IST_OFFSET = 330 * 60_000;
const istMinutes = (d: Date) => { const x = new Date(d.getTime() + IST_OFFSET); return x.getUTCHours() * 60 + x.getUTCMinutes(); };
const hm = (s: string) => { const [h, m] = s.split(":").map(Number); return h * 60 + m; };

/**
 * Why a court can't be used from `start` to `end` for this sport: closed court or venue, a sport the venue isn't set up
 * for, outside opening hours (IST), or an unavailability period (maintenance, other booking). Empty = usable.
 */
export async function venueProblems(courtId: string, start: Date, end: Date, sportId: string | null): Promise<string[]> {
  const c = await prisma.court.findUnique({ where: { id: courtId }, include: { venue: { include: { unavailability: { where: { startsAt: { lt: end }, endsAt: { gt: start } } } } } } });
  if (!c) return ["Court not found"];
  return venueProblemsOf(c, start, end, sportId);
}
type CourtWithVenue = { id: string; name: string; active: boolean; venue: { name: string; active: boolean; sports: string | null; opensAt: string | null; closesAt: string | null; unavailability: Array<{ courtId: string | null; startsAt: Date; endsAt: Date; reason: string }> } };
export function venueProblemsOf(c: CourtWithVenue, start: Date, end: Date, sportId: string | null): string[] {
  const out: string[] = [];
  if (!c.active || !c.venue.active) out.push(`${c.venue.name} · ${c.name} is closed`);
  if (sportId && c.venue.sports) {
    try { const list = JSON.parse(c.venue.sports) as string[]; if (Array.isArray(list) && list.length && !list.includes(sportId)) out.push(`${c.venue.name} isn't set up for this sport`); } catch { /* ignore bad JSON */ }
  }
  if (c.venue.opensAt && c.venue.closesAt) {
    const s = istMinutes(start), e = istMinutes(end);
    const sameDay = end.getTime() - start.getTime() < 24 * 3600_000 && e >= s;
    if (!sameDay || s < hm(c.venue.opensAt) || e > hm(c.venue.closesAt)) out.push(`${c.venue.name} is open ${c.venue.opensAt}–${c.venue.closesAt}`);
  }
  for (const u of c.venue.unavailability) {
    if ((u.courtId === null || u.courtId === c.id) && u.startsAt < end && u.endsAt > start) out.push(`${u.courtId ? c.name : c.venue.name} unavailable ${formatIst(u.startsAt)} – ${formatIst(u.endsAt)}: ${u.reason}`);
  }
  return out;
}

/**
 * What would clash if this match were played from `start` for `minutes` on `courtId`:
 * the same court, any of the same athletes (also across events), or any of its officials, at an overlapping time.
 */
export async function findClashes(match: FullMatch, start: Date, minutes: number, courtId: string | null, officialIds: string[]): Promise<Clash[]> {
  const end = new Date(start.getTime() + minutes * 60_000);
  const nearby = await prisma.match.findMany({
    where: {
      id: { not: match.id },
      bye: false,
      status: { in: ACTIVE_STATUSES },
      scheduledAt: { gte: new Date(start.getTime() - 12 * 3600_000), lt: new Date(end.getTime() + 12 * 3600_000) },
    },
    include: matchInclude,
  });
  const mine = athletesOf(match);
  const myTeams = new Set([match.homeTeamId, match.awayTeamId].filter(Boolean));
  const clashes: Clash[] = courtId ? (await venueProblems(courtId, start, end, match.event.sportId)).map((message) => ({ kind: "VENUE" as const, matchId: null, message })) : [];
  const rest = (match.event.breakMinutes ?? 0) * 60_000;
  for (const o of nearby) {
    if (!o.scheduledAt) continue;
    const oEnd = new Date(o.scheduledAt.getTime() + plannedMinutes(o) * 60_000);
    if (!(o.scheduledAt < end && oEnd > start)) {
      // Not overlapping, but too close for the same team or athlete to rest (the event's rest time).
      if (rest && o.scheduledAt.getTime() < end.getTime() + rest && oEnd.getTime() > start.getTime() - rest) {
        const sharedT = [o.homeTeamId, o.awayTeamId].some((t) => t && myTeams.has(t));
        const sharedA = [...athletesOf(o)].some((id) => mine.has(id));
        if (sharedT || sharedA) clashes.push({ kind: "REST", matchId: o.id, message: `Less than ${match.event.breakMinutes} minutes' rest from ${label(o)} at ${formatIst(o.scheduledAt)}` });
      }
      continue;
    }
    const when = `${formatIst(o.scheduledAt)}`;
    if (courtId && o.courtId === courtId) clashes.push({ kind: "COURT", matchId: o.id, message: `${o.court?.name ?? "This court"} is already booked for ${label(o)} at ${when}` });
    // A team can't be in two places at once (even before its squad is filled in), nor can any athlete.
    const sharedTeam = [o.homeTeamId, o.awayTeamId].find((t) => t && myTeams.has(t));
    const shared = [...athletesOf(o)].filter((id) => mine.has(id));
    if (sharedTeam && !shared.length) clashes.push({ kind: "ENTRANT", matchId: o.id, message: `${sharedTeam === o.homeTeamId ? o.homeTeam?.name : o.awayTeam?.name} also plays ${label(o)} at ${when}` });
    if (shared.length) clashes.push({ kind: "ENTRANT", matchId: o.id, message: `${shared.length === 1 ? "An athlete" : `${shared.length} athletes`} in this match also play${shared.length === 1 ? "s" : ""} ${label(o)} at ${when}` });
    const busy = o.officials.filter((x) => officialIds.includes(x.staffId));
    for (const b of busy) clashes.push({ kind: "OFFICIAL", matchId: o.id, message: `${b.staff.name} is already officiating ${label(o)} at ${when}` });
  }
  return clashes;
}

function refuseIfLocked(m: { status: string }, what: string) {
  if (m.status === "COMPLETED" || m.status === "WALKOVER") throw new ApiError(409, `This match is finished, so its ${what} can't change.`);
}

async function refuseIfFinal(eventId: string) {
  const ev = await prisma.event.findUnique({ where: { id: eventId }, select: { resultsFinal: true } });
  if (ev?.resultsFinal) throw new ApiError(409, "Results for this event are final. Reopen them first.");
}

// ---------- scheduling ----------
export type ScheduleInput = { scheduledAt: Date | null; courtId: string | null; durationMin: number | null; version?: string; reason?: string | null };

/** Sets a match's time, court and length. Refused (with the reasons) if anything would clash. Rescheduling a postponed match puts it back on the schedule. */
export async function scheduleMatch(matchId: string, input: ScheduleInput, actor: Actor, ip: string | null) {
  const m = await loadMatch(matchId);
  if (!m) throw new ApiError(404, "Match not found");
  refuseIfLocked(m, "schedule");
  if (m.status === "CANCELLED") throw new ApiError(409, "This match is cancelled. Reinstate it first.");
  if (m.status === "LIVE" && input.scheduledAt && m.scheduledAt && input.scheduledAt.getTime() !== m.scheduledAt.getTime()) throw new ApiError(409, "This match is being played, so its start time can't change.");
  if (input.version && m.updatedAt.toISOString() !== input.version) throw new ApiError(409, "This match was changed by someone else. Refresh and check it before saving.");
  await refuseIfFinal(m.eventId);
  if (input.courtId) {
    const c = await prisma.court.findUnique({ where: { id: input.courtId }, include: { venue: true } });
    if (!c || !c.active || !c.venue.active) throw new ApiError(400, "Choose an open court.", { courtId: "This court is closed" });
  }
  if (input.durationMin != null && (input.durationMin < 5 || input.durationMin > 600)) throw new ApiError(400, "Length must be 5–600 minutes.", { durationMin: "5–600 minutes" });

  if (input.scheduledAt) {
    const minutes = input.durationMin ?? plannedMinutes(m);
    const clashes = await findClashes(m, input.scheduledAt, minutes, input.courtId, m.officials.map((o) => o.staffId));
    if (clashes.length) {
      throw new ApiError(409, `Can't schedule at this time: ${clashes.slice(0, 3).map((c) => c.message).join("; ")}${clashes.length > 3 ? ` (+${clashes.length - 3} more)` : ""}.`, { scheduledAt: "Clashes with another match" });
    }
  }
  const rescheduled = m.status === "POSTPONED" && !!input.scheduledAt;
  const before = snapshot(m);
  const updated = await prisma.match.update({
    where: { id: m.id },
    data: { scheduledAt: input.scheduledAt, courtId: input.courtId, durationMin: input.durationMin, ...(rescheduled ? { status: "SCHEDULED", statusReason: null } : {}) },
    include: { court: { include: { venue: true } } },
  });
  const court = updated.court;
  if (rescheduled) await (await import("./match-ops")).recordOpFromLegacy(m.id, "SCHEDULED", actor, input.reason?.trim() || "Rescheduled");
  const after = snapshot(updated);
  if (JSON.stringify(before) !== JSON.stringify(after)) {
    const kind = rescheduled ? "RESCHEDULED" : !before.scheduledAt ? "SCHEDULED" : before.scheduledAt !== after.scheduledAt ? "RESCHEDULED" : "COURT_CHANGED";
    await recordScheduleChange(m.id, kind, before, after, input.reason?.trim() || null, affectedNames(m), actor);
  }
  await audit({
    actor, action: "COMPETITION_CHANGED", entityType: "Match", entityId: m.id,
    summary: `${label(m)} ${rescheduled ? "rescheduled" : "scheduled"}: ${input.scheduledAt ? formatIst(input.scheduledAt) : "no time"}${court ? ` · ${court.venue.name} · ${court.name}` : ""}`, ip,
  });
}

// ---------- status ----------
export type StatusChange = "POSTPONED" | "CANCELLED" | "SCHEDULED";

/** Postpone, cancel, or reinstate (back to scheduled) a match, with a reason that's shown publicly. */
export async function setMatchStatus(matchId: string, to: StatusChange, reason: string, actor: Actor, ip: string | null) {
  const m = await prisma.match.findUnique({
    where: { id: matchId },
    include: { event: { include: { sport: true } }, court: { include: { venue: true } }, homeTeam: { select: { name: true } }, awayTeam: { select: { name: true } }, homeStudent: { select: { fullName: true } }, awayStudent: { select: { fullName: true } } },
  });
  if (!m) throw new ApiError(404, "Match not found");
  refuseIfLocked(m, "status");
  await refuseIfFinal(m.eventId);
  const r = reason.trim();
  if (to !== "SCHEDULED" && r.length < 3) throw new ApiError(400, "Give a reason. It's shown to teams and spectators.", { reason: "Required" });
  if (to === "POSTPONED" && !["SCHEDULED", "LIVE"].includes(m.status)) throw new ApiError(409, "Only scheduled or live matches can be postponed.");
  if (to === "CANCELLED") {
    if (!["SCHEDULED", "POSTPONED"].includes(m.status)) throw new ApiError(409, "Only scheduled or postponed matches can be cancelled.");
    if (m.event.format === "KNOCKOUT" || m.nextMatchId) throw new ApiError(409, "A knockout match can't be cancelled, because someone must go through. Record a walkover instead.");
  }
  if (to === "SCHEDULED" && !["POSTPONED", "CANCELLED"].includes(m.status)) throw new ApiError(409, "Only postponed or cancelled matches can be reinstated.");
  const before = snapshot(m);
  const updated = await prisma.match.update({ where: { id: m.id }, data: { status: to, statusReason: to === "SCHEDULED" ? null : r }, include: { court: { include: { venue: true } } } });
  // Part 9: keep the operation status in step (a live match being postponed is suspended first; events are kept).
  const ops = await import("./match-ops");
  if (to === "POSTPONED" && m.status === "LIVE") await ops.recordOpFromLegacy(m.id, "SUSPENDED", actor, r);
  await ops.recordOpFromLegacy(m.id, to, actor, r || "Reinstated");
  await recordScheduleChange(m.id, to === "SCHEDULED" ? "REINSTATED" : to, before, snapshot(updated), r || null, affectedNames(m), actor);
  const what = { POSTPONED: "postponed", CANCELLED: "cancelled", SCHEDULED: "reinstated" }[to];
  await audit({ actor, action: "COMPETITION_CHANGED", entityType: "Match", entityId: m.id, summary: `${m.event.sport.name} · ${m.event.name} (${m.roundLabel}) ${what}${r ? `: ${r}` : ""}`, ip });
}

// ---------- officials ----------
/** Sets (or, with staffId null, removes) the scorer or referee of a match. One of each per match. */
export async function setOfficial(matchId: string, duty: MatchDuty, staffId: string | null, actor: Actor & { type: "STAFF" }, ip: string | null) {
  const m = await loadMatch(matchId);
  if (!m) throw new ApiError(404, "Match not found");
  refuseIfLocked(m, "officials");
  const current = await prisma.matchOfficial.findFirst({ where: { matchId, duty } });
  if (!staffId) {
    if (current) {
      await prisma.matchOfficial.delete({ where: { id: current.id } });
      await audit({ actor, action: "COMPETITION_CHANGED", entityType: "Match", entityId: m.id, summary: `${DUTY_LABEL[duty]} removed from ${label(m)}`, ip });
    }
    return;
  }
  const staff = await prisma.staffUser.findUnique({ where: { id: staffId } });
  if (!staff || !staff.active || !["OFFICIAL", "ADMIN", "SUPER_ADMIN"].includes(staff.role)) throw new ApiError(400, "Choose an active official.", { staffId: "Not an active official" });
  if (m.scheduledAt && ACTIVE_STATUSES.includes(m.status)) {
    const busy = (await findClashes(m, m.scheduledAt, plannedMinutes(m), null, [staffId])).filter((c) => c.kind === "OFFICIAL");
    if (busy.length) throw new ApiError(409, `${busy[0].message}.`, { staffId: "Busy at this time" });
  }
  await prisma.$transaction([
    ...(current ? [prisma.matchOfficial.delete({ where: { id: current.id } })] : []),
    prisma.matchOfficial.create({ data: { matchId, staffId, duty, assignedById: actor.id } }),
  ]);
  await audit({ actor, action: "COMPETITION_CHANGED", entityType: "Match", entityId: m.id, summary: `${staff.name} assigned as ${DUTY_LABEL[duty].toLowerCase()} for ${label(m)}`, ip });
}

/** May this staff member enter the live score for this match? Admins: any match. Officials: only matches they're the scorer of. */
export async function canScore(staff: Pick<StaffSession, "id" | "role">, matchId: string): Promise<boolean> {
  // Admins; officials assigned as scorer/referee; tournament referees/scorers (see permissions.ts).
  return can(staff, "matches.score", { matchId });
}

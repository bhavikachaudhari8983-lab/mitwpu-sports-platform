// Running an event after registration: entrants → fixtures → results → standings → podium → medal tally.
// Only APPROVED athletes ever appear here, so every fixture is between verified, eligible people.
import { countsInStandings } from "./result-status";
import { prisma } from "./prisma";
import { audit, type Actor } from "./audit";
import { ApiError } from "./api";
import { FORMATS, UNIVERSITY_NAME, type Format } from "./constants";

import { doubleElimination, groupStage, knockout, knockoutFromGroups, roundRobin, seedOrder, swissPairing, entrantKey, type Entrant, type PlannedMatch } from "./fixtures";
export type { Entrant } from "./fixtures";
export { roundRobin, knockout } from "./fixtures";

const NO_DIVISION = "";
const divKey = (d: string | null | undefined) => d ?? NO_DIVISION;

/** Institution shown on tables and the medal tally: a host-university school, or the outside college. */
export function institutionOf(s: { school?: { name: string } | null; universityName?: string | null }): string {
  return s.school?.name ?? s.universityName ?? UNIVERSITY_NAME;
}
export function teamInstitution(t: { school?: { name: string } | null; collegeName?: string | null }): string {
  return t.school?.name ?? t.collegeName ?? UNIVERSITY_NAME;
}

async function loadEvent(eventId: string) {
  const ev = await prisma.event.findUnique({ where: { id: eventId }, include: { sport: true } });
  if (!ev) throw new ApiError(404, "Event not found");
  return ev;
}

/** Entry statuses that keep an entrant out of fixtures. */
const EXCLUDED_ENTRY = ["REJECTED", "WITHDRAWN", "DISQUALIFIED", "WAITLISTED", "INCOMPLETE"];

/**
 * Who competes: approved teams for team sports; otherwise athletes whose profile is APPROVED (verified) and whose entry
 * isn't rejected, withdrawn, disqualified, waitlisted or incomplete. Unverified people never reach fixtures.
 */
export async function entrantsFor(eventId: string): Promise<Entrant[]> {
  const ev = await loadEvent(eventId);
  if (ev.sport.isTeam) {
    const teams = await prisma.team.findMany({ where: { eventId, status: "APPROVED" }, include: { school: true }, orderBy: { name: "asc" } });
    return teams.map((t) => ({ teamId: t.id, studentId: null, name: t.name, institution: teamInstitution(t), division: null, seed: t.seed }));
  }
  const regs = await prisma.registration.findMany({
    where: { eventId, student: { status: "APPROVED" }, status: { notIn: EXCLUDED_ENTRY } },
    include: { weightCategory: true, student: { select: { id: true, fullName: true, universityName: true, school: { select: { name: true } } } } },
  });
  return regs
    .map((r) => ({ teamId: null, studentId: r.student.id, name: r.student.fullName ?? "—", institution: institutionOf(r.student), division: ev.sport.isWeightCategory ? (r.weightCategory?.name ?? null) : null, seed: r.seed }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

const sideData = (e: Entrant | null, side: "home" | "away") =>
  side === "home" ? { homeTeamId: e?.teamId ?? null, homeStudentId: e?.studentId ?? null } : { awayTeamId: e?.teamId ?? null, awayStudentId: e?.studentId ?? null };

const BRACKET_FORMATS = ["KNOCKOUT", "GROUPS_KNOCKOUT", "DOUBLE_ELIMINATION"];
export const isKnockoutLike = (f: string | null | undefined) => !!f && BRACKET_FORMATS.includes(f);

/** Creates planned matches (later rounds first so links resolve), applies byes, numbers matches. */
async function createPlanned(eventId: string, planned: PlannedMatch[], venue: string | null, times: Map<string, Date>) {
  const ids = new Map<string, string>();
  for (const m of [...planned].sort((a, b) => b.round - a.round)) {
    const created = await prisma.match.create({
      data: {
        eventId, division: m.division, round: m.round, roundLabel: m.roundLabel, slot: m.slot, bye: !!m.bye, group: m.group ?? null, bracket: m.bracket ?? null,
        ...sideData(m.home, "home"), ...sideData(m.away, "away"),
        scheduledAt: times.get(`${m.round}:${divKey(m.division)}`) ?? null, venue,
        nextMatchId: m.nextKey ? ids.get(m.nextKey) ?? null : null, nextSide: m.nextSide ?? null,
        loserNextMatchId: m.loserNextKey ? ids.get(m.loserNextKey) ?? null : null, loserNextSide: m.loserNextSide ?? null,
        resultStatus: "NONE",
      },
    });
    ids.set(m.key, created.id);
  }
  // Byes: the present side goes straight through (a bye is a confirmed walkover).
  for (const m of await prisma.match.findMany({ where: { eventId, bye: true, status: "SCHEDULED" } })) {
    const winner = m.homeTeamId || m.homeStudentId ? "HOME" : "AWAY";
    await prisma.match.update({ where: { id: m.id }, data: { status: "WALKOVER", winner, resultStatus: "CONFIRMED" } });
    await advance(m.id);
  }
  // Printed match numbers in playing order.
  const all = await prisma.match.findMany({ where: { eventId }, orderBy: [{ round: "asc" }, { group: "asc" }, { division: "asc" }, { slot: "asc" }], select: { id: true } });
  for (let i = 0; i < all.length; i++) await prisma.match.update({ where: { id: all[i].id }, data: { matchNumber: i + 1 } });
}

function timetable(ev: { periods: number | null; periodMinutes: number | null; eventDate: string | null; breakMinutes?: number | null }, planned: PlannedMatch[], startAt?: Date | null) {
  const slotMinutes = (ev.periods && ev.periodMinutes ? ev.periods * ev.periodMinutes + 20 : 45) + (ev.breakMinutes ?? 0);
  const start = startAt ?? (ev.eventDate ? new Date(`${ev.eventDate}T09:00:00+05:30`) : null);
  const times = new Map<string, Date>();
  let cursor = start ? start.getTime() : 0;
  for (const m of [...planned].sort((a, b) => a.round - b.round || divKey(a.division).localeCompare(divKey(b.division)))) {
    const k = `${m.round}:${divKey(m.division)}`;
    if (!times.has(k) && start) {
      times.set(k, new Date(cursor));
      cursor += slotMinutes * 60_000;
    }
  }
  return times;
}

/**
 * Replaces the fixture list from the confirmed entrants. Refused once any match has started, so results are never
 * lost. GROUPS_KNOCKOUT creates the group stage (the knockout follows with generateKnockoutStage); SWISS creates
 * round 1 (later rounds with generateNextSwissRound).
 */
export async function generateFixtures(eventId: string, actor: Actor, ip: string | null) {
  const ev = await loadEvent(eventId);
  if (!ev.format || ev.format === "RACE") throw new ApiError(400, "Choose a match format first. Ranked-results events don't have fixtures.");
  if (await prisma.match.count({ where: { eventId, status: { in: ["LIVE", "COMPLETED"] }, bye: false } })) throw new ApiError(409, "Matches have already been played. Fixtures can't be regenerated.");
  const entrants = await entrantsFor(eventId);
  const byDiv = new Map<string, Entrant[]>();
  for (const e of entrants) byDiv.set(divKey(e.division), [...(byDiv.get(divKey(e.division)) ?? []), e]);
  const planned: PlannedMatch[] = [];
  const groupAssign: Array<{ e: Entrant; group: string }> = [];
  for (const [d, raw] of byDiv.entries()) {
    if (raw.length < 2) continue;
    const list = seedOrder(raw, ev.seeding);
    const div = d || null;
    try {
      switch (ev.format) {
        case "LEAGUE": planned.push(...roundRobin(list, div)); break;
        case "KNOCKOUT": planned.push(...knockout(list, div)); break;
        case "DOUBLE_ELIMINATION": planned.push(...doubleElimination(list, div)); break;
        case "SWISS": planned.push(...swissPairing(list, new Set(), new Set(), 1, div)); break;
        case "GROUPS_KNOCKOUT": {
          const g = groupStage(list, div, ev.groupCount ?? 2);
          planned.push(...g.matches);
          for (const [name, members] of Object.entries(g.groups)) for (const e of members) groupAssign.push({ e, group: name });
          break;
        }
      }
    } catch (err) {
      throw new ApiError(400, (err as Error).message);
    }
  }
  if (!planned.length) throw new ApiError(400, ev.sport.isTeam ? "At least two approved teams are needed." : "At least two verified athletes with active entries are needed (per weight class).");

  await prisma.match.deleteMany({ where: { eventId } });
  await createPlanned(eventId, planned, ev.venue, timetable(ev, planned));
  for (const { e, group } of groupAssign) if (e.teamId) await prisma.team.update({ where: { id: e.teamId }, data: { group } });
  await prisma.event.update({ where: { id: eventId }, data: { resultsFinal: false } });
  await prisma.placing.deleteMany({ where: { eventId } });
  const real = planned.filter((m) => !m.bye).length;
  await audit({ actor, action: "FIXTURES_GENERATED", entityType: "Event", entityId: eventId, summary: `Fixtures generated for ${ev.name}: ${real} matches (${ev.format.toLowerCase().replace("_", " ")}, ${ev.seeding.toLowerCase()} seeding, ${entrants.length} entrants)`, ip });
  return real;
}

/** Groups → knockout: once every group match counts (confirmed), builds the knockout from the group tables. */
export async function generateKnockoutStage(eventId: string, actor: Actor, ip: string | null) {
  const ev = await loadEvent(eventId);
  if (ev.format !== "GROUPS_KNOCKOUT") throw new ApiError(400, "This event isn't groups-then-knockout.");
  const matches = await matchesFor(eventId);
  const groupMatches = matches.filter((m) => m.group);
  if (!groupMatches.length) throw new ApiError(409, "Generate the group stage first.");
  if (matches.some((m) => !m.group)) throw new ApiError(409, "The knockout stage already exists.");
  const open = groupMatches.filter((m) => !m.bye && !countsInStandings(m));
  if (open.length) throw new ApiError(409, `${open.length} group match(es) aren't finished and confirmed yet.`);
  const perGroup = ev.qualifiersPerGroup ?? 2;
  const planned: PlannedMatch[] = [];
  const divisions = [...new Set(groupMatches.map((m) => m.division ?? null))];
  const maxRound = Math.max(...groupMatches.map((m) => m.round));
  for (const d of divisions) {
    const qualifiers: Record<string, Entrant[]> = {};
    for (const g of [...new Set(groupMatches.filter((m) => (m.division ?? null) === d).map((m) => m.group as string))].sort()) {
      const table = standings(groupMatches.filter((m) => m.group === g && (m.division ?? null) === d), ev.pointsWin, ev.pointsDraw, ev.tieBreakers?.split(","));
      qualifiers[g] = table.slice(0, perGroup).map((r) => ({ teamId: r.teamId, studentId: r.studentId, name: r.name, institution: r.institution, division: d }));
    }
    planned.push(...knockoutFromGroups(qualifiers, perGroup, d, maxRound));
  }
  const last = matches.reduce((t, m) => (m.scheduledAt && m.scheduledAt > t ? m.scheduledAt : t), new Date(0));
  await createPlanned(eventId, planned, ev.venue, timetable(ev, planned, last.getTime() ? new Date(last.getTime() + 24 * 3600_000) : null));
  await audit({ actor, action: "FIXTURES_GENERATED", entityType: "Event", entityId: eventId, summary: `Knockout stage generated for ${ev.name}: top ${perGroup} of each group, ${planned.filter((m) => !m.bye).length} matches`, ip });
}

/** Swiss: pairs the next round from the current standings (only once the current round is confirmed). */
export async function generateNextSwissRound(eventId: string, actor: Actor, ip: string | null) {
  const ev = await loadEvent(eventId);
  if (ev.format !== "SWISS") throw new ApiError(400, "This event isn't a Swiss event.");
  const matches = await matchesFor(eventId);
  if (!matches.length) throw new ApiError(409, "Generate round 1 first.");
  const current = Math.max(...matches.map((m) => m.round));
  if (ev.swissRounds && current >= ev.swissRounds) throw new ApiError(409, `All ${ev.swissRounds} rounds have been played.`);
  if (matches.some((m) => m.round === current && !m.bye && !countsInStandings(m))) throw new ApiError(409, `Round ${current} isn't finished and confirmed yet.`);
  const entrants = await entrantsFor(eventId);
  const planned: PlannedMatch[] = [];
  for (const d of [...new Set(entrants.map((e) => e.division ?? null))]) {
    const ms = matches.filter((m) => (m.division ?? null) === d);
    const table = standings(ms, ev.pointsWin, ev.pointsDraw, ev.tieBreakers?.split(","));
    const byKey = new Map(entrants.filter((e) => (e.division ?? null) === d).map((e) => [entrantKey(e), e]));
    const ranked = [...table.map((r) => byKey.get(r.teamId ? `t:${r.teamId}` : `s:${r.studentId}`)).filter((e): e is Entrant => !!e), ...[...byKey.values()].filter((e) => !table.some((r) => (r.teamId ?? r.studentId) === (e.teamId ?? e.studentId)))];
    const prev = new Set<string>(), hadBye = new Set<string>();
    for (const m of ms) {
      const h = sideOf(m, "HOME"), a = sideOf(m, "AWAY");
      if (m.bye) { const who = h ?? a; if (who) hadBye.add(who.key); continue; }
      if (h && a) prev.add([h.key, a.key].sort().join("|"));
    }
    planned.push(...swissPairing(ranked, prev, hadBye, current + 1, d));
  }
  const last = matches.reduce((t, m) => (m.scheduledAt && m.scheduledAt > t ? m.scheduledAt : t), new Date(0));
  await createPlanned(eventId, planned, ev.venue, timetable(ev, planned, last.getTime() ? new Date(last.getTime() + 3600_000) : null));
  await audit({ actor, action: "FIXTURES_GENERATED", entityType: "Event", entityId: eventId, summary: `Swiss round ${current + 1} paired for ${ev.name}`, ip });
}

/** Knockout: put the winner of a finished match into the next one. */
/** Moves a decided match's winner to its next match, and (double elimination) its loser to the losers' bracket. */
export async function advance(matchId: string) {
  const m = await prisma.match.findUnique({ where: { id: matchId } });
  if (!m || (m.winner !== "HOME" && m.winner !== "AWAY")) return;
  const pick = (side: "HOME" | "AWAY") => ({ teamId: side === "HOME" ? m.homeTeamId : m.awayTeamId, studentId: side === "HOME" ? m.homeStudentId : m.awayStudentId });
  const place = (next: string, nextSide: string, who: { teamId: string | null; studentId: string | null }) =>
    prisma.match.update({ where: { id: next }, data: nextSide === "HOME" ? { homeTeamId: who.teamId, homeStudentId: who.studentId } : { awayTeamId: who.teamId, awayStudentId: who.studentId } });
  if (m.nextMatchId && m.nextSide) await place(m.nextMatchId, m.nextSide, pick(m.winner));
  if (m.loserNextMatchId && m.loserNextSide) await place(m.loserNextMatchId, m.loserNextSide, pick(m.winner === "HOME" ? "AWAY" : "HOME"));
}

export type ResultInput = { homeScore: number; awayScore: number; homeTiebreak?: number | null; awayTiebreak?: number | null; walkover?: "HOME" | "AWAY" | null };

/** Final score of a match. Knockout ties need a tiebreak (penalties / super over) when the format allows one. */
export type ResultGuard = {
  /** Admin edits: the match version (updatedAt) the editor was looking at. Refused if someone changed it since. */
  expectVersion?: string;
  /** Live scorer finishing a match: refused if it's already finished (e.g. by a second phone). */
  onlyIfOpen?: boolean;
};

export async function recordResult(matchId: string, input: ResultInput, actor: Actor & { type: "STAFF" }, ip: string | null, guard: ResultGuard = {}) {
  const m = await prisma.match.findUnique({ where: { id: matchId }, include: { event: true } });
  if (!m) throw new ApiError(404, "Match not found");
  if (guard.onlyIfOpen && (m.status === "COMPLETED" || m.status === "WALKOVER")) {
    throw new ApiError(409, `This match was already finished${m.scoredByName ? ` by ${m.scoredByName}` : ""}. Refresh to see the result.`);
  }
  if (guard.expectVersion && m.updatedAt.toISOString() !== guard.expectVersion) {
    throw new ApiError(409, `This match was changed${m.scoredByName ? ` by ${m.scoredByName}` : " by someone else"} while you were editing. Refresh and check it before saving.`);
  }
  if (m.bye) throw new ApiError(409, "This is a bye.");
  if (m.status === "CANCELLED") throw new ApiError(409, "This match is cancelled. Reinstate it before entering a result.");
  if (m.status === "POSTPONED") throw new ApiError(409, "This match is postponed. Reschedule it before entering a result.");
  if (!(m.homeTeamId || m.homeStudentId) || !(m.awayTeamId || m.awayStudentId)) throw new ApiError(409, "Both sides aren't known yet — finish the earlier round first.");
  if (m.event.resultsFinal) throw new ApiError(409, "Results for this event are final. Reopen them before changing a score.");
  if (m.nextMatchId) {
    const next = await prisma.match.findUnique({ where: { id: m.nextMatchId } });
    if (next && next.status !== "SCHEDULED") throw new ApiError(409, "The next round has already started, so this result can't change.");
  }
  let winner: "HOME" | "AWAY" | "DRAW";
  if (input.walkover) winner = input.walkover;
  else if (input.homeScore !== input.awayScore) winner = input.homeScore > input.awayScore ? "HOME" : "AWAY";
  else if (isKnockoutLike(m.event.format)) {
    if (input.homeTiebreak == null || input.awayTiebreak == null || input.homeTiebreak === input.awayTiebreak) {
      throw new ApiError(400, m.event.shootout ? "It's a draw — enter the shoot-out score to decide the winner." : "Knockout matches need a winner. Turn on shoot-outs in the format, or correct the score.", { homeTiebreak: "Needed to break the tie" });
    }
    winner = input.homeTiebreak > input.awayTiebreak ? "HOME" : "AWAY";
  } else winner = "DRAW";

  await prisma.match.update({
    where: { id: matchId },
    data: {
      homeScore: input.walkover ? null : input.homeScore, awayScore: input.walkover ? null : input.awayScore,
      homeTiebreak: winner !== "DRAW" && input.homeScore === input.awayScore ? input.homeTiebreak ?? null : null,
      awayTiebreak: winner !== "DRAW" && input.homeScore === input.awayScore ? input.awayTiebreak ?? null : null,
      status: input.walkover ? "WALKOVER" : "COMPLETED", winner, scoredByName: actor.name,
      // An organiser entering a result is authoritative: confirmed at once, or CORRECTED if it replaces an earlier result.
      resultStatus: m.homeScore != null || m.status === "COMPLETED" || m.status === "WALKOVER" ? "CORRECTED" : "CONFIRMED",
      confirmedById: actor.id, confirmedAt: new Date(), endedAt: m.endedAt ?? new Date(),
    },
  });
  await advance(matchId);
  await audit({ actor, action: "MATCH_SCORED", entityType: "Match", entityId: matchId, summary: `${m.event.name} ${m.roundLabel}: ${input.walkover ? `walkover to ${input.walkover.toLowerCase()}` : `${input.homeScore}–${input.awayScore}`}${input.homeTiebreak != null && input.homeScore === input.awayScore ? ` (${input.homeTiebreak}–${input.awayTiebreak} tiebreak)` : ""}`, ip });
}

export type StandingRow = { key: string; name: string; institution: string; teamId: string | null; studentId: string | null; p: number; w: number; d: number; l: number; f: number; a: number; pts: number };

type MatchWithSides = Awaited<ReturnType<typeof matchesFor>>[number];
export async function matchesFor(eventId: string) {
  return prisma.match.findMany({
    where: { eventId },
    orderBy: [{ division: "asc" }, { round: "asc" }, { slot: "asc" }],
    include: {
      court: { include: { venue: true } },
      homeTeam: { include: { school: true } }, awayTeam: { include: { school: true } },
      homeStudent: { select: { id: true, fullName: true, universityName: true, school: { select: { name: true } } } },
      awayStudent: { select: { id: true, fullName: true, universityName: true, school: { select: { name: true } } } },
    },
  });
}

/** Only the side fields are read, so callers needn't load anything else (e.g. the court). */
export function sideOf(m: Pick<MatchWithSides, "homeTeam" | "awayTeam" | "homeStudent" | "awayStudent">, side: "HOME" | "AWAY") {
  const team = side === "HOME" ? m.homeTeam : m.awayTeam;
  const st = side === "HOME" ? m.homeStudent : m.awayStudent;
  if (team) return { key: `t:${team.id}`, name: team.name, short: team.shortName, institution: teamInstitution(team), teamId: team.id, studentId: null };
  if (st) return { key: `s:${st.id}`, name: st.fullName ?? "—", short: (st.fullName ?? "—").split(" ")[0], institution: institutionOf(st), teamId: null, studentId: st.id };
  return null;
}

/** League table for one division. Sorted by points, goal/point difference, scored, then name. */
export const TIE_BREAKERS = ["POINTS", "HEAD_TO_HEAD", "DIFF", "SCORED", "WINS"] as const;
export type TieBreaker = (typeof TIE_BREAKERS)[number];
const DEFAULT_TIE_BREAKERS: TieBreaker[] = ["POINTS", "DIFF", "SCORED", "HEAD_TO_HEAD", "WINS"];

/**
 * League table from confirmed results only (disputed or unconfirmed results don't count), sorted by the event's
 * tie-breakers. HEAD_TO_HEAD compares points earned in matches between the tied entrants only.
 */
export function standings(matches: MatchWithSides[], pointsWin: number, pointsDraw: number, tieBreakers?: readonly string[] | null): StandingRow[] {
  const rows = new Map<string, StandingRow>();
  const row = (s: NonNullable<ReturnType<typeof sideOf>>) => {
    if (!rows.has(s.key)) rows.set(s.key, { key: s.key, name: s.name, institution: s.institution, teamId: s.teamId, studentId: s.studentId, p: 0, w: 0, d: 0, l: 0, f: 0, a: 0, pts: 0 });
    return rows.get(s.key) as StandingRow;
  };
  for (const m of matches) {
    const h = sideOf(m, "HOME"), a = sideOf(m, "AWAY");
    if (!h || !a) continue;
    const H = row(h), A = row(a);
    if (!countsInStandings(m)) continue;
    H.p++; A.p++;
    H.f += m.homeScore ?? 0; H.a += m.awayScore ?? 0; A.f += m.awayScore ?? 0; A.a += m.homeScore ?? 0;
    if (m.winner === "HOME") { H.w++; A.l++; H.pts += pointsWin; }
    else if (m.winner === "AWAY") { A.w++; H.l++; A.pts += pointsWin; }
    else { H.d++; A.d++; H.pts += pointsDraw; A.pts += pointsDraw; }
  }
  const order = (tieBreakers?.length ? tieBreakers.filter((t): t is TieBreaker => (TIE_BREAKERS as readonly string[]).includes(t)) : DEFAULT_TIE_BREAKERS);
  if (!order.includes("POINTS")) order.unshift("POINTS");
  const h2h = (x: StandingRow, y: StandingRow) => {
    let px = 0, py = 0;
    for (const m of matches) {
      if (!countsInStandings(m)) continue;
      const h = sideOf(m, "HOME"), a = sideOf(m, "AWAY");
      if (!h || !a) continue;
      const pair = new Set([h.key, a.key]);
      if (!pair.has(x.key) || !pair.has(y.key)) continue;
      const xHome = h.key === x.key;
      if (m.winner === "DRAW") { px += pointsDraw; py += pointsDraw; }
      else if ((m.winner === "HOME") === xHome) px += pointsWin;
      else py += pointsWin;
    }
    return py - px;
  };
  const cmp = (x: StandingRow, y: StandingRow) => {
    for (const t of order) {
      const d = t === "POINTS" ? y.pts - x.pts : t === "DIFF" ? y.f - y.a - (x.f - x.a) : t === "SCORED" ? y.f - x.f : t === "WINS" ? y.w - x.w : h2h(x, y);
      if (d) return d;
    }
    return x.name.localeCompare(y.name);
  };
  return [...rows.values()].sort(cmp);
}

export type PlacingInput = { division: string | null; position: number; teamId: string | null; studentId: string | null; mark?: string | null };

/** Podium the results imply: league table order, or the knockout final + losing semi-finalists (joint bronze). */
export async function suggestPlacings(eventId: string): Promise<{ placings: PlacingInput[]; unfinished: number }> {
  const ev = await loadEvent(eventId);
  const matches = await matchesFor(eventId);
  const unfinished = matches.filter((m) => !m.bye && m.status !== "COMPLETED" && m.status !== "WALKOVER").length;
  const divisions = [...new Set(matches.map((m) => m.division ?? null))];
  const out: PlacingInput[] = [];
  for (const d of divisions) {
    const ms = matches.filter((m) => (m.division ?? null) === d);
    if (ev.format === "LEAGUE" || ev.format === "SWISS") {
      standings(ms, ev.pointsWin, ev.pointsDraw, ev.tieBreakers?.split(",")).slice(0, 3).forEach((r, i) => out.push({ division: d, position: i + 1, teamId: r.teamId, studentId: r.studentId }));
    } else if (ev.format === "DOUBLE_ELIMINATION") {
      const gf = ms.find((m) => m.bracket === "FINAL");
      const lbFinal = ms.filter((m) => m.bracket === "LOSERS").sort((x, y) => y.round - x.round)[0];
      if (gf && (gf.winner === "HOME" || gf.winner === "AWAY")) {
        const w = sideOf(gf, gf.winner), l = sideOf(gf, gf.winner === "HOME" ? "AWAY" : "HOME");
        if (w) out.push({ division: d, position: 1, teamId: w.teamId, studentId: w.studentId });
        if (l) out.push({ division: d, position: 2, teamId: l.teamId, studentId: l.studentId });
      }
      if (lbFinal && (lbFinal.winner === "HOME" || lbFinal.winner === "AWAY")) {
        const third = sideOf(lbFinal, lbFinal.winner === "HOME" ? "AWAY" : "HOME");
        if (third) out.push({ division: d, position: 3, teamId: third.teamId, studentId: third.studentId });
      }
    } else if (isKnockoutLike(ev.format)) {
      const koMs = ms.filter((m) => !m.group);
      const top = Math.max(...koMs.map((m) => m.round));
      const final = koMs.find((m) => m.round === top);
      if (final?.winner === "HOME" || final?.winner === "AWAY") {
        const w = sideOf(final, final.winner), l = sideOf(final, final.winner === "HOME" ? "AWAY" : "HOME");
        if (w) out.push({ division: d, position: 1, teamId: w.teamId, studentId: w.studentId });
        if (l) out.push({ division: d, position: 2, teamId: l.teamId, studentId: l.studentId });
      }
      for (const semi of koMs.filter((m) => m.round === top - 1 && !m.bye && (m.winner === "HOME" || m.winner === "AWAY"))) {
        const loser = sideOf(semi, semi.winner === "HOME" ? "AWAY" : "HOME");
        if (loser) out.push({ division: d, position: 3, teamId: loser.teamId, studentId: loser.studentId });
      }
    }
  }
  return { placings: out, unfinished };
}

/** Confirms the final positions. Medals and medal certificates come from these. */
export async function finaliseResults(eventId: string, placings: PlacingInput[], actor: Actor, ip: string | null) {
  const ev = await loadEvent(eventId);
  if (!placings.length) throw new ApiError(400, "Enter at least the winner.");
  const allowed = new Set((await entrantsFor(eventId)).map((e) => e.teamId ?? e.studentId));
  for (const p of placings) {
    if (!allowed.has(p.teamId ?? p.studentId)) throw new ApiError(400, "Only teams and approved athletes in this event can be placed.");
    if (p.position < 1 || p.position > 50) throw new ApiError(400, "Positions run from 1 to 50.");
  }
  await prisma.$transaction([
    prisma.placing.deleteMany({ where: { eventId } }),
    prisma.placing.createMany({ data: placings.map((p) => ({ eventId, division: p.division, position: p.position, teamId: p.teamId, studentId: p.studentId, mark: p.mark?.trim() || null })) }),
    prisma.event.update({ where: { id: eventId }, data: { resultsFinal: true } }),
  ]);
  await audit({ actor, action: "RESULTS_FINALISED", entityType: "Event", entityId: eventId, summary: `Results finalised for ${ev.sport.name} · ${ev.name} (${placings.length} placings)`, ip });
}

export async function reopenResults(eventId: string, actor: Actor, ip: string | null) {
  const ev = await loadEvent(eventId);
  if (await prisma.certificate.count({ where: { eventId, kind: { not: "PARTICIPATION" }, revokedAt: null } })) {
    throw new ApiError(409, "Medal certificates have been issued for this event. Revoke them before reopening results.");
  }
  await prisma.event.update({ where: { id: eventId }, data: { resultsFinal: false } });
  await audit({ actor, action: "RESULTS_FINALISED", entityType: "Event", entityId: eventId, summary: `Results reopened for ${ev.name}`, ip });
}

export type TallyRow = { institution: string; gold: number; silver: number; bronze: number; total: number };

/** Medals by institution across every finalised event. Team medals count once per team, not per player. */
export async function medalTally(): Promise<TallyRow[]> {
  const placings = await prisma.placing.findMany({
    where: { position: { lte: 3 }, event: { resultsFinal: true } },
    include: { team: { include: { school: true } }, student: { select: { universityName: true, school: { select: { name: true } } } } },
  });
  const rows = new Map<string, TallyRow>();
  for (const p of placings) {
    const inst = p.team ? teamInstitution(p.team) : p.student ? institutionOf(p.student) : "—";
    const r = rows.get(inst) ?? { institution: inst, gold: 0, silver: 0, bronze: 0, total: 0 };
    if (p.position === 1) r.gold++;
    else if (p.position === 2) r.silver++;
    else r.bronze++;
    r.total++;
    rows.set(inst, r);
  }
  return [...rows.values()].sort((a, b) => b.gold - a.gold || b.silver - a.silver || b.bronze - a.bronze || a.institution.localeCompare(b.institution));
}

export function isFormat(v: string | null | undefined): v is Format {
  return !!v && (FORMATS as readonly string[]).includes(v);
}

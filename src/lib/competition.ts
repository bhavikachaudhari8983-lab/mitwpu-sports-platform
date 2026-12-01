// Running an event after registration: entrants → fixtures → results → standings → podium → medal tally.
// Only APPROVED athletes ever appear here, so every fixture is between verified, eligible people.
import { countsInStandings } from "./result-status";
import { prisma } from "./prisma";
import { audit, type Actor } from "./audit";
import { ApiError } from "./api";
import { FORMATS, UNIVERSITY_NAME, type Format } from "./constants";

import { knockout, knockoutFromGroups, swissPairing, entrantKey, type Entrant, type PlannedMatch } from "./fixtures";
export type { Entrant } from "./fixtures";
export { roundRobin, knockout } from "./fixtures";

const NO_DIVISION = "";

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
const EXCLUDED_ENTRY = ["REJECTED", "WITHDRAWN", "DISQUALIFIED", "WAITLISTED", "INCOMPLETE", "CANCELLED", "DRAFT", "STARTED"];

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

export type PlanMeta = { drawId?: string | null; createdById?: string | null };

/**
 * Creates planned matches (later rounds first so links resolve), applies byes, numbers matches. New fixtures start
 * unscheduled and unpublished: times and courts come from scheduling (manual or automatic, with clash checks), and
 * nobody outside the organisers sees them until the draw is published.
 */
export async function createPlanned(eventId: string, planned: PlannedMatch[], venue: string | null, meta: PlanMeta = {}) {
  const ids = new Map<string, string>();
  const created: string[] = [];
  for (const m of [...planned].sort((a, b) => b.round - a.round)) {
    const row = await prisma.match.create({
      data: {
        eventId, division: m.division, round: m.round, roundLabel: m.roundLabel, slot: m.slot, bye: !!m.bye, group: m.group ?? null, bracket: m.bracket ?? null,
        ...sideData(m.home, "home"), ...sideData(m.away, "away"),
        scheduledAt: null, venue, stage: m.stage ?? null, drawId: meta.drawId ?? null, createdById: meta.createdById ?? null,
        nextMatchId: m.nextKey ? ids.get(m.nextKey) ?? null : null, nextSide: m.nextSide ?? null,
        loserNextMatchId: m.loserNextKey ? ids.get(m.loserNextKey) ?? null : null, loserNextSide: m.loserNextSide ?? null,
        resultStatus: "NONE",
      },
    });
    ids.set(m.key, row.id);
    created.push(row.id);
  }
  // Byes: the present side goes straight through. Recorded as a bye (never as a played result).
  for (const m of await prisma.match.findMany({ where: { id: { in: created }, bye: true, status: "SCHEDULED" } })) {
    const winner = m.homeTeamId || m.homeStudentId ? "HOME" : "AWAY";
    await prisma.match.update({ where: { id: m.id }, data: { status: "WALKOVER", opStatus: "RESULT_APPROVED", winner, resultStatus: "CONFIRMED", statusReason: "Bye" } });
    await advance(m.id);
  }
  // Printed match numbers in playing order (continuing after any earlier stage).
  const prior = await prisma.match.aggregate({ where: { eventId, id: { notIn: created } }, _max: { matchNumber: true } });
  const all = await prisma.match.findMany({ where: { id: { in: created } }, orderBy: [{ round: "asc" }, { group: "asc" }, { division: "asc" }, { bracket: "asc" }, { slot: "asc" }], select: { id: true } });
  const base = prior._max.matchNumber ?? 0;
  for (let i = 0; i < all.length; i++) await prisma.match.update({ where: { id: all[i].id }, data: { matchNumber: base + i + 1 } });
  return created;
}

/**
 * Creates a draft draw (readiness-checked entrants, recorded random seed) and its fixtures. Kept for existing callers;
 * the full workflow (approve, lock, publish, redraw with history) is in src/lib/draws.ts.
 */
export async function generateFixtures(eventId: string, actor: Actor, ip: string | null) {
  const { createDraw } = await import("./draws");
  const d = await createDraw(eventId, {}, actor, ip, { canApprove: actor.type === "STAFF" && ["SUPER_ADMIN", "ADMIN"].includes(actor.role) });
  return d.matches;
}

/** The event's current (not superseded) draw, if any. New stages attach to it and wait for publication. */
async function currentDrawId(eventId: string) {
  const d = await prisma.draw.findFirst({ where: { eventId, status: { not: "SUPERSEDED" } }, orderBy: { version: "desc" }, select: { id: true } });
  return d?.id ?? null;
}

/** A tie the configured tie-breakers can't separate at a qualification boundary. The organiser must decide it. */
export type UnresolvedTie = { id: string; division: string | null; group: string | null; position: number; entrants: Array<{ key: string; name: string }>; text: string };

function headToHeadPts(ms: MatchWithSides[], a: string, b: string, pw: number, pd: number) {
  let pa = 0, pb = 0;
  for (const m of ms) {
    if (!countsInStandings(m)) continue;
    const h = sideOf(m, "HOME"), w = sideOf(m, "AWAY");
    if (!h || !w || !new Set([h.key, w.key]).has(a) || !new Set([h.key, w.key]).has(b)) continue;
    const aHome = h.key === a;
    if (m.winner === "DRAW") { pa += pd; pb += pd; } else if ((m.winner === "HOME") === aHome) pa += pw; else pb += pw;
  }
  return [pa, pb];
}
const sameRecord = (x: StandingRow, y: StandingRow) => x.pts === y.pts && x.f - x.a === y.f - y.a && x.f === y.f && x.w === y.w;

/**
 * The qualifiers of a group stage: the top N of each group, plus (optionally) the best K third-placed entrants across
 * groups. Ties at a boundary that no tie-breaker separates are returned as unresolved unless the organiser has given
 * an order for them (`tieOrder[tie.id]` = entrant keys, best first).
 */
export function groupQualifiers(groupMatches: MatchWithSides[], ev: { pointsWin: number; pointsDraw: number; tieBreakers: string | null; qualifiersPerGroup: number | null }, bestThirds: number, tieOrder: Record<string, string[]> = {}) {
  const perGroup = ev.qualifiersPerGroup ?? 2;
  const ties: UnresolvedTie[] = [];
  const out = new Map<string | null, { groups: Record<string, StandingRow[]>; thirds: StandingRow[] }>();
  const reorder = (rows: StandingRow[], from: number, id: string) => {
    const order = tieOrder[id];
    if (!order) return false;
    const block = rows.slice(from).filter((r) => order.includes(r.key));
    if (block.length < 2) return false;
    block.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
    const rest = rows.slice(from).filter((r) => !order.includes(r.key));
    rows.splice(from, rows.length - from, ...block, ...rest);
    return true;
  };
  for (const d of [...new Set(groupMatches.map((m) => m.division ?? null))]) {
    const groups: Record<string, StandingRow[]> = {};
    for (const g of [...new Set(groupMatches.filter((m) => (m.division ?? null) === d).map((m) => m.group as string))].sort()) {
      const ms = groupMatches.filter((m) => m.group === g && (m.division ?? null) === d);
      const table = standings(ms, ev.pointsWin, ev.pointsDraw, ev.tieBreakers?.split(","));
      const boundaries = [perGroup, ...(bestThirds > 0 ? [perGroup + 1] : [])];
      for (const b of boundaries) {
        const x = table[b - 1], y = table[b];
        if (!x || !y || !sameRecord(x, y)) continue;
        const [hx, hy] = headToHeadPts(ms, x.key, y.key, ev.pointsWin, ev.pointsDraw);
        if (hx !== hy) continue;
        const start = table.findIndex((r) => sameRecord(r, x));
        const tied = table.filter((r) => sameRecord(r, x));
        const id = `${d ?? ""}|${g}|${b}`;
        if (!reorder(table, start, id)) ties.push({ id, division: d, group: g, position: b, entrants: tied.map((r) => ({ key: r.key, name: r.name })), text: `Group ${g}${d ? ` (${d})` : ""}: ${tied.map((r) => r.name).join(", ")} are level on every tie-breaker for place ${b}.` });
      }
      groups[g] = table;
    }
    let thirds: StandingRow[] = [];
    if (bestThirds > 0) {
      thirds = Object.values(groups).map((t) => t[perGroup]).filter((r): r is StandingRow => !!r)
        .sort((a, b) => b.pts - a.pts || (b.f - b.a) - (a.f - a.a) || b.f - a.f || b.w - a.w || a.name.localeCompare(b.name));
      const x = thirds[bestThirds - 1], y = thirds[bestThirds];
      const id = `${d ?? ""}|thirds`;
      if (x && y && sameRecord(x, y) && !reorder(thirds, thirds.findIndex((r) => sameRecord(r, x)), id)) {
        const tied = thirds.filter((r) => sameRecord(r, x));
        ties.push({ id, division: d, group: null, position: bestThirds, entrants: tied.map((r) => ({ key: r.key, name: r.name })), text: `Best ${ordinal(perGroup + 1)}-placed${d ? ` (${d})` : ""}: ${tied.map((r) => r.name).join(", ")} are level for the last qualifying place.` });
      }
      thirds = thirds.slice(0, bestThirds);
    }
    out.set(d, { groups, thirds });
  }
  return { perGroup, byDivision: out, ties };
}
const ordinal = (n: number) => `${n}${n === 1 ? "st" : n === 2 ? "nd" : n === 3 ? "rd" : "th"}`;

/**
 * Groups → knockout: once every group match counts (confirmed), builds the knockout from the group tables (top N of
 * each group, plus the best third-placed entrants when configured). Unresolved ties stop it until the organiser orders
 * them (with a reason, kept in the audit record). The new fixtures join the current draw unpublished.
 */
export async function generateKnockoutStage(eventId: string, actor: Actor, ip: string | null, opts: { tieOrder?: Record<string, string[]>; reason?: string | null } = {}) {
  const ev = await loadEvent(eventId);
  if (ev.format !== "GROUPS_KNOCKOUT") throw new ApiError(400, "This event isn't groups-then-knockout.");
  const { formatOptionsOf } = await import("./draws");
  const fo = formatOptionsOf(ev.formatOptions);
  const matches = await matchesFor(eventId);
  const groupMatches = matches.filter((m) => m.group);
  if (!groupMatches.length) throw new ApiError(409, "Generate the group stage first.");
  if (matches.some((m) => !m.group)) throw new ApiError(409, "The knockout stage already exists.");
  const open = groupMatches.filter((m) => !m.bye && !countsInStandings(m) && m.status !== "CANCELLED");
  if (open.length) throw new ApiError(409, `${open.length} group match(es) aren't finished and confirmed yet.`);
  const q = groupQualifiers(groupMatches, ev, fo.bestThirdPlaces ?? 0, opts.tieOrder ?? {});
  if (q.ties.length) throw new ApiError(409, `Unresolved tie${q.ties.length > 1 ? "s" : ""}: ${q.ties.map((t) => t.text).join(" ")} Decide the order on the fixtures page.`, { ties: JSON.stringify(q.ties) });
  if (opts.tieOrder && Object.keys(opts.tieOrder).length && !(opts.reason && opts.reason.trim().length >= 5)) throw new ApiError(400, "Give a reason for deciding the tie (at least 5 characters).", { reason: "Required" });
  const planned: PlannedMatch[] = [];
  const maxRound = Math.max(...groupMatches.map((m) => m.round));
  const toEntrant = (r: StandingRow, d: string | null): Entrant => ({ teamId: r.teamId, studentId: r.studentId, name: r.name, institution: r.institution, division: d });
  const { applyRoundNames, withThirdPlace } = await import("./fixtures");
  for (const [d, { groups, thirds }] of q.byDivision) {
    let ko: PlannedMatch[];
    if (thirds.length) {
      // Winners first, then runners-up, …, then the best thirds: bracket order keeps the strongest apart longest.
      const seeded: Entrant[] = [];
      for (let p = 0; p < q.perGroup; p++) for (const g of Object.keys(groups).sort()) if (groups[g][p]) seeded.push(toEntrant(groups[g][p], d));
      seeded.push(...thirds.map((r) => toEntrant(r, d)));
      ko = knockout(seeded.map((e, i) => ({ ...e, seed: i + 1 })), d, { keyPrefix: "kos:", roundOffset: maxRound });
    } else {
      const qualifiers: Record<string, Entrant[]> = {};
      for (const g of Object.keys(groups)) qualifiers[g] = groups[g].slice(0, q.perGroup).map((r) => toEntrant(r, d));
      ko = knockoutFromGroups(qualifiers, q.perGroup, d, maxRound);
    }
    ko.forEach((m) => { m.stage = "KNOCKOUT"; });
    if (fo.thirdPlaceMatch) ko = withThirdPlace(ko, d);
    planned.push(...applyRoundNames(ko, fo.roundNames));
  }
  await createPlanned(eventId, planned, ev.venue, { drawId: await currentDrawId(eventId), createdById: actor.type === "STAFF" ? actor.id : null });
  const decided = opts.tieOrder && Object.keys(opts.tieOrder).length ? ` Ties decided by the organiser: ${Object.entries(opts.tieOrder).map(([k, v]) => `${k} → ${v.join(" > ")}`).join("; ")}. Reason: ${opts.reason}` : "";
  await audit({ actor, action: "FIXTURES_GENERATED", entityType: "Event", entityId: eventId, summary: `Knockout stage generated for ${ev.name}: top ${q.perGroup} of each group${fo.bestThirdPlaces ? ` + best ${fo.bestThirdPlaces} third-placed` : ""}, ${planned.filter((m) => !m.bye).length} matches (unpublished).${decided}`, ip });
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
  planned.forEach((m) => { m.stage = "SWISS"; });
  await createPlanned(eventId, planned, ev.venue, { drawId: await currentDrawId(eventId), createdById: actor.type === "STAFF" ? actor.id : null });
  await audit({ actor, action: "FIXTURES_GENERATED", entityType: "Event", entityId: eventId, summary: `Swiss round ${current + 1} paired for ${ev.name} (unpublished until the organiser publishes it)`, ip });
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
  else if (isKnockoutLike(m.event.format) && !m.group) { // group-stage matches may be drawn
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
  // Part 9: an organiser's entry from the paper scoresheet is itself the approval (fixtures.manage); it is recorded as
  // an approved result version, so the result history shows who entered it.
  const version = ((await prisma.matchResult.aggregate({ where: { matchId }, _max: { version: true } }))._max.version ?? 0) + 1;
  await prisma.matchResult.updateMany({ where: { matchId, status: { not: "SUPERSEDED" } }, data: { status: "SUPERSEDED" } });
  await prisma.matchResult.create({ data: { matchId, version, resultType: input.walkover ? "WALKOVER" : winner === "DRAW" ? "DRAW" : input.homeScore === input.awayScore ? "TIEBREAK" : "NORMAL", homeScore: input.walkover ? null : input.homeScore, awayScore: input.walkover ? null : input.awayScore, homeTiebreak: input.homeTiebreak ?? null, awayTiebreak: input.awayTiebreak ?? null, winner, summary: input.walkover ? `walkover to ${input.walkover.toLowerCase()}` : `${input.homeScore}–${input.awayScore}`, notes: "Entered by the organiser from the scoresheet", status: "APPROVED", submittedById: actor.id, submittedByName: actor.name, reviewedById: actor.id, reviewedByName: actor.name, reviewedAt: new Date(), reviewNote: "Organiser's entry (paper scoresheet)" } });
  const { recordOpFromLegacy } = await import("./match-ops");
  await recordOpFromLegacy(matchId, "RESULT_APPROVED", actor, "Result entered by the organiser from the scoresheet");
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
/** `publicOnly`: only events anyone may see (public tournaments or events without a tournament). */
export async function medalTally(opts: { publicOnly?: boolean } = {}): Promise<TallyRow[]> {
  const { PUBLIC_EVENT_WHERE } = opts.publicOnly ? await import("./public-portal") : { PUBLIC_EVENT_WHERE: {} };
  const placings = await prisma.placing.findMany({
    where: { position: { lte: 3 }, event: { resultsFinal: true, ...PUBLIC_EVENT_WHERE } },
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

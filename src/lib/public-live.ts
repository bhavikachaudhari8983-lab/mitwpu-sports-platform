// Part 9 → Part 10: the public live-score feed. Only published fixtures of publicly visible tournaments, only when
// the tournament shows live scores, and only public fields: names, institutions, venue, status, score (never a
// disputed / under-review one), period and clock. Never team sheets, incidents, officials' notes or documents.
import { prisma } from "./prisma";
import { sideOf } from "./competition";
import { isPublishable } from "./result-status";
import { configForTournament } from "./match-config";
import { OP_LABEL, type OpStatus } from "./match-ops";
import { clockOf, type MatchState } from "./sport-rules";
import { toEngineEvent } from "./live-scoring";
import { fromLegacyStatus, PUBLIC_STATUSES } from "./tournament-lifecycle";
import { visibleToPublic } from "./tournament-workflows";

const sides = {
  homeTeam: { include: { school: true } }, awayTeam: { include: { school: true } },
  homeStudent: { select: { id: true, fullName: true, universityName: true, school: { select: { name: true } } } },
  awayStudent: { select: { id: true, fullName: true, universityName: true, school: { select: { name: true } } } },
} as const;

/** Public status words (internal steps like "awaiting team sheets" are just "Scheduled" to the public). */
export function publicStatus(op: string): string {
  if (["SCHEDULED", "CHECK_IN_OPEN", "AWAITING_TEAM_SHEETS", "AWAITING_OFFICIALS", "READY"].includes(op)) return op === "READY" ? "About to start" : "Scheduled";
  if (op === "RESULT_PENDING_REVIEW" || op === "COMPLETED") return "Finished · result to be confirmed";
  if (op === "RESULT_APPROVED") return "Final";
  if (op === "DISPUTED") return "Result under review";
  return OP_LABEL[op as OpStatus] ?? op;
}

export type PublicLiveMatch = {
  id: string; event: string; round: string; home: string; away: string; homeInst: string; awayInst: string; venue: string | null;
  scheduledAt: string | null; status: string; live: boolean; score: string | null; summary: string | null; period: string | null; clock: { elapsedMs: number; running: boolean; asOf: string } | null;
};

async function publicTournamentIds(slug?: string) {
  const ts = await prisma.tournament.findMany({ where: slug ? { slug } : {}, select: { id: true, status: true, registrationClosesAt: true, visibility: true } });
  return ts.filter((t) => PUBLIC_STATUSES.includes(fromLegacyStatus(t.status, t.registrationClosesAt)) && visibleToPublic(t.visibility, null)).map((t) => t.id);
}

/** Live and today's published matches for public display (optionally one tournament). */
export async function publicLiveMatches(opts: { slug?: string; matchId?: string } = {}): Promise<PublicLiveMatch[]> {
  const tids = await publicTournamentIds(opts.slug);
  if (!tids.length) return [];
  const cfgs = new Map<string, boolean>();
  for (const id of tids) cfgs.set(id, (await configForTournament(id)).publicLiveScores);
  const dayStart = new Date(Date.now() - 12 * 3600_000), dayEnd = new Date(Date.now() + 12 * 3600_000);
  const ms = await prisma.match.findMany({
    where: { publishedAt: { not: null }, bye: false, event: { tournamentId: { in: tids }, active: true }, ...(opts.matchId ? { id: opts.matchId } : { OR: [{ opStatus: { in: ["IN_PROGRESS", "PERIOD_BREAK", "PAUSED", "SUSPENDED"] } }, { scheduledAt: { gte: dayStart, lte: dayEnd } }] }) },
    include: { event: { include: { sport: true } }, court: { include: { venue: true } }, ...sides },
    orderBy: [{ scheduledAt: "asc" }],
    take: 100,
  });
  const out: PublicLiveMatch[] = [];
  for (const m of ms) {
    const show = cfgs.get(m.event.tournamentId ?? "") !== false && isPublishable(m.resultStatus);
    const live = ["IN_PROGRESS", "PERIOD_BREAK", "PAUSED"].includes(m.opStatus);
    let state: MatchState | null = null;
    try { state = m.liveState ? (JSON.parse(m.liveState) as MatchState) : null; } catch { state = null; }
    let clock: PublicLiveMatch["clock"] = null;
    if (show && live && ["PERIODS", "BOUT"].includes(state?.model ?? "")) {
      const rows = await prisma.scoreEvent.findMany({ where: { matchId: m.id, kind: { in: ["CLOCK_START", "CLOCK_STOP", "PERIOD_END", "NOTE"] } }, orderBy: [{ at: "asc" }, { seq: "asc" }] });
      const c = clockOf(rows.map((r) => ({ ...toEngineEvent(r), at: r.at.toISOString() })));
      clock = { ...c, asOf: new Date().toISOString() };
    }
    const h = sideOf(m, "HOME"), a = sideOf(m, "AWAY");
    out.push({
      id: m.id, event: `${m.event.sport.name} · ${m.event.name}`, round: m.roundLabel, home: h?.name ?? "To be decided", away: a?.name ?? "To be decided", homeInst: h?.institution ?? "", awayInst: a?.institution ?? "",
      venue: m.court ? `${m.court.venue.name} · ${m.court.name}` : m.venue, scheduledAt: m.scheduledAt?.toISOString() ?? null, status: publicStatus(m.opStatus), live,
      score: show && m.homeScore != null ? `${m.homeScore}–${m.awayScore}` : null, summary: show ? state?.summary ?? null : null,
      period: show && state && live ? (state.model === "SETS" ? `Set ${state.current + 1}` : state.model === "CRICKET" ? `Innings ${(state.cricket?.innings.length ?? 1)}` : state.phase === "EXTRA" ? "Extra time" : state.phase === "SHOOTOUT" ? "Shoot-out" : `Period ${state.current + 1}`) : null,
      clock,
    });
  }
  return out;
}

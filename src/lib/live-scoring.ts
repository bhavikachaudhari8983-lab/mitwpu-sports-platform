// Live scoring on the server: idempotent sync of score events from scoring devices (online or after being offline),
// one authorised scoring device per match, conflict records, and the result workflow
// LIVE → PENDING_CONFIRMATION → CONFIRMED (or DISPUTED → UNDER_REVIEW → CORRECTED → CONFIRMED).
// (Relative imports only.)
import type { Match, ScoreEvent } from "@prisma/client";
import { prisma } from "./prisma";
import { ApiError } from "./api";
import { audit, type Actor } from "./audit";
import { advance } from "./competition";
import { notifyMatch } from "./notifications";
import { replay, resultOf, rulesFor, type MatchState, type ScoreEventInput, type Side } from "./sport-rules";

export type IncomingEvent = {
  id: string; // client-generated, globally unique
  seq: number; // per-device sequence number
  kind: string;
  side?: Side | null;
  value?: number | null;
  extra?: string | null;
  wicket?: boolean | null;
  detail?: string | null;
  period?: string | null;
  reversesId?: string | null;
  at: string; // ISO time on the device
};

type Payload = { value: number | null; extra: string | null; wicket: boolean | null; detail: string | null };
const payloadOf = (e: IncomingEvent): Payload => ({ value: e.value ?? null, extra: e.extra ?? null, wicket: e.wicket ?? null, detail: e.detail ?? null });

type Row = Pick<ScoreEvent, "clientId" | "kind" | "side" | "delta" | "note" | "reversesId">;
const isLegacyTap = (r: Row) => r.kind === "POINT" && !r.note && !r.reversesId && (r.delta === 1 || r.delta === -1);

/** Stored row → engine event (one row). Legacy taps are handled by toEngineEvents. */
export function toEngineEvent(row: Row): ScoreEventInput {
  let p: Partial<Payload> = {};
  try { p = row.note ? (JSON.parse(row.note) as Payload) : {}; } catch { /* legacy free-text note */ }
  return { id: row.clientId, kind: row.kind, side: row.side === "HOME" || row.side === "AWAY" ? row.side : null, value: p.value ?? (row.kind === "POINT" ? null : row.delta), extra: p.extra ?? null, wicket: p.wicket ?? null, detail: p.detail ?? null, reversesId: row.reversesId };
}

/**
 * Stored rows (in order) → engine events. Taps recorded before sport rules existed (+1 / −1 per side) become a
 * SCORE of 1 (or POINT for set-based sports), and each −1 becomes a reversal of that side's latest +1, so old
 * matches keep exactly the score they had.
 */
export function toEngineEvents(rows: Row[], model: string): ScoreEventInput[] {
  const stack: Record<string, string[]> = { HOME: [], AWAY: [] };
  const out: ScoreEventInput[] = [];
  for (const r of rows) {
    if (!isLegacyTap(r)) { out.push(toEngineEvent(r)); continue; }
    const side = r.side === "AWAY" ? "AWAY" : "HOME";
    if (r.delta === 1) {
      stack[side].push(r.clientId);
      out.push({ id: r.clientId, kind: model === "SETS" ? "POINT" : model === "GAMES" ? "GAME_RESULT" : "SCORE", side, value: model === "SETS" ? null : 1 });
    } else {
      const target = stack[side].pop();
      out.push(target ? { id: r.clientId, kind: "NOTE", reversesId: target } : { id: r.clientId, kind: "NOTE" });
    }
  }
  return out;
}

async function loadMatch(matchId: string) {
  const m = await prisma.match.findUnique({ where: { id: matchId }, include: { event: { include: { sport: true } } } });
  if (!m) throw new ApiError(404, "Match not found");
  return m;
}
type LoadedMatch = Awaited<ReturnType<typeof loadMatch>>;

export function rulesOfMatch(m: LoadedMatch) {
  return rulesFor(m.event.sport.slug, m.event.rules, m.event.format);
}

/** Rebuilds the state from every stored event (ordered by device sequence within time). */
export async function stateOf(matchId: string): Promise<{ match: LoadedMatch; state: MatchState }> {
  const m = await loadMatch(matchId);
  const rows = await prisma.scoreEvent.findMany({ where: { matchId }, orderBy: [{ at: "asc" }, { seq: "asc" }, { createdAt: "asc" }] });
  const rules = rulesOfMatch(m);
  const state = replay(rules, toEngineEvents(rows, rules.model));
  return { match: m, state };
}

function assertScorable(m: Match) {
  if (m.status === "POSTPONED" || m.status === "CANCELLED") throw new ApiError(409, `This match is ${m.status.toLowerCase()}. It can't be scored until the organiser reschedules it.`);
  if (m.status === "COMPLETED" || m.status === "WALKOVER") throw new ApiError(409, "This match is finished. Corrections go through the organiser.");
  if (m.bye) throw new ApiError(409, "This is a bye.");
  if (!(m.homeTeamId || m.homeStudentId) || !(m.awayTeamId || m.awayStudentId)) throw new ApiError(409, "Both sides aren't known yet.");
}

export type SyncResult = {
  accepted: string[];
  duplicates: string[];
  conflicts: Array<{ id: string; reason: string }>;
  state: MatchState;
  primaryDeviceId: string | null;
  serverTime: string;
};

/**
 * Stores a batch of score events from one device. Safe to repeat: an event id already stored with the same content is
 * a duplicate (ignored); the same id with different content is a conflict (recorded, never overwritten).
 * Only the match's primary scoring device may add events; the first device to score becomes primary.
 */
export async function syncScoreEvents(matchId: string, deviceId: string, events: IncomingEvent[], actor: Actor & { type: "STAFF" }): Promise<SyncResult> {
  await (await import("./tournament-workflows")).assertMatchOperable(matchId); // paused / postponed / closed tournaments
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(deviceId)) throw new ApiError(400, "Invalid device id");
  let m = await loadMatch(matchId);
  assertScorable(m);
  // Claim the match for this device if nobody has (atomic: two phones racing can't both win).
  if (!m.primaryDeviceId) {
    await prisma.match.updateMany({ where: { id: matchId, primaryDeviceId: null }, data: { primaryDeviceId: deviceId } });
    m = await loadMatch(matchId);
  }
  await prisma.scoringDevice.upsert({ where: { id: deviceId }, create: { id: deviceId, staffId: actor.id }, update: {} });

  const accepted: string[] = [], duplicates: string[] = [];
  const conflicts: Array<{ id: string; reason: string }> = [];
  if (m.primaryDeviceId !== deviceId) {
    for (const e of events) conflicts.push({ id: e.id, reason: "Another device is the scoring device for this match. Ask the organiser to hand scoring over to this device." });
  } else {
    const known = new Map((await prisma.scoreEvent.findMany({ where: { clientId: { in: events.map((e) => e.id) } } })).map((r) => [r.clientId, r]));
    for (const e of [...events].sort((a, b) => a.seq - b.seq)) {
      const note = JSON.stringify(payloadOf(e));
      const prev = known.get(e.id);
      if (prev) {
        if (prev.matchId === matchId && prev.kind === e.kind && (prev.side ?? null) === (e.side ?? "NONE") && prev.note === note && (prev.reversesId ?? null) === (e.reversesId ?? null)) duplicates.push(e.id);
        else conflicts.push({ id: e.id, reason: "An event with this id was already recorded with different content" });
        continue;
      }
      if (e.reversesId) {
        const target = await prisma.scoreEvent.findUnique({ where: { clientId: e.reversesId } });
        if (!target || target.matchId !== matchId) { conflicts.push({ id: e.id, reason: "Undo of an event that isn't in this match" }); continue; }
      }
      const at = new Date(e.at);
      try {
        await prisma.scoreEvent.create({
          data: {
            matchId, clientId: e.id, kind: e.kind, side: e.side ?? "NONE", delta: Math.round(e.value ?? (e.kind === "POINT" ? 1 : 0)), note,
            period: e.period ?? null, deviceId, seq: e.seq, reversesId: e.reversesId ?? null, byId: actor.id, byName: actor.name,
            at: Number.isNaN(at.getTime()) ? new Date() : at,
          },
        });
        accepted.push(e.id);
      } catch (err) {
        if ((err as { code?: string }).code === "P2002") { duplicates.push(e.id); continue; } // raced with itself
        throw err;
      }
    }
  }

  const { state } = await stateOf(matchId);
  await prisma.match.update({
    where: { id: matchId },
    data: { liveState: JSON.stringify(state), homeScore: Math.round(state.home), awayScore: Math.round(state.away), status: "LIVE", resultStatus: "LIVE", scoredByName: actor.name, startedAt: m.startedAt ?? new Date() },
  });
  await prisma.scoringDevice.update({ where: { id: deviceId }, data: { lastSyncAt: new Date() } });
  await prisma.syncBatch.create({ data: { deviceId, matchId, received: events.length, accepted: accepted.length, duplicates: duplicates.length, conflicts: conflicts.length, detail: conflicts.length ? JSON.stringify(conflicts.slice(0, 50)) : null } });
  if (conflicts.length) {
    await audit({ actor, action: "MATCH_SCORED", entityType: "Match", entityId: matchId, summary: `Scoring sync: ${conflicts.length} event(s) in conflict from device ${deviceId.slice(0, 8)}`, details: { conflicts: conflicts.slice(0, 20) } });
  }
  return { accepted, duplicates, conflicts, state, primaryDeviceId: m.primaryDeviceId, serverTime: new Date().toISOString() };
}

/** After events were imported from a venue laptop: rebuild the live state and headline score on the main server. */
export async function recomputeAfterImport(matchId: string, actor: Actor & { type: "STAFF" }) {
  const { match: m, state } = await stateOf(matchId);
  const done = m.status === "COMPLETED" || m.status === "WALKOVER";
  await prisma.match.update({
    where: { id: matchId },
    data: { liveState: JSON.stringify(state), homeScore: Math.round(state.home), awayScore: Math.round(state.away), ...(done ? {} : { status: "LIVE", resultStatus: "LIVE", startedAt: m.startedAt ?? new Date() }), scoredByName: actor.name },
  });
  return state;
}

/** Organiser hands scoring to another device (or frees it). Recorded in the audit log. */
export async function setPrimaryDevice(matchId: string, deviceId: string | null, reason: string, actor: Actor, ip: string | null) {
  const m = await loadMatch(matchId);
  if (reason.trim().length < 5) throw new ApiError(400, "Give a reason for handing over scoring.", { reason: "Required" });
  await prisma.match.update({ where: { id: matchId }, data: { primaryDeviceId: deviceId } });
  await audit({ actor, action: "MATCH_SCORED", entityType: "Match", entityId: matchId, summary: `${m.event.name} ${m.roundLabel}: scoring device ${deviceId ? `handed to ${deviceId.slice(0, 8)}` : "released"}`, before: { primaryDeviceId: m.primaryDeviceId }, after: { primaryDeviceId: deviceId }, reason, ip });
}

/** The scorer submits the finished match. It becomes PENDING_CONFIRMATION; nothing advances until a referee confirms. */
export async function submitResult(matchId: string, notes: string | null, actor: Actor & { type: "STAFF" }, ip: string | null) {
  await (await import("./tournament-workflows")).assertMatchOperable(matchId); // paused / postponed / closed tournaments
  const { match: m, state } = await stateOf(matchId);
  if (m.status === "COMPLETED" || m.status === "WALKOVER") throw new ApiError(409, "This match has already been submitted.");
  assertScorable(m);
  const res = resultOf(state);
  if (!res) throw new ApiError(409, state.phase === "SHOOTOUT" ? "The match is tied: record the shoot-out / super over first." : "The match isn't decided yet under this sport's rules.");
  await prisma.match.update({
    where: { id: matchId },
    data: { ...res, status: "COMPLETED", resultStatus: "PENDING_CONFIRMATION", liveState: JSON.stringify(state), endedAt: new Date(), refereeNotes: notes?.trim() || m.refereeNotes, scoredByName: actor.name },
  });
  await audit({ actor, action: "MATCH_SCORED", entityType: "Match", entityId: matchId, summary: `${m.event.name} ${m.roundLabel}: result submitted ${state.summary} (awaiting confirmation)`, after: { ...res, summary: state.summary }, ip });
}

/** A referee (or organiser) confirms. Winners then advance and standings count the match. */
export async function confirmResult(matchId: string, actor: Actor & { type: "STAFF" }, ip: string | null) {
  await (await import("./tournament-workflows")).assertMatchOperable(matchId); // paused / postponed / closed tournaments
  const m = await loadMatch(matchId);
  if (!["PENDING_CONFIRMATION", "UNDER_REVIEW", "CORRECTED"].includes(m.resultStatus)) throw new ApiError(409, "There is no submitted result to confirm.");
  const open = await prisma.dispute.count({ where: { matchId, status: "OPEN" } });
  if (open) throw new ApiError(409, "This result is disputed. Resolve the dispute first.");
  if (m.event.resultsFinal) throw new ApiError(409, "Results for this event are final.");
  await prisma.match.update({ where: { id: matchId }, data: { resultStatus: "CONFIRMED", confirmedById: actor.id, confirmedAt: new Date() } });
  await advance(matchId);
  await notifyMatch(matchId, "RESULT", { title: `Result confirmed: ${m.event.sport.name} · ${m.event.name}`, body: `${m.roundLabel}: ${m.homeScore}–${m.awayScore}${m.homeTiebreak != null ? ` (${m.homeTiebreak}–${m.awayTiebreak})` : ""}.`, link: `/events/${m.eventId}` });
  await audit({ actor, action: "MATCH_SCORED", entityType: "Match", entityId: matchId, summary: `${m.event.name} ${m.roundLabel}: result confirmed (${m.homeScore}–${m.awayScore})`, ip });
}

/** A team or official protests. The result is hidden from public pages and standings until resolved. */
export async function raiseDispute(matchId: string, raisedBy: string, reason: string, actor: Actor & { type: "STAFF" }, ip: string | null) {
  const m = await loadMatch(matchId);
  if (reason.trim().length < 10) throw new ApiError(400, "Describe the protest (at least 10 characters).", { reason: "Required" });
  if (!["PENDING_CONFIRMATION", "CONFIRMED", "CORRECTED", "LIVE"].includes(m.resultStatus)) throw new ApiError(409, "Only a played match can be disputed.");
  if (m.nextMatchId) {
    const next = await prisma.match.findUnique({ where: { id: m.nextMatchId } });
    if (next && next.status !== "SCHEDULED") throw new ApiError(409, "The next round has started; this result can no longer be disputed.");
  }
  const d = await prisma.dispute.create({ data: { matchId, raisedBy: raisedBy.trim(), reason: reason.trim(), createdById: actor.id } });
  await prisma.match.update({ where: { id: matchId }, data: { resultStatus: "DISPUTED" } });
  await audit({ actor, action: "MATCH_SCORED", entityType: "Dispute", entityId: d.id, summary: `${m.event.name} ${m.roundLabel}: result disputed by ${raisedBy}`, reason, ip });
  return d;
}

/** UPHELD: the result goes UNDER_REVIEW for correction. REJECTED: the result stands and is confirmed. */
export async function resolveDispute(disputeId: string, decision: "UPHELD" | "REJECTED", resolution: string, actor: Actor & { type: "STAFF" }, ip: string | null) {
  const d = await prisma.dispute.findUnique({ where: { id: disputeId }, include: { match: { include: { event: true } } } });
  if (!d) throw new ApiError(404, "Dispute not found");
  if (d.status !== "OPEN") throw new ApiError(409, "This dispute is already resolved.");
  if (resolution.trim().length < 5) throw new ApiError(400, "Record the decision (at least 5 characters).", { resolution: "Required" });
  await prisma.dispute.update({ where: { id: disputeId }, data: { status: decision, resolution: resolution.trim(), resolvedById: actor.id, resolvedAt: new Date() } });
  const stillOpen = await prisma.dispute.count({ where: { matchId: d.matchId, status: "OPEN" } });
  if (!stillOpen) {
    if (decision === "UPHELD") await prisma.match.update({ where: { id: d.matchId }, data: { resultStatus: "UNDER_REVIEW" } });
    else {
      await prisma.match.update({ where: { id: d.matchId }, data: { resultStatus: "CONFIRMED", confirmedById: actor.id, confirmedAt: new Date() } });
      await advance(d.matchId);
    }
  }
  await audit({ actor, action: "MATCH_SCORED", entityType: "Dispute", entityId: disputeId, summary: `${d.match.event.name} ${d.match.roundLabel}: protest ${decision.toLowerCase()} — ${resolution.trim()}`, ip });
}

export { PUBLISHABLE_RESULTS, isPublishable, countsInStandings } from "./result-status";

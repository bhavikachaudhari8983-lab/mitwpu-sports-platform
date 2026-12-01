// Live scoring on the server: idempotent sync of score and operation events from scoring devices (online or after
// being offline). Every event is validated against the match's operation status (Part 9 state machine), the sport's
// rules, the team sheets and the device rules (one primary device, or several assigned scorers' devices). Anything the
// server can't apply automatically is stored as a SyncConflict for review — never silently dropped or overwritten.
// (Relative imports only.)
import type { ScoreEvent } from "@prisma/client";
import { prisma } from "./prisma";
import { ApiError } from "./api";
import { audit, type Actor } from "./audit";
import { replay, rulesFor, type MatchState, type ScoreEventInput, type Side } from "./sport-rules";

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
  studentId?: string | null;
  clockMs?: number | null;
  reason?: string | null;
  bowlerId?: string | null; // cricket
  at: string; // ISO time on the device
};

type Payload = { value: number | null; extra: string | null; wicket: boolean | null; detail: string | null; bowlerId?: string | null };
/** Stored in ScoreEvent.note. The bowler is only written when there is one, so older payloads compare unchanged. */
const payloadOf = (e: IncomingEvent): Payload => ({ value: e.value ?? null, extra: e.extra ?? null, wicket: e.wicket ?? null, detail: e.detail ?? null, ...(e.bowlerId ? { bowlerId: e.bowlerId } : {}) });

type Row = Pick<ScoreEvent, "clientId" | "kind" | "side" | "delta" | "note" | "reversesId"> & { studentId?: string | null };
const isLegacyTap = (r: Row) => r.kind === "POINT" && !r.note && !r.reversesId && (r.delta === 1 || r.delta === -1);

/** Stored row → engine event (one row). Legacy taps are handled by toEngineEvents. */
export function toEngineEvent(row: Row): ScoreEventInput {
  let p: Partial<Payload> = {};
  try { p = row.note ? (JSON.parse(row.note) as Payload) : {}; } catch { /* legacy free-text note */ }
  return { id: row.clientId, kind: row.kind, side: row.side === "HOME" || row.side === "AWAY" ? row.side : null, value: p.value ?? (row.kind === "POINT" ? null : row.delta), extra: p.extra ?? null, wicket: p.wicket ?? null, detail: p.detail ?? null, reversesId: row.reversesId, studentId: row.studentId ?? null, bowlerId: p.bowlerId ?? null };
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

/** Every stored event of a match in scoring order (device time, then device sequence). */
export function orderedEvents(matchId: string) {
  return prisma.scoreEvent.findMany({ where: { matchId }, orderBy: [{ at: "asc" }, { seq: "asc" }, { createdAt: "asc" }] });
}

/** Rebuilds the state from every stored event (ordered by device sequence within time). */
export async function stateOf(matchId: string): Promise<{ match: LoadedMatch; state: MatchState }> {
  const m = await loadMatch(matchId);
  const rows = await orderedEvents(matchId);
  const rules = rulesOfMatch(m);
  const state = replay(rules, toEngineEvents(rows, rules.model));
  return { match: m, state };
}

export type ConflictKind = "NOT_PRIMARY" | "DIFFERENT_CONTENT" | "MATCH_CLOSED" | "NOT_IN_PROGRESS" | "INVALID_PLAYER" | "SUBSTITUTION_RULE" | "POSSIBLE_DUPLICATE" | "INVALID_UNDO" | "OTHER";
export type SyncConflictOut = { id: string; reason: string; kind: ConflictKind };
export type SyncResult = {
  accepted: string[];
  duplicates: string[];
  conflicts: SyncConflictOut[];
  ignored: Array<{ id: string; reason: string }>;
  state: MatchState;
  primaryDeviceId: string | null;
  opStatus: string;
  serverTime: string;
};

const OP_KINDS = ["MATCH_START", "INTERRUPTION", "RESUME", "SUSPEND", "MATCH_END"];
const ALWAYS_OK = ["NOTE"]; // notes and undo (reversesId) are judged separately
const CLOSED = ["RESULT_PENDING_REVIEW", "RESULT_APPROVED", "DISPUTED", "CANCELLED", "POSTPONED", "WALKOVER"];
const PLAYING = ["IN_PROGRESS", "PERIOD_BREAK"];

type Ctx = { matchId: string; deviceId: string; actor: Actor & { type: "STAFF" }; mode: "PRIMARY_DEVICE" | "MULTI_DEVICE"; primary: string | null };
type Outcome = { ok: true } | { ok: false; kind: ConflictKind; reason: string };
const refuse = (kind: ConflictKind, reason: string): Outcome => ({ ok: false, kind, reason });

/** Detail JSON on SUBSTITUTION / INCIDENT events. */
function detailJson<T>(detail: string | null | undefined): T | null {
  if (!detail) return null;
  try { return JSON.parse(detail) as T; } catch { return null; }
}

/**
 * Validates and stores one event. `opts.resolving` = an authorised person accepted it from the conflict list, so the
 * device rules (primary device, possible duplicate) no longer apply; match state and sport rules still do.
 */
async function applyOne(ctx: Ctx, e: IncomingEvent, opts: { resolving?: boolean } = {}): Promise<Outcome> {
  const ops = await import("./match-ops");
  const m = await ops.loadOpMatch(ctx.matchId);
  const op = m.opStatus;
  const rules = ops.rulesOf(m);
  if (!opts.resolving && ctx.mode === "PRIMARY_DEVICE" && ctx.primary && ctx.primary !== ctx.deviceId && !ALWAYS_OK.includes(e.kind)) return refuse("NOT_PRIMARY", "Another device is the scoring device for this match. Ask the organiser to hand scoring over to this device.");
  // Undo / correction of an earlier event.
  let reversedTarget: ScoreEvent | null = null;
  if (e.reversesId) {
    reversedTarget = await prisma.scoreEvent.findUnique({ where: { clientId: e.reversesId } });
    if (!reversedTarget || reversedTarget.matchId !== ctx.matchId) return refuse("INVALID_UNDO", "Undo of an event that isn't in this match.");
  }
  const correctionWindow = op === "COMPLETED" && m.resultStatus === "UNDER_REVIEW";
  if (CLOSED.includes(op) || (op === "COMPLETED" && !correctionWindow)) return refuse("MATCH_CLOSED", `On the server the match is already “${ops.OP_LABEL[op as keyof typeof ops.OP_LABEL] ?? op}”. Changes now go through a formal result correction.`);
  if (correctionWindow && !(e.reason && e.reason.trim().length >= 5) && !OP_KINDS.includes(e.kind)) return refuse("MATCH_CLOSED", "The result was sent back for correction: each correcting action needs a reason.");
  // Operation events change the match status (validated by the state machine).
  if (OP_KINDS.includes(e.kind) && !e.reversesId) {
    try {
      if (e.kind === "MATCH_START") { if (!PLAYING.includes(op) && op !== "PAUSED") await ops.startMatch(ctx.matchId, ctx.actor, { source: "SYNC" }); }
      else if (e.kind === "INTERRUPTION") { if (op !== "PAUSED") await ops.pauseMatch(ctx.matchId, e.detail?.trim() || "Interruption (reason not given on the device)", ctx.actor, "SYNC"); }
      else if (e.kind === "RESUME") { if (op === "PAUSED" || op === "SUSPENDED") await ops.resumeMatch(ctx.matchId, ctx.actor, "SYNC"); }
      else if (e.kind === "SUSPEND") await ops.suspendMatch(ctx.matchId, e.detail?.trim() || "Suspended (reason not given on the device)", e.value === 1, ctx.actor, "SYNC");
      else if (e.kind === "MATCH_END") { /* handled after storing, once the score includes every earlier event */ }
    } catch (err) {
      return refuse(e.kind === "MATCH_START" ? "NOT_IN_PROGRESS" : "OTHER", err instanceof ApiError ? err.message : "Couldn't change the match status.");
    }
  } else if (!e.reversesId && !ALWAYS_OK.includes(e.kind) && e.kind !== "INCIDENT") {
    // Scoring / clock / foul / substitution: only while play is on (clock stop also while paused).
    const allowed = PLAYING.includes(op) || correctionWindow || (op === "PAUSED" && (e.kind === "CLOCK_STOP" || e.kind === "TIMEOUT"));
    if (!allowed) return refuse("NOT_IN_PROGRESS", op === "PAUSED" ? "The match is paused: resume it before scoring." : PLAYING.includes(op) ? "" : "The match hasn't started on the server. Start it (it must be Ready) before scoring.");
  }
  // Player references must be on an approved team sheet (team) or be the entrant (individual).
  if (e.studentId) {
    const team = e.side ? ops.sideTeamId(m, e.side) : null;
    if (team) {
      const { approved } = await ops.sheetsOf(ctx.matchId, team);
      const listed = approved ? approved.players.some((p) => p.studentId === e.studentId) : [...(m.homeTeam?.members ?? []), ...(m.awayTeam?.members ?? [])].some((x) => x.studentId === e.studentId && x.teamId === team);
      if (!listed) return refuse("INVALID_PLAYER", "That player isn't on this team's approved sheet.");
    } else if (e.studentId !== m.homeStudentId && e.studentId !== m.awayStudentId) return refuse("INVALID_PLAYER", "That athlete isn't in this match.");
  }
  // Cricket: the bowler belongs to the fielding side (the other side's approved sheet).
  if (e.bowlerId) {
    const fielding = e.side === "HOME" ? "AWAY" : e.side === "AWAY" ? "HOME" : null;
    const team = fielding ? ops.sideTeamId(m, fielding) : null;
    if (!team) return refuse("INVALID_PLAYER", "Say which side is batting so the bowler can be checked.");
    const { approved } = await ops.sheetsOf(ctx.matchId, team);
    const listed = approved ? approved.players.some((p) => p.studentId === e.bowlerId) : [...(m.homeTeam?.members ?? []), ...(m.awayTeam?.members ?? [])].some((x) => x.studentId === e.bowlerId && x.teamId === team);
    if (!listed) return refuse("INVALID_PLAYER", "The bowler isn't on the fielding side's approved sheet.");
  }
  // Substitutions follow the sport's rules and the sheet.
  type Sub = { out: string; in: string; kind?: string; reason?: string };
  let sub: Sub | null = null;
  if (e.kind === "SUBSTITUTION" && !e.reversesId) {
    sub = detailJson<Sub>(e.detail);
    const team = e.side ? ops.sideTeamId(m, e.side) : null;
    if (!sub?.out || !sub?.in || !team) return refuse("SUBSTITUTION_RULE", "A substitution needs the team, the player going off and the player coming on.");
    const problem = await ops.substitutionProblem(ctx.matchId, team, sub.out, sub.in, rules);
    if (problem) return refuse("SUBSTITUTION_RULE", problem);
  }
  // Several devices: the same action from two devices within a few seconds is probably one action recorded twice.
  if (!opts.resolving && ctx.mode === "MULTI_DEVICE" && !OP_KINDS.includes(e.kind) && !e.reversesId && e.kind !== "NOTE") {
    const at = new Date(e.at).getTime();
    const near = await prisma.scoreEvent.findFirst({ where: { matchId: ctx.matchId, kind: e.kind, side: e.side ?? "NONE", deviceId: { not: ctx.deviceId }, at: { gte: new Date(at - 8000), lte: new Date(at + 8000) }, reversesId: null } });
    if (near && toEngineEvent(near).value === (e.value ?? (e.kind === "POINT" ? null : near.delta))) return refuse("POSSIBLE_DUPLICATE", `Another device recorded the same ${e.kind.toLowerCase()} within a few seconds (${near.byName}). Accept it only if it really happened twice.`);
  }
  const at = new Date(e.at);
  try {
    await prisma.scoreEvent.create({
      data: {
        matchId: ctx.matchId, clientId: e.id, kind: e.kind, side: e.side ?? "NONE", delta: Math.round(e.value ?? (e.kind === "POINT" ? 1 : 0)), note: JSON.stringify(payloadOf(e)),
        period: e.period ?? null, deviceId: ctx.deviceId, seq: e.seq, reversesId: e.reversesId ?? null, byId: ctx.actor.id, byName: ctx.actor.name,
        at: Number.isNaN(at.getTime()) ? new Date() : at, studentId: e.studentId ?? null, clockMs: e.clockMs ?? null, reason: e.reason?.trim() || null,
        source: opts.resolving ? "RESOLUTION" : correctionWindow ? "CORRECTION" : "DEVICE",
      },
    });
  } catch (err) {
    if ((err as { code?: string }).code === "P2002") return { ok: true }; // raced with itself: already stored
    throw err;
  }
  // Records that live beside the event.
  if (sub && e.side) {
    await prisma.matchSubstitution.create({ data: { matchId: ctx.matchId, clientEventId: e.id, teamId: ops.sideTeamId(m, e.side)!, outStudentId: sub.out, inStudentId: sub.in, period: e.period ?? null, clockMs: e.clockMs ?? null, kind: sub.kind ?? "REGULAR", reason: sub.reason ?? null, recordedById: ctx.actor.id, recordedByName: ctx.actor.name, authorizedById: ctx.actor.id } });
    await audit({ actor: ctx.actor, action: "MATCH_SUBSTITUTION", entityType: "Match", entityId: ctx.matchId, summary: `Substitution recorded (${e.side.toLowerCase()})` });
  }
  if ((e.kind === "INCIDENT" || e.kind === "CARD") && !e.reversesId) {
    const d = e.kind === "INCIDENT" ? detailJson<{ type?: string; description?: string; sensitive?: boolean }>(e.detail) : null;
    const type = e.kind === "CARD" ? (e.detail === "RED" ? "RED_CARD" : "YELLOW_CARD") : (d?.type ?? "OTHER");
    if ((ops.INCIDENT_TYPES as readonly string[]).includes(type)) {
      await prisma.matchIncident.create({ data: { matchId: ctx.matchId, clientEventId: e.id, type, side: e.side ?? null, teamId: e.side ? ops.sideTeamId(m, e.side) : null, studentId: e.studentId ?? null, period: e.period ?? null, clockMs: e.clockMs ?? null, description: (d?.description ?? (e.kind === "CARD" ? `${type === "RED_CARD" ? "Red" : "Yellow"} card` : "Incident")).slice(0, 1000), sensitive: d?.sensitive ?? ops.SENSITIVE_INCIDENTS.includes(type), recordedById: ctx.actor.id, recordedByName: ctx.actor.name, officialId: ctx.actor.id } });
    }
  }
  if (reversedTarget) {
    if (reversedTarget.kind === "SUBSTITUTION") await prisma.matchSubstitution.updateMany({ where: { clientEventId: reversedTarget.clientId }, data: { reversedAt: new Date() } });
    if (reversedTarget.kind === "INCIDENT" || reversedTarget.kind === "CARD") await prisma.matchIncident.updateMany({ where: { clientEventId: reversedTarget.clientId }, data: { reviewStatus: "DISMISSED", resolution: `Undone by the scorer${e.reason ? `: ${e.reason}` : ""}`, reviewedById: ctx.actor.id, reviewedAt: new Date() } });
  }
  if (e.kind === "MATCH_END" && !e.reversesId) {
    try {
      const { submitResult } = await import("./match-results");
      await submitResult(ctx.matchId, e.detail ?? null, ctx.actor, null, { source: "SYNC" });
    } catch (err) {
      return refuse("OTHER", `Stored, but the result couldn't be submitted: ${err instanceof ApiError ? err.message : "error"}`);
    }
  }
  return { ok: true };
}

/** Refreshes the stored score and live state from the events; sets Period break / In progress from the last event. */
async function refreshLive(matchId: string, actor: Actor & { type: "STAFF" }) {
  const { state } = await stateOf(matchId);
  const m = await prisma.match.findUniqueOrThrow({ where: { id: matchId }, select: { opStatus: true } });
  await prisma.match.update({ where: { id: matchId }, data: { liveState: JSON.stringify(state), homeScore: Math.round(state.home), awayScore: Math.round(state.away), scoredByName: actor.name } });
  if (PLAYING.includes(m.opStatus) && !state.finished) {
    const rows = await orderedEvents(matchId);
    const reversed = new Set(rows.filter((r) => r.reversesId).map((r) => r.reversesId));
    const last = [...rows].reverse().find((r) => !r.reversesId && !reversed.has(r.clientId) && !["NOTE", "INCIDENT", "CARD", "FOUL", "TIMEOUT", "SUBSTITUTION"].includes(r.kind));
    const { moveOp } = await import("./match-ops");
    if (m.opStatus === "IN_PROGRESS" && last?.kind === "PERIOD_END") await moveOp(matchId, "PERIOD_BREAK", actor, { source: "SYNC", reason: "Period ended" });
    else if (m.opStatus === "PERIOD_BREAK" && last && last.kind !== "PERIOD_END") await moveOp(matchId, "IN_PROGRESS", actor, { source: "SYNC", reason: "Next period started" });
  }
  return state;
}

/**
 * Stores a batch of events from one device. Safe to repeat: an event id already stored with the same content is a
 * duplicate (ignored); the same id with different content, and anything else the server can't apply, becomes a
 * SyncConflict (kept for review, never overwritten).
 */
export async function syncScoreEvents(matchId: string, deviceId: string, events: IncomingEvent[], actor: Actor & { type: "STAFF" }): Promise<SyncResult> {
  await (await import("./tournament-workflows")).assertMatchOperable(matchId);
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(deviceId)) throw new ApiError(400, "Invalid device id");
  let m = await loadMatch(matchId);
  const rules = rulesOfMatch(m);
  if (rules.supported === false) throw new ApiError(409, `Live scoring isn't available for ${m.event.sport.name}. Enter the result from the paper scoresheet.`);
  if (m.bye) throw new ApiError(409, "This is a bye.");
  if (!(m.homeTeamId || m.homeStudentId) || !(m.awayTeamId || m.awayStudentId)) throw new ApiError(409, "Both sides aren't known yet.");
  const { configForTournament } = await import("./match-config");
  const cfg = await configForTournament(m.event.tournamentId);
  await prisma.scoringDevice.upsert({ where: { id: deviceId }, create: { id: deviceId, staffId: actor.id }, update: {} });
  // Primary-device mode: the first device to score claims the match (atomic: two phones racing can't both win).
  if (cfg.scoringMode === "PRIMARY_DEVICE" && !m.primaryDeviceId) {
    await prisma.match.updateMany({ where: { id: matchId, primaryDeviceId: null }, data: { primaryDeviceId: deviceId } });
    m = await loadMatch(matchId);
  }
  const ctx: Ctx = { matchId, deviceId, actor, mode: cfg.scoringMode, primary: m.primaryDeviceId };
  const accepted: string[] = [], duplicates: string[] = [];
  const conflicts: SyncConflictOut[] = [];
  const known = new Map((await prisma.scoreEvent.findMany({ where: { clientId: { in: events.map((e) => e.id) } } })).map((r) => [r.clientId, r]));
  for (const e of [...events].sort((a, b) => a.seq - b.seq)) {
    const prev = known.get(e.id);
    if (prev) {
      const note = JSON.stringify(payloadOf(e));
      if (prev.matchId === matchId && prev.kind === e.kind && (prev.side ?? null) === (e.side ?? "NONE") && prev.note === note && (prev.reversesId ?? null) === (e.reversesId ?? null)) duplicates.push(e.id);
      else conflicts.push({ id: e.id, kind: "DIFFERENT_CONTENT", reason: "An event with this id was already recorded with different content" });
      continue;
    }
    // Already reviewed? A rejected conflict stays rejected; an open one stays open (no duplicate rows).
    const earlier = await prisma.syncConflict.findUnique({ where: { matchId_clientEventId: { matchId, clientEventId: e.id } } });
    if (earlier && earlier.status !== "ACCEPTED") { conflicts.push({ id: e.id, kind: earlier.kind as ConflictKind, reason: earlier.status === "REJECTED" ? `Rejected on review: ${earlier.resolution ?? ""}` : earlier.reason }); continue; }
    const r = await applyOne(ctx, e);
    if (r.ok) accepted.push(e.id);
    else conflicts.push({ id: e.id, kind: r.kind, reason: r.reason });
  }
  const state = await refreshLive(matchId, actor);
  await prisma.scoringDevice.update({ where: { id: deviceId }, data: { lastSyncAt: new Date() } });
  await prisma.syncBatch.create({ data: { deviceId, matchId, received: events.length, accepted: accepted.length, duplicates: duplicates.length, conflicts: conflicts.length, detail: conflicts.length ? JSON.stringify(conflicts.slice(0, 50)) : null } });
  if (conflicts.length) {
    const byId = new Map(events.map((e) => [e.id, e]));
    const snapshot = JSON.stringify({ opStatus: (await prisma.match.findUnique({ where: { id: matchId }, select: { opStatus: true } }))?.opStatus, summary: state.summary, home: state.home, away: state.away });
    for (const c of conflicts) {
      const ev = byId.get(c.id);
      if (!ev) continue;
      const existing = known.get(c.id);
      await prisma.syncConflict.upsert({
        where: { matchId_clientEventId: { matchId, clientEventId: c.id } },
        create: { matchId, deviceId, staffId: actor.id, clientEventId: c.id, kind: c.kind, reason: c.reason, payload: JSON.stringify(ev), serverState: existing ? JSON.stringify({ existing: { kind: existing.kind, side: existing.side, note: existing.note, by: existing.byName, at: existing.at } }) : snapshot },
        update: {},
      });
    }
    await audit({ actor, action: "SYNC_CONFLICT", entityType: "Match", entityId: matchId, summary: `Scoring sync: ${conflicts.length} event(s) need review from device ${deviceId.slice(0, 10)}`, details: { conflicts: conflicts.slice(0, 20) } });
    const ops = await import("./match-ops");
    const full = await ops.loadOpMatch(matchId);
    await ops.notifyMatchStaff(full, { kind: "SYNC_CONFLICT", title: `Scoring conflict to review: ${full.event.name}`, body: `${conflicts.length} action(s) from a scoring device weren't applied automatically (${conflicts[0].reason}).`, dedupeKey: `sync:${matchId}:${conflicts.map((c) => c.id).sort().join(",").slice(0, 120)}` });
  }
  const after = await prisma.match.findUniqueOrThrow({ where: { id: matchId }, select: { opStatus: true, primaryDeviceId: true } });
  return { accepted, duplicates, conflicts, ignored: state.ignored, state, primaryDeviceId: after.primaryDeviceId, opStatus: after.opStatus, serverTime: new Date().toISOString() };
}

/**
 * An authorised person decides a sync conflict. ACCEPT applies the device's event now (device rules waived; match
 * state and sport rules still checked). REJECT keeps it on record, unapplied. Either way the decision is recorded.
 */
export async function resolveConflict(conflictId: string, accept: boolean, note: string, actor: Actor & { type: "STAFF" }, ip: string | null, matchIdCheck?: string) {
  const c = await prisma.syncConflict.findUnique({ where: { id: conflictId } });
  if (!c || (matchIdCheck && c.matchId !== matchIdCheck)) throw new ApiError(404, "Conflict not found");
  if (c.status !== "OPEN") throw new ApiError(409, "Already decided.");
  if (note.trim().length < 5) throw new ApiError(400, "Record why.", { note: "Required" });
  if (accept) {
    if (c.kind === "DIFFERENT_CONTENT") throw new ApiError(409, "The server already has an event with this id. Record the device's version as a correction instead.");
    const ev = JSON.parse(c.payload) as IncomingEvent;
    const { configForTournament } = await import("./match-config");
    const m = await loadMatch(c.matchId);
    const cfg = await configForTournament(m.event.tournamentId);
    const r = await applyOne({ matchId: c.matchId, deviceId: c.deviceId, actor, mode: cfg.scoringMode, primary: m.primaryDeviceId }, ev, { resolving: true });
    if (!r.ok) throw new ApiError(409, `It can't be applied now: ${r.reason}`);
    await refreshLive(c.matchId, actor);
  }
  await prisma.syncConflict.update({ where: { id: c.id }, data: { status: accept ? "ACCEPTED" : "REJECTED", resolvedById: actor.id, resolvedByName: actor.name, resolution: note.trim(), resolvedAt: new Date() } });
  await audit({ actor, action: "SYNC_CONFLICT", entityType: "Match", entityId: c.matchId, summary: `Scoring conflict ${accept ? "accepted (event applied)" : "rejected"}: ${c.reason} — ${note.trim()}`, ip });
}

/** After events were imported from a venue laptop: rebuild the live state and headline score on the main server. */
export async function recomputeAfterImport(matchId: string, actor: Actor & { type: "STAFF" }) {
  const { match: m, state } = await stateOf(matchId);
  const done = m.status === "COMPLETED" || m.status === "WALKOVER";
  await prisma.match.update({
    where: { id: matchId },
    data: { liveState: JSON.stringify(state), homeScore: Math.round(state.home), awayScore: Math.round(state.away), ...(done ? {} : { status: "LIVE", opStatus: "IN_PROGRESS", resultStatus: "LIVE", startedAt: m.startedAt ?? new Date() }), scoredByName: actor.name },
  });
  if (!done && m.opStatus !== "IN_PROGRESS") await prisma.matchStatusChange.create({ data: { matchId, fromStatus: m.opStatus, toStatus: "IN_PROGRESS", reason: "Scored at the venue (imported from the venue laptop)", source: "SYNC", actorId: actor.id, actorName: actor.name } });
  return state;
}

/** Organiser hands scoring to another device (or frees it). Recorded in the audit log. */
export async function setPrimaryDevice(matchId: string, deviceId: string | null, reason: string, actor: Actor, ip: string | null) {
  const m = await loadMatch(matchId);
  if (reason.trim().length < 5) throw new ApiError(400, "Give a reason for handing over scoring.", { reason: "Required" });
  await prisma.match.update({ where: { id: matchId }, data: { primaryDeviceId: deviceId } });
  await audit({ actor, action: "MATCH_SCORED", entityType: "Match", entityId: matchId, summary: `${m.event.name} ${m.roundLabel}: scoring device ${deviceId ? `handed to ${deviceId.slice(0, 8)}` : "released"}`, before: { primaryDeviceId: m.primaryDeviceId }, after: { primaryDeviceId: deviceId }, reason, ip });
}

// ---------------------------------------------------------------- compatibility (venue laptop import, older callers)
/** @deprecated use match-results.submitResult */
export async function submitResult(matchId: string, notes: string | null, actor: Actor & { type: "STAFF" }, ip: string | null) {
  return (await import("./match-results")).submitResult(matchId, notes, actor, ip);
}
/** @deprecated use match-results.approveResult */
export async function confirmResult(matchId: string, actor: Actor & { type: "STAFF" }, ip: string | null, opts: { imported?: boolean } = {}) {
  return (await import("./match-results")).approveResult(matchId, null, actor, ip, opts);
}
/** @deprecated use match-results.raiseDispute (an official lodging it) */
export async function raiseDispute(matchId: string, raisedBy: string, reason: string, actor: Actor & { type: "STAFF" }, ip: string | null) {
  return (await import("./match-results")).raiseDispute(matchId, { type: "OFFICIAL", staff: actor }, { reason, description: `Raised for ${raisedBy}` }, ip);
}
/** @deprecated use match-results.updateDispute */
export async function resolveDispute(disputeId: string, decision: "UPHELD" | "REJECTED", resolution: string, actor: Actor & { type: "STAFF" }, ip: string | null) {
  return (await import("./match-results")).updateDispute(disputeId, decision === "UPHELD" ? "ACCEPTED" : "REJECTED", { note: resolution }, actor, ip);
}

export { PUBLISHABLE_RESULTS, isPublishable, countsInStandings } from "./result-status";

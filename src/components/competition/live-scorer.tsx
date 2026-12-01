"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertOctagon, ArrowLeftRight, CloudOff, Flag, Loader2, Pause, Play, PlayCircle, RefreshCw, RotateCcw, Square, TriangleAlert, Wifi } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Checkbox, Field, Input, Select, fieldA11y } from "@/components/ui/field";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import { CricketScorecard } from "@/components/competition/cricket-scorecard";
import { clockOf, controlsFor, replay, type Rules, type ScoreEventInput, type Side } from "@/lib/sport-rules";
import { addEvent, randomId, deviceId as getDeviceId, eventsFor, markConflicts, markState, markSynced, mergeServerEvents, nextSeq, saveSnapshot, loadSnapshot, storageStatus, type StoredEvent } from "@/lib/offline-store";

export type ServerEvent = ScoreEventInput & { seq: number; at: string; deviceId: string; studentId?: string | null };
export type ScorerPlayer = { id: string; name: string; shirt: number | null; role: "STARTER" | "SUBSTITUTE" | "ENTRANT" };
type Props = {
  matchId: string;
  home: string;
  away: string;
  homeShort: string;
  awayShort: string;
  rules: Rules;
  serverEvents: ServerEvent[];
  status: string;
  opStatus: string;
  opLabel: string;
  resultStatus: string;
  primaryDeviceId: string | null;
  multiDevice: boolean;
  players: { HOME: ScorerPlayer[]; AWAY: ScorerPlayer[] };
  matchHref: string;
};

type SyncState = "ONLINE" | "OFFLINE" | "SYNCING" | "SYNC_FAILED" | "PENDING_SYNC";
const SYNC_LABEL: Record<SyncState, string> = { ONLINE: "Online · all saved", OFFLINE: "Offline · saving on this device", SYNCING: "Syncing…", SYNC_FAILED: "Sync failed · will retry", PENDING_SYNC: "Waiting to upload" };
const EVENT_SYNC: Record<StoredEvent["sync"], string> = { PENDING: "on device", SYNCING: "uploading", SYNCED: "uploaded", FAILED: "upload failed · retrying", CONFLICT: "refused", REQUIRES_REVIEW: "needs organiser review" };
const INCIDENTS: Array<[string, string]> = [["INJURY", "Injury"], ["DISCIPLINARY", "Disciplinary"], ["TECHNICAL_FOUL", "Technical foul"], ["PROTEST", "Protest"], ["EQUIPMENT", "Equipment issue"], ["WEATHER", "Weather"], ["VENUE", "Venue issue"], ["SAFETY", "Safety issue"], ["OFFICIAL_DECISION", "Official decision"], ["OTHER", "Other"]];
const PRE = ["SCHEDULED", "CHECK_IN_OPEN", "AWAITING_TEAM_SHEETS", "AWAITING_OFFICIALS", "READY"];
const CLOSED = ["RESULT_PENDING_REVIEW", "RESULT_APPROVED", "DISPUTED", "CANCELLED", "POSTPONED", "WALKOVER"];

/**
 * Match-day scorer. Every action is written to this device (IndexedDB) first, then uploaded; the score is replayed from
 * the events with the same engine the server uses, so it is identical online and offline. Start, pause, resume,
 * suspension and the end of the match are events too, so they work offline and are applied (and validated) by the
 * server when the device reconnects. Undo/correction adds a reversal; nothing is erased.
 */
export function LiveScorer(p: Props) {
  const router = useRouter();
  const toast = useToast();
  const controls = useMemo(() => controlsFor(p.rules), [p.rules]);
  const [events, setEvents] = useState<StoredEvent[]>([]);
  const [dev, setDev] = useState<string | null>(null);
  const [sync, setSync] = useState<SyncState>("ONLINE");
  const [lastSync, setLastSync] = useState<string | null>(null);
  const [storageError, setStorageError] = useState<string | null>(null);
  const [storage, setStorage] = useState<{ persisted: boolean | null; usedMb: number | null; quotaMb: number | null } | null>(null);
  const [serverOp, setServerOp] = useState(p.opStatus);
  const [scorer, setScorer] = useState<{ HOME: string; AWAY: string }>({ HOME: "", AWAY: "" });
  // Cricket: who is on strike and who is bowling (kept between balls).
  const [striker, setStriker] = useState("");
  const [bowler, setBowler] = useState("");
  const [dialog, setDialog] = useState<null | { kind: "pause" | "suspend" | "end" | "sub" | "incident" | "correct" | "card" | "wicket"; side?: Side; target?: StoredEvent }>(null);
  const [form, setForm] = useState<Record<string, string | boolean>>({});
  const syncing = useRef(false);
  const retry = useRef<ReturnType<typeof setTimeout> | null>(null);

  const reload = useCallback(async () => setEvents(await eventsFor(p.matchId)), [p.matchId]);

  useEffect(() => {
    (async () => {
      try {
        const id = await getDeviceId();
        setDev(id);
        await mergeServerEvents(p.matchId, p.serverEvents);
        const snap = await loadSnapshot(p.matchId);
        setLastSync(snap?.lastSyncAt ?? null);
        // Keep what this device needs to keep scoring offline (names and shirt numbers only — no documents).
        await saveSnapshot(p.matchId, { home: p.home, away: p.away, players: p.players, rules: p.rules }, snap?.lastSyncAt ?? null);
        await reload();
        setStorage(await storageStatus());
      } catch (e) {
        setStorageError((e as Error).message);
      }
    })();
  }, [p.matchId, p.serverEvents, p.home, p.away, p.players, p.rules, reload]);

  const counted = events.filter((e) => e.sync !== "CONFLICT" && e.sync !== "REQUIRES_REVIEW");
  const pending = events.filter((e) => e.sync === "PENDING" || e.sync === "SYNCING" || e.sync === "FAILED");
  const refused = events.filter((e) => e.sync === "CONFLICT" || e.sync === "REQUIRES_REVIEW");
  const state = useMemo(() => replay(p.rules, counted), [p.rules, counted]);
  const reversed = useMemo(() => new Set(counted.filter((e) => e.reversesId).map((e) => e.reversesId)), [counted]);
  const live = (e: StoredEvent) => !e.reversesId && !reversed.has(e.id);
  // Local operation status: the server's, moved on by operation events recorded on this device and not yet uploaded.
  const localOp = useMemo(() => {
    let op = serverOp;
    for (const e of counted.filter((x) => x.sync !== "SYNCED" && live(x))) {
      if (e.kind === "MATCH_START" && (op === "READY" || op === "SUSPENDED")) op = "IN_PROGRESS";
      else if (e.kind === "INTERRUPTION" && ["IN_PROGRESS", "PERIOD_BREAK"].includes(op)) op = "PAUSED";
      else if (e.kind === "RESUME" && (op === "PAUSED" || op === "SUSPENDED")) op = "IN_PROGRESS";
      else if (e.kind === "SUSPEND") op = "SUSPENDED";
      else if (e.kind === "MATCH_END") op = "COMPLETED";
    }
    return op;
  }, [serverOp, counted]); // eslint-disable-line react-hooks/exhaustive-deps
  const playing = localOp === "IN_PROGRESS" || localOp === "PERIOD_BREAK";
  const closed = CLOSED.includes(localOp) || localOp === "COMPLETED";
  const otherDevice = !p.multiDevice && !!(p.primaryDeviceId && dev && p.primaryDeviceId !== dev);

  const timed = p.rules.model === "PERIODS" || p.rules.model === "BOUT";
  const [, setTick] = useState(0);
  const clock = clockOf(counted);
  useEffect(() => {
    if (!clock.running) return;
    const t = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [clock.running]);
  const mmss = (ms: number) => `${String(Math.floor(ms / 60000)).padStart(2, "0")}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, "0")}`;
  const periodMs = ((state.phase === "EXTRA" ? p.rules.extraMinutes : p.rules.periodMinutes) ?? 0) * 60000;
  const periodLabel = p.rules.model === "SETS" ? `Set ${state.current + 1}` : p.rules.model === "CRICKET" ? `Innings ${state.cricket?.innings.length ?? 1}` : p.rules.model === "GAMES" ? `Game ${state.current + 1}` : state.phase === "EXTRA" ? "Extra time" : state.phase === "SHOOTOUT" ? "Shoot-out" : `${p.rules.model === "BOUT" ? "Round" : "Period"} ${state.current + 1}`;

  // On-field players: starters, then every substitution (server and local) that hasn't been undone.
  const onField = useMemo(() => {
    const field: Record<Side, Set<string>> = { HOME: new Set(p.players.HOME.filter((x) => x.role === "STARTER").map((x) => x.id)), AWAY: new Set(p.players.AWAY.filter((x) => x.role === "STARTER").map((x) => x.id)) };
    const off: Record<Side, Set<string>> = { HOME: new Set(), AWAY: new Set() };
    for (const e of counted) {
      if (e.kind !== "SUBSTITUTION" || !e.side || !live(e)) continue;
      try { const d = JSON.parse(e.detail ?? "{}") as { out?: string; in?: string }; if (d.out && d.in) { field[e.side].delete(d.out); field[e.side].add(d.in); off[e.side].add(d.out); } } catch { /* not a structured substitution */ }
    }
    return { field, off };
  }, [counted, p.players]); // eslint-disable-line react-hooks/exhaustive-deps
  const subsUsed = (side: Side) => counted.filter((e) => e.kind === "SUBSTITUTION" && e.side === side && live(e)).length;

  const doSync = useCallback(async () => {
    if (syncing.current || !dev) return;
    const queue = (await eventsFor(p.matchId)).filter((e) => e.sync === "PENDING" || e.sync === "FAILED" || e.sync === "SYNCING");
    if (!queue.length) { setSync(navigator.onLine ? "ONLINE" : "OFFLINE"); return; }
    if (!navigator.onLine) { setSync("OFFLINE"); return; }
    syncing.current = true;
    setSync("SYNCING");
    await markState(queue.map((e) => e.id), "SYNCING");
    let res: Response | null = null;
    try {
      res = await fetch(`/api/score/${p.matchId}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind: "sync", deviceId: dev, events: queue.map((e) => ({ id: e.id, seq: e.seq, kind: e.kind, side: e.side ?? null, value: e.value ?? null, extra: e.extra ?? null, wicket: e.wicket ?? null, detail: e.detail ?? null, reversesId: e.reversesId ?? null, studentId: e.studentId ?? null, bowlerId: e.bowlerId ?? null, clockMs: e.clockMs ?? null, reason: e.reason ?? null, period: null, at: e.at })) }) });
    } catch { res = null; }
    syncing.current = false;
    const body = res ? ((await res.json().catch(() => ({}))) as { accepted?: string[]; duplicates?: string[]; conflicts?: Array<{ id: string; reason: string; kind: string }>; serverTime?: string; opStatus?: string; error?: string }) : null;
    if (!res || !res.ok) {
      // Never pretend it worked: the events stay on this device and are retried.
      await markState(queue.map((e) => e.id), "FAILED");
      await reload();
      setSync(navigator.onLine ? "SYNC_FAILED" : "OFFLINE");
      if (res && (res.status === 403 || res.status === 409)) toast.error("Not uploaded", body?.error ?? "");
      if (retry.current) clearTimeout(retry.current);
      retry.current = setTimeout(() => void doSync(), 8000);
      return;
    }
    await markSynced([...(body?.accepted ?? []), ...(body?.duplicates ?? [])]);
    if (body?.conflicts?.length) {
      await markConflicts(body.conflicts);
      toast.error("Some actions weren't applied", body.conflicts[0].reason);
    }
    if (body?.opStatus) setServerOp(body.opStatus);
    setLastSync(body?.serverTime ?? new Date().toISOString());
    await saveSnapshot(p.matchId, { home: p.home, away: p.away, players: p.players, rules: p.rules }, body?.serverTime ?? null);
    await reload();
    setSync("ONLINE");
    if (body?.opStatus && body.opStatus !== serverOp) router.refresh();
  }, [dev, p.matchId, p.home, p.away, p.players, p.rules, reload, toast, router, serverOp]);

  useEffect(() => {
    const on = () => void doSync();
    const off = () => setSync("OFFLINE");
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    document.addEventListener("visibilitychange", on);
    const t = setInterval(on, 15000);
    if (!navigator.onLine) setSync("OFFLINE");
    void doSync(); // anything left from before a refresh / crash goes up now
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
      document.removeEventListener("visibilitychange", on);
      clearInterval(t);
      if (retry.current) clearTimeout(retry.current);
    };
  }, [doSync]);
  const shownSync: SyncState = sync === "ONLINE" && pending.length ? "PENDING_SYNC" : sync;

  async function record(e: Omit<ScoreEventInput, "id"> & { reason?: string | null }) {
    if (!dev) return;
    try {
      const ev: StoredEvent = { ...e, id: `ev_${randomId()}`, matchId: p.matchId, seq: await nextSeq(), at: new Date().toISOString(), deviceId: dev, sync: "PENDING", clockMs: timed ? Math.round(clock.elapsedMs) : null };
      await addEvent(ev); // saved on this device before anything else
      await reload();
      void doSync();
    } catch (err) {
      setStorageError((err as Error).message);
    }
  }

  function undoLast() {
    const last = [...counted].reverse().find((e) => live(e) && e.kind !== "NOTE" && !["MATCH_START", "MATCH_END", "INTERRUPTION", "RESUME", "SUSPEND"].includes(e.kind));
    if (!last) return;
    void record({ kind: "NOTE", side: null, reversesId: last.id, detail: `Undo ${last.kind}`, reason: "Undo of the last action" });
  }

  const sideName = (s: Side) => (s === "HOME" ? p.home : p.away);
  const batting: Side = state.cricket?.innings[state.cricket.innings.length - 1]?.batting ?? "HOME";
  const playerNames = Object.fromEntries([...p.players.HOME, ...p.players.AWAY].map((x) => [x.id, x.name]));
  const perSide = controls.filter((c) => c.perSide && c.kind !== "SUBSTITUTION" && c.kind !== "CARD");
  const general = controls.filter((c) => !c.perSide);
  const isMain = (k: string) => k === "POINT" || k === "SCORE" || k === "GAME_RESULT";
  const hasPlayers = p.players.HOME.length + p.players.AWAY.length > 0;
  const pname = (side: Side, id: string) => p.players[side].find((x) => x.id === id)?.name ?? "—";
  const set = (k: string, v: string | boolean) => setForm((f) => ({ ...f, [k]: v }));
  const open = (d: NonNullable<typeof dialog>, init: Record<string, string | boolean> = {}) => { setForm(init); setDialog(d); };

  if (p.rules.supported === false) {
    return <p className="rounded-lg bg-warning-bg p-3 text-small text-warning-fg">Live scoring isn&apos;t available for this sport: there is no scoring engine for it yet. Record the result from the paper scoresheet on the match page.</p>;
  }
  if (p.rules.model === "MARKS") return <p className="rounded-lg bg-surface-2 p-3 text-small">This event is decided by times or distances. Enter marks and placings from the event&apos;s results page.</p>;

  return (
    <div className="space-y-4">
      {/* Connection / sync status: always truthful */}
      <div className={cn("flex flex-wrap items-center gap-2 rounded-xl border p-3 text-small", shownSync === "ONLINE" ? "border-success/40 bg-success-bg" : shownSync === "SYNC_FAILED" ? "border-danger/40 bg-danger-bg" : "border-warning/40 bg-warning-bg")} role="status" aria-live="polite">
        {shownSync === "OFFLINE" ? <CloudOff className="size-4" aria-hidden /> : shownSync === "SYNCING" ? <Loader2 className="size-4 animate-spin" aria-hidden /> : shownSync === "SYNC_FAILED" ? <TriangleAlert className="size-4" aria-hidden /> : <Wifi className="size-4" aria-hidden />}
        <span className="font-semibold">{SYNC_LABEL[shownSync]}</span>
        <span className="text-muted">· {pending.length} waiting · last sync {lastSync ? new Date(lastSync).toLocaleTimeString("en-IN") : "never"} · device {dev?.slice(4, 12) ?? "…"}</span>
        <Button size="sm" variant="outline" className="ml-auto" icon={<RefreshCw className="size-4" aria-hidden />} onClick={() => void doSync()} disabled={!pending.length}>Sync now</Button>
      </div>
      {storage && storage.persisted === false && <p className="text-small text-muted">This browser may clear saved scoring data if the device runs low on space. Keep the device charged and sync when you can; nothing is lost while the page is open.</p>}
      {storageError && <p className="rounded-lg bg-danger-bg p-3 text-small text-danger-fg">{storageError} Score on paper and enter it later.</p>}
      {otherDevice && !closed && <p className="rounded-lg bg-warning-bg p-3 text-small text-warning-fg">Another device is the scoring device for this match. Your actions are kept on this device and sent to the organiser for review; they won&apos;t count until accepted or until scoring is handed to this device.</p>}
      {refused.length > 0 && <div className="rounded-lg bg-danger-bg p-3 text-small text-danger-fg">{refused.length} action(s) aren&apos;t counted: {refused[refused.length - 1].conflictReason}</div>}

      {/* Scoreboard */}
      <div className="rounded-2xl bg-stage p-4 text-stage-fg">
        <p className="text-center text-xs font-bold tracking-wide text-stage-muted uppercase">{localOp !== serverOp ? `${localOp.replace(/_/g, " ").toLowerCase()} (on this device)` : p.opLabel}{!state.finished && !closed ? ` · ${periodLabel}` : ""}</p>
        <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 text-center">
          <p className="truncate font-heading text-lg font-black">{p.homeShort}</p>
          <p className="font-heading text-6xl font-black tabular-nums" aria-label={`Score ${state.home} to ${state.away}`}>{state.home}–{state.away}</p>
          <p className="truncate font-heading text-lg font-black">{p.awayShort}</p>
        </div>
        <p className="mt-2 text-center text-small text-stage-muted">{p.rules.label} · {state.summary || "Not started"}{state.interrupted ? " · interrupted" : ""}</p>
        {timed && (
          <div className="mt-3 flex items-center justify-center gap-3">
            <span className={cn("font-mono text-4xl font-bold tabular-nums", periodMs && clock.elapsedMs >= periodMs ? "text-volt" : "")}>{mmss(clock.elapsedMs)}</span>
            {periodMs > 0 && <span className="text-small text-stage-muted">/ {mmss(periodMs)}</span>}
            {playing && !state.finished && <Button size="sm" variant="stageOutline" onClick={() => void record({ kind: clock.running ? "CLOCK_STOP" : "CLOCK_START" })}>{clock.running ? "Stop clock" : "Start clock"}</Button>}
          </div>
        )}
        {state.fouls.home + state.fouls.away + state.timeouts.home + state.timeouts.away + state.cards.length > 0 && (
          <p className="mt-1 text-center text-small text-stage-muted">Fouls {state.fouls.home}–{state.fouls.away} · Timeouts {state.timeouts.home}–{state.timeouts.away} · Cards {state.cards.filter((c) => c.side === "HOME").length}–{state.cards.filter((c) => c.side === "AWAY").length}</p>
        )}
        {state.finished && <p className="mt-2 text-center font-semibold text-volt">Decided: {state.winner === "DRAW" ? "draw" : `${sideName(state.winner as Side)} win`}{state.method ? ` (${state.method})` : ""}</p>}
      </div>

      {/* Match control */}
      {PRE.includes(localOp) && (
        <div className="rounded-xl border border-border p-3 text-small">
          {localOp === "READY" ? (
            <Button size="lg" className="w-full" icon={<PlayCircle className="size-5" aria-hidden />} disabled={!dev} onClick={() => void record({ kind: "MATCH_START" })}>Start match</Button>
          ) : (
            <p>The match is <strong>{p.opLabel.toLowerCase()}</strong>. It can start once the readiness checks are complete on the <a className="underline" href={p.matchHref}>match page</a>.</p>
          )}
        </div>
      )}
      {localOp === "SUSPENDED" && <Button size="lg" className="w-full" icon={<Play className="size-5" aria-hidden />} onClick={() => void record({ kind: "RESUME" })}>Resume the suspended match</Button>}
      {localOp === "PAUSED" && <Button size="lg" className="w-full" icon={<Play className="size-5" aria-hidden />} onClick={() => void record({ kind: "RESUME" })}>Resume play</Button>}

      {playing && (
        <>
          <div className="grid grid-cols-2 gap-3">
            {(["HOME", "AWAY"] as const).map((side) => (
              <div key={side} className="space-y-2 rounded-xl border border-border p-3">
                <p className="truncate text-center font-semibold">{sideName(side)}</p>
                {hasPlayers && p.players[side].length > 1 && (
                  <Select aria-label={`Player for the next ${sideName(side)} action`} value={scorer[side]} onChange={(e) => setScorer((s) => ({ ...s, [side]: e.target.value }))}>
                    <option value="">Player (optional)</option>
                    {[...onField.field[side]].map((id) => <option key={id} value={id}>{pname(side, id)}</option>)}
                  </Select>
                )}
                {perSide.map((c) => (
                  <Button key={`${c.kind}-${c.label}`} variant={isMain(c.kind) ? "primary" : "outline"} size={isMain(c.kind) ? "lg" : "sm"} className="w-full" disabled={!dev || (state.finished && !["CARD", "FOUL"].includes(c.kind))}
                    onClick={() => {
                      if (c.kind === "FINISH") { open({ kind: "end", side }, { method: "Fall", finish: true }); return; }
                      void record({ kind: c.kind, side, value: c.value ?? null, studentId: scorer[side] || null });
                    }}>
                    {c.label}
                  </Button>
                ))}
                {controls.some((c) => c.kind === "CARD") && <Button variant="outline" size="sm" className="w-full" onClick={() => open({ kind: "card", side }, { colour: "YELLOW", player: scorer[side] })}>Card</Button>}
                {p.rules.substitutionsAllowed && <Button variant="outline" size="sm" className="w-full" icon={<ArrowLeftRight className="size-4" aria-hidden />} onClick={() => open({ kind: "sub", side }, {})}>Substitution{p.rules.substitutes != null && !p.rules.rollingSubstitutions ? ` (${subsUsed(side)}/${p.rules.substitutes})` : ""}</Button>}
              </div>
            ))}
          </div>
          {general.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {p.rules.model === "CRICKET" && (
                <div className="grid w-full gap-2 sm:grid-cols-2">
                  <Field id="cr-st" label={`On strike (${sideName(batting)})`}><Select {...fieldA11y("cr-st")} value={striker} onChange={(e) => setStriker(e.target.value)}><option value="">Not recorded</option>{p.players[batting].map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select></Field>
                  <Field id="cr-bw" label={`Bowling (${sideName(batting === "HOME" ? "AWAY" : "HOME")})`}><Select {...fieldA11y("cr-bw")} value={bowler} onChange={(e) => setBowler(e.target.value)}><option value="">Not recorded</option>{p.players[batting === "HOME" ? "AWAY" : "HOME"].map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select></Field>
                </div>
              )}
              {general.map((c) => <Button key={`${c.kind}-${c.label}`} variant="outline" size={p.rules.model === "CRICKET" && c.kind === "BALL" ? "lg" : "sm"} disabled={!dev || state.finished} onClick={() => {
                if (p.rules.model === "CRICKET" && c.kind === "BALL") {
                  if (c.wicket) { open({ kind: "wicket" }, { how: "Bowled" }); return; }
                  void record({ kind: "BALL", side: batting, value: c.value ?? null, extra: c.extra ?? null, wicket: null, studentId: striker || null, bowlerId: bowler || null });
                  return;
                }
                void record({ kind: c.kind, side: null, value: c.value ?? null, extra: c.extra ?? null, wicket: c.wicket ?? null });
              }}>{c.label}</Button>)}
            </div>
          )}
        </>
      )}

      {(playing || localOp === "PAUSED" || localOp === "SUSPENDED") && (
        <div className="flex flex-wrap gap-2">
          <Button variant="ghost" icon={<RotateCcw className="size-4" aria-hidden />} onClick={undoLast} disabled={!counted.length}>Undo last</Button>
          {playing && <Button variant="ghost" icon={<Pause className="size-4" aria-hidden />} onClick={() => open({ kind: "pause" }, { reason: "" })}>Pause</Button>}
          <Button variant="ghost" icon={<AlertOctagon className="size-4" aria-hidden />} onClick={() => open({ kind: "incident" }, { type: "INJURY", side: "", player: "", description: "", sensitive: true })}>Incident</Button>
          <Button variant="ghost" icon={<Square className="size-4" aria-hidden />} onClick={() => open({ kind: "suspend" }, { reason: "", reschedule: true })}>Suspend</Button>
          {playing && <Button className="ml-auto" icon={<Flag className="size-4" aria-hidden />} disabled={!state.finished} onClick={() => open({ kind: "end" }, { notes: "" })}>End match & submit</Button>}
        </div>
      )}
      {playing && !state.finished && <p className="text-small text-muted">“End match” becomes available when the result is decided under {p.rules.label} rules. For a walkover, forfeit or abandonment use the match page.</p>}
      {state.ignored.length > 0 && <p className="text-small text-muted">{state.ignored.length} action(s) didn&apos;t change the score: {state.ignored[state.ignored.length - 1].reason}.</p>}
      {closed && <p className="rounded-xl border border-border p-3 text-small">Status: <strong>{localOp === serverOp ? p.opLabel : "Completed on this device (uploading)"}</strong>. Review, approval, protests and corrections are on the <a className="font-semibold underline" href={p.matchHref}>match page</a>.</p>}

      {state.cricket && (
        <details className="rounded-xl border border-border p-3" open={state.finished}>
          <summary className="cursor-pointer text-small font-semibold">Scorecard</summary>
          <div className="mt-2"><CricketScorecard innings={state.cricket.innings} names={playerNames} teams={{ HOME: p.home, AWAY: p.away }} /></div>
        </details>
      )}

      {/* Timeline (newest first), with per-action upload state and corrections */}
      <details className="rounded-xl border border-border p-3 text-small" open={refused.length > 0}>
        <summary className="cursor-pointer font-semibold">Timeline ({events.length})</summary>
        <ol className="mt-2 max-h-72 space-y-1 overflow-auto">
          {[...events].reverse().map((e) => (
            <li key={e.id} className={cn("flex flex-wrap items-center gap-x-2", (!live(e) || e.reversesId) && "text-muted line-through decoration-1", (e.sync === "CONFLICT" || e.sync === "REQUIRES_REVIEW") && "text-danger-fg no-underline")}>
              <span>#{e.seq} {new Date(e.at).toLocaleTimeString("en-IN")}{e.clockMs != null ? ` · ${mmss(e.clockMs)}` : ""} · {e.reversesId ? `undo${e.reason ? ` (${e.reason})` : ""}` : e.kind.replace(/_/g, " ").toLowerCase()}{e.side ? ` ${sideName(e.side)}` : ""}{e.value != null && e.kind !== "POINT" ? ` ${e.value}` : ""}{e.extra ? ` ${e.extra}` : ""}{e.wicket ? " wicket" : ""}{e.studentId && e.side ? ` · ${pname(e.side, e.studentId)}` : ""}</span>
              <span className="text-muted">· {EVENT_SYNC[e.sync]}{e.conflictReason ? `: ${e.conflictReason}` : ""}</span>
              {live(e) && !e.reversesId && !closed && e.kind !== "NOTE" && !["MATCH_START", "MATCH_END"].includes(e.kind) && e.sync !== "CONFLICT" && e.sync !== "REQUIRES_REVIEW" && (
                <button type="button" className="underline" onClick={() => open({ kind: "correct", target: e }, { reason: "" })}>Correct</button>
              )}
            </li>
          ))}
        </ol>
      </details>

      {/* Dialogs */}
      <ConfirmDialog open={dialog?.kind === "pause"} onClose={() => setDialog(null)} title="Pause play" description="The clock stops. The reason is recorded and match staff are told." confirmLabel="Pause"
        onConfirm={async () => { const r = String(form.reason ?? "").trim(); if (r.length < 3) { toast.error("Give the reason"); return; } if (clock.running) await record({ kind: "CLOCK_STOP" }); await record({ kind: "INTERRUPTION", detail: r.slice(0, 120) }); setDialog(null); }}>
        <Field id="pz" label="Reason"><Select {...fieldA11y("pz")} value={String(form.reason ?? "")} onChange={(e) => set("reason", e.target.value)}><option value="">Choose…</option>{["Weather", "Injury", "Safety concern", "Venue issue", "Equipment failure", "Power outage", "Operational issue", "Official decision", "Other"].map((r) => <option key={r}>{r}</option>)}</Select></Field>
      </ConfirmDialog>
      <ConfirmDialog open={dialog?.kind === "suspend"} onClose={() => setDialog(null)} title="Suspend the match" tone="danger" description="Use when play can't continue. The score and every event are kept; with “reschedule”, the organiser gives it a new time in fixtures." confirmLabel="Suspend"
        onConfirm={async () => { const r = String(form.reason ?? "").trim(); if (r.length < 5) { toast.error("Describe why (at least 5 characters)"); return; } if (clock.running) await record({ kind: "CLOCK_STOP" }); await record({ kind: "SUSPEND", detail: r.slice(0, 120), value: form.reschedule ? 1 : 0 }); setDialog(null); }}>
        <div className="space-y-3"><Field id="sz" label="Reason"><Input {...fieldA11y("sz")} value={String(form.reason ?? "")} onChange={(e) => set("reason", e.target.value)} placeholder="e.g. Waterlogged pitch after heavy rain" /></Field><Checkbox id="sz-r" label="Needs a new date or time (reschedule)" checked={!!form.reschedule} onChange={(e) => set("reschedule", e.target.checked)} /></div>
      </ConfirmDialog>
      <ConfirmDialog open={dialog?.kind === "end"} onClose={() => setDialog(null)} title={form.finish ? "Win by finish" : "End the match and submit the result"} description={form.finish ? "Records how the bout was won." : `${p.home} ${state.home}–${state.away} ${p.away} (${state.summary}). It goes to the referee / organiser for review; it counts only once approved.`} confirmLabel={form.finish ? "Record" : "End match"}
        onConfirm={async () => { if (form.finish) { await record({ kind: "FINISH", side: dialog?.side ?? null, detail: String(form.method || "Finish").slice(0, 60) }); } else { if (clock.running) await record({ kind: "CLOCK_STOP" }); await record({ kind: "MATCH_END", detail: String(form.notes ?? "").slice(0, 200) || null }); } setDialog(null); }}>
        {form.finish ? <Field id="fm" label="Method"><Select {...fieldA11y("fm")} value={String(form.method ?? "Fall")} onChange={(e) => set("method", e.target.value)}>{["Fall", "KO", "Technical superiority", "Disqualification", "Injury", "Other"].map((r) => <option key={r}>{r}</option>)}</Select></Field>
          : <Field id="en" label="Referee notes (optional)"><Input {...fieldA11y("en")} value={String(form.notes ?? "")} onChange={(e) => set("notes", e.target.value)} placeholder="Incidents, protests noted…" /></Field>}
      </ConfirmDialog>
      <ConfirmDialog open={dialog?.kind === "card"} onClose={() => setDialog(null)} title={`Card · ${dialog?.side ? sideName(dialog.side) : ""}`} description="Also recorded as a disciplinary incident." confirmLabel="Record card"
        onConfirm={async () => { await record({ kind: "CARD", side: dialog?.side ?? null, detail: String(form.colour), studentId: String(form.player || "") || null }); setDialog(null); }}>
        <div className="space-y-3">
          <Field id="cc" label="Card"><Select {...fieldA11y("cc")} value={String(form.colour ?? "YELLOW")} onChange={(e) => set("colour", e.target.value)}><option value="YELLOW">Yellow</option><option value="RED">Red</option></Select></Field>
          {dialog?.side && p.players[dialog.side].length > 0 && <Field id="cp" label="Player"><Select {...fieldA11y("cp")} value={String(form.player ?? "")} onChange={(e) => set("player", e.target.value)}><option value="">Not recorded</option>{p.players[dialog.side].map((x) => <option key={x.id} value={x.id}>{x.shirt != null ? `#${x.shirt} ` : ""}{x.name}</option>)}</Select></Field>}
        </div>
      </ConfirmDialog>
      <ConfirmDialog open={dialog?.kind === "sub"} onClose={() => setDialog(null)} title={`Substitution · ${dialog?.side ? sideName(dialog.side) : ""}`} description={p.rules.rollingSubstitutions ? "Rolling substitutions: players may come back on." : p.rules.substitutes != null ? `At most ${p.rules.substitutes} substitutions; players who come off can't return.` : "Players who come off can't return."} confirmLabel="Record substitution"
        onConfirm={async () => { const side = dialog?.side; if (!side || !form.out || !form.in) { toast.error("Choose both players"); return; } await record({ kind: "SUBSTITUTION", side, detail: JSON.stringify({ out: form.out, in: form.in, kind: "REGULAR" }) }); setDialog(null); }}>
        {dialog?.side && (
          <div className="space-y-3">
            {!p.players[dialog.side].length && <p className="text-small text-warning-fg">No approved team sheet: substitutions can&apos;t be checked. Record them on paper.</p>}
            <Field id="so" label="Going off"><Select {...fieldA11y("so")} value={String(form.out ?? "")} onChange={(e) => set("out", e.target.value)}><option value="">Choose…</option>{[...onField.field[dialog.side]].map((id) => <option key={id} value={id}>{pname(dialog.side!, id)}</option>)}</Select></Field>
            <Field id="si" label="Coming on"><Select {...fieldA11y("si")} value={String(form.in ?? "")} onChange={(e) => set("in", e.target.value)}><option value="">Choose…</option>{p.players[dialog.side].filter((x) => !onField.field[dialog.side!].has(x.id) && (p.rules.rollingSubstitutions || !onField.off[dialog.side!].has(x.id))).map((x) => <option key={x.id} value={x.id}>{x.shirt != null ? `#${x.shirt} ` : ""}{x.name}</option>)}</Select></Field>
          </div>
        )}
      </ConfirmDialog>
      <ConfirmDialog open={dialog?.kind === "incident"} onClose={() => setDialog(null)} title="Record an incident" description="Saved with the match time. Injury, safety and disciplinary details are visible to match staff only." confirmLabel="Record incident"
        onConfirm={async () => { const d = String(form.description ?? "").trim(); if (d.length < 3) { toast.error("Describe what happened"); return; } const side = (form.side || null) as Side | null; await record({ kind: "INCIDENT", side, studentId: String(form.player || "") || null, detail: JSON.stringify({ type: form.type, description: d.slice(0, 180), sensitive: !!form.sensitive }) }); setDialog(null); }}>
        <div className="space-y-3">
          <Field id="it" label="Type"><Select {...fieldA11y("it")} value={String(form.type ?? "INJURY")} onChange={(e) => set("type", e.target.value)}>{INCIDENTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></Field>
          <Field id="is" label="Team / side"><Select {...fieldA11y("is")} value={String(form.side ?? "")} onChange={(e) => { set("side", e.target.value); set("player", ""); }}><option value="">Not specific</option><option value="HOME">{p.home}</option><option value="AWAY">{p.away}</option></Select></Field>
          {form.side && p.players[form.side as Side].length > 0 && <Field id="ip" label="Player"><Select {...fieldA11y("ip")} value={String(form.player ?? "")} onChange={(e) => set("player", e.target.value)}><option value="">Not specific</option>{p.players[form.side as Side].map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select></Field>}
          <Field id="id" label="What happened"><Input {...fieldA11y("id")} value={String(form.description ?? "")} onChange={(e) => set("description", e.target.value)} /></Field>
          <Checkbox id="isn" label="Sensitive (match staff only)" checked={!!form.sensitive} onChange={(e) => set("sensitive", e.target.checked)} />
        </div>
      </ConfirmDialog>
      <ConfirmDialog open={dialog?.kind === "wicket"} onClose={() => setDialog(null)} title="Wicket" tone="danger" description={striker ? `${playerNames[striker] ?? "The striker"} is out.` : "The striker isn't selected: the wicket counts for the team but not in the batting card."} confirmLabel="Record wicket"
        onConfirm={async () => { await record({ kind: "BALL", side: batting, value: 0, wicket: true, detail: String(form.how || "Out"), studentId: striker || null, bowlerId: bowler || null }); setStriker(""); setDialog(null); }}>
        <Field id="wk" label="How out"><Select {...fieldA11y("wk")} value={String(form.how ?? "Bowled")} onChange={(e) => set("how", e.target.value)}>{["Bowled", "Caught", "LBW", "Run out", "Stumped", "Hit wicket", "Retired out", "Other"].map((r) => <option key={r}>{r}</option>)}</Select></Field>
      </ConfirmDialog>
      <ConfirmDialog open={dialog?.kind === "correct"} onClose={() => setDialog(null)} title="Correct an action" description={dialog?.target ? `Undo “${dialog.target.kind.toLowerCase()}${dialog.target.side ? ` ${sideName(dialog.target.side)}` : ""}” recorded at ${new Date(dialog.target.at).toLocaleTimeString("en-IN")}. The original stays in the record; the score is recalculated. Record the right action afterwards if needed.` : ""} confirmLabel="Undo this action"
        onConfirm={async () => { const r = String(form.reason ?? "").trim(); if (r.length < 3) { toast.error("Give the reason"); return; } if (dialog?.target) await record({ kind: "NOTE", side: null, reversesId: dialog.target.id, detail: `Correction of ${dialog.target.kind}`, reason: r.slice(0, 200) }); setDialog(null); }}>
        <Field id="cr" label="Reason"><Select {...fieldA11y("cr")} value={String(form.reason ?? "")} onChange={(e) => set("reason", e.target.value)}><option value="">Choose…</option>{["Entered twice", "Wrong team", "Wrong player", "Wrong event type", "Wrong value", "Recorded at the wrong time", "Official's decision reversed"].map((r) => <option key={r}>{r}</option>)}</Select></Field>
      </ConfirmDialog>
    </div>
  );
}

"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, CloudOff, Flag, Loader2, Pause, Play, RefreshCw, RotateCcw, TriangleAlert, Wifi } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Field, Input, fieldA11y } from "@/components/ui/field";
import { useToast } from "@/components/ui/toast";
import { api } from "@/lib/client-api";
import { cn } from "@/lib/utils";
import { clockOf, controlsFor, replay, type Rules, type ScoreEventInput, type Side } from "@/lib/sport-rules";
import { addEvent, randomId, deviceId as getDeviceId, eventsFor, markConflicts, markSynced, mergeServerEvents, nextSeq, saveSnapshot, loadSnapshot, type StoredEvent } from "@/lib/offline-store";

export type ServerEvent = ScoreEventInput & { seq: number; at: string; deviceId: string };
type Props = {
  matchId: string;
  home: string;
  away: string;
  homeShort: string;
  awayShort: string;
  rules: Rules;
  serverEvents: ServerEvent[];
  status: string;
  resultStatus: string;
  primaryDeviceId: string | null;
  canConfirm: boolean;
};

type SyncState = "ONLINE" | "OFFLINE" | "SYNCING" | "SYNC_FAILED" | "PENDING_SYNC";
const SYNC_LABEL: Record<SyncState, string> = { ONLINE: "Online · all saved", OFFLINE: "Offline · saving on this phone", SYNCING: "Syncing…", SYNC_FAILED: "Sync failed · will retry", PENDING_SYNC: "Pending sync" };

/**
 * Sport-specific phone scorer. Every action is written to this device (IndexedDB) before anything else, then uploaded.
 * The score shown is replayed from the events with the same engine the server uses, so it is identical online and
 * offline. Undo adds a reversal; nothing is erased. Only the match's primary device may score.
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
  const [submitOpen, setSubmitOpen] = useState(false);
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [disputeOpen, setDisputeOpen] = useState(false);
  const [dispute, setDispute] = useState({ by: "", reason: "" });
  const syncing = useRef(false);
  const retry = useRef<ReturnType<typeof setTimeout> | null>(null);
  const finished = p.status === "COMPLETED" || p.status === "WALKOVER";

  const reload = useCallback(async () => setEvents(await eventsFor(p.matchId)), [p.matchId]);

  // Start-up: device id, merge what the server already has, restore anything not yet uploaded.
  useEffect(() => {
    (async () => {
      try {
        const id = await getDeviceId();
        setDev(id);
        await mergeServerEvents(p.matchId, p.serverEvents);
        const snap = await loadSnapshot(p.matchId);
        setLastSync(snap?.lastSyncAt ?? null);
        await reload();
      } catch (e) {
        setStorageError((e as Error).message);
      }
    })();
  }, [p.matchId, p.serverEvents, reload]);

  const pending = events.filter((e) => e.sync === "PENDING");
  const conflicts = events.filter((e) => e.sync === "CONFLICT");
  const state = useMemo(() => replay(p.rules, events.filter((e) => e.sync !== "CONFLICT")), [p.rules, events]);
  const otherDevice = !!(p.primaryDeviceId && dev && p.primaryDeviceId !== dev);
  // Match clock (timed sports): re-render every second while it runs.
  const timed = p.rules.model === "PERIODS" || p.rules.model === "BOUT";
  const [, setTick] = useState(0);
  const clock = clockOf(events.filter((e) => e.sync !== "CONFLICT"));
  useEffect(() => {
    if (!clock.running) return;
    const t = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [clock.running]);
  const mmss = (ms: number) => `${String(Math.floor(ms / 60000)).padStart(2, "0")}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, "0")}`;
  const periodMs = ((state.phase === "EXTRA" ? p.rules.extraMinutes : p.rules.periodMinutes) ?? 0) * 60000;

  const doSync = useCallback(async () => {
    if (syncing.current || !dev) return;
    const queue = (await eventsFor(p.matchId)).filter((e) => e.sync === "PENDING");
    if (!queue.length) { setSync(navigator.onLine ? "ONLINE" : "OFFLINE"); return; }
    if (!navigator.onLine) { setSync("OFFLINE"); return; }
    syncing.current = true;
    setSync("SYNCING");
    const r = await api<{ accepted: string[]; duplicates: string[]; conflicts: Array<{ id: string; reason: string }>; serverTime: string }>(`/api/score/${p.matchId}`, {
      body: { kind: "sync", deviceId: dev, events: queue.map((e) => ({ id: e.id, seq: e.seq, kind: e.kind, side: e.side ?? null, value: e.value ?? null, extra: e.extra ?? null, wicket: e.wicket ?? null, detail: e.detail ?? null, reversesId: e.reversesId ?? null, at: e.at })) },
    });
    syncing.current = false;
    if (!r.ok) {
      // Never pretend it worked: the events stay PENDING on this phone and we retry.
      setSync(navigator.onLine ? "SYNC_FAILED" : "OFFLINE");
      if (r.status === 403 || r.status === 409) toast.error("Not uploaded", r.error);
      if (retry.current) clearTimeout(retry.current);
      retry.current = setTimeout(() => void doSync(), 8000);
      return;
    }
    await markSynced([...r.data.accepted, ...r.data.duplicates]);
    if (r.data.conflicts.length) {
      await markConflicts(r.data.conflicts);
      toast.error("Some actions weren't accepted", r.data.conflicts[0].reason);
    }
    setLastSync(r.data.serverTime);
    await saveSnapshot(p.matchId, null, r.data.serverTime);
    await reload();
    setSync("ONLINE");
  }, [dev, p.matchId, reload, toast]);

  // Sync when the network returns, on a timer, and when the page becomes visible again.
  useEffect(() => {
    const on = () => void doSync();
    const off = () => setSync("OFFLINE");
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    document.addEventListener("visibilitychange", on);
    const t = setInterval(on, 15000);
    if (!navigator.onLine) setSync("OFFLINE");
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
      document.removeEventListener("visibilitychange", on);
      clearInterval(t);
      if (retry.current) clearTimeout(retry.current);
    };
  }, [doSync]);
  const shownSync: SyncState = sync === "ONLINE" && pending.length ? "PENDING_SYNC" : sync;

  async function record(e: Omit<ScoreEventInput, "id">) {
    if (!dev || finished) return;
    try {
      const ev: StoredEvent = { ...e, id: `ev_${randomId()}`, matchId: p.matchId, seq: await nextSeq(), at: new Date().toISOString(), deviceId: dev, sync: "PENDING" };
      await addEvent(ev); // saved on the phone before anything else
      await reload();
      void doSync();
    } catch (err) {
      setStorageError((err as Error).message);
    }
  }

  function undo() {
    const reversed = new Set(events.filter((e) => e.reversesId).map((e) => e.reversesId));
    const last = [...events].reverse().find((e) => !e.reversesId && !reversed.has(e.id) && e.kind !== "NOTE" && e.sync !== "CONFLICT");
    if (!last) return;
    void record({ kind: "NOTE", side: null, reversesId: last.id, detail: `Undo ${last.kind}` });
  }

  async function act(body: Record<string, unknown>, success: string) {
    setBusy(true);
    const r = await api(`/api/score/${p.matchId}`, { body });
    setBusy(false);
    if (!r.ok) { toast.error("Not done", r.error); return false; }
    toast.success(success);
    router.refresh();
    return true;
  }

  const sideName = (s: Side) => (s === "HOME" ? p.home : p.away);
  const perSide = controls.filter((c) => c.perSide);
  const general = controls.filter((c) => !c.perSide);
  const canSubmit = state.finished && !pending.length && !conflicts.length && !finished;
  const isMain = (k: string) => k === "POINT" || k === "SCORE" || k === "GAME_RESULT";

  return (
    <div className="space-y-4">
      {/* Connection / sync status: always truthful */}
      <div className={cn("flex flex-wrap items-center gap-2 rounded-xl border p-3 text-small", shownSync === "ONLINE" ? "border-success/40 bg-success-bg" : shownSync === "SYNC_FAILED" ? "border-danger/40 bg-danger-bg" : "border-warning/40 bg-warning-bg")} role="status" aria-live="polite">
        {shownSync === "OFFLINE" ? <CloudOff className="size-4" aria-hidden /> : shownSync === "SYNCING" ? <Loader2 className="size-4 animate-spin" aria-hidden /> : shownSync === "SYNC_FAILED" ? <TriangleAlert className="size-4" aria-hidden /> : <Wifi className="size-4" aria-hidden />}
        <span className="font-semibold">{SYNC_LABEL[shownSync]}</span>
        <span className="text-muted">· {pending.length} waiting to upload · last sync {lastSync ? new Date(lastSync).toLocaleTimeString("en-IN") : "never"}</span>
        <Button size="sm" variant="outline" className="ml-auto" icon={<RefreshCw className="size-4" aria-hidden />} onClick={() => void doSync()} disabled={!pending.length}>
          Sync now
        </Button>
      </div>
      {storageError && <p className="rounded-lg bg-danger-bg p-3 text-small text-danger-fg">{storageError} Score on paper and enter it later.</p>}
      {otherDevice && !finished && (
        <p className="rounded-lg bg-warning-bg p-3 text-small text-warning-fg">Another device is the scoring device for this match. Your actions are kept on this phone but won&apos;t be accepted until the organiser hands scoring over to this device ({dev?.slice(0, 12)}).</p>
      )}
      {conflicts.length > 0 && (
        <div className="rounded-lg bg-danger-bg p-3 text-small text-danger-fg">
          {conflicts.length} action(s) were refused by the server and are not counted: {conflicts[0].conflictReason}
        </div>
      )}

      {/* Scoreboard */}
      <div className="rounded-2xl bg-stage p-4 text-stage-fg">
        <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 text-center">
          <p className="truncate font-heading text-lg font-black">{p.homeShort}</p>
          <p className="font-heading text-5xl font-black tabular-nums">{state.home}–{state.away}</p>
          <p className="truncate font-heading text-lg font-black">{p.awayShort}</p>
        </div>
        <p className="mt-2 text-center text-small text-stage-muted">
          {p.rules.label} · {state.summary || "Not started"}
          {state.phase === "EXTRA" ? " · extra time" : state.phase === "SHOOTOUT" ? " · shoot-out" : ""}
          {state.interrupted ? " · interrupted" : ""}
        </p>
        {timed && (
          <div className="mt-3 flex items-center justify-center gap-3">
            <span className={cn("font-mono text-3xl font-bold tabular-nums", periodMs && clock.elapsedMs >= periodMs ? "text-volt" : "")}>{mmss(clock.elapsedMs)}</span>
            {periodMs > 0 && <span className="text-small text-stage-muted">/ {mmss(periodMs)} · {state.phase === "EXTRA" ? "extra time" : `period ${state.current + 1}`}</span>}
            {!finished && !state.finished && (
              <Button size="sm" variant="stageOutline" onClick={() => void record({ kind: clock.running ? "CLOCK_STOP" : "CLOCK_START" })}>
                {clock.running ? "Stop clock" : "Start clock"}
              </Button>
            )}
          </div>
        )}
        {state.fouls.home + state.fouls.away + state.timeouts.home + state.timeouts.away > 0 && (
          <p className="mt-1 text-center text-small text-stage-muted">Fouls {state.fouls.home}–{state.fouls.away} · Timeouts {state.timeouts.home}–{state.timeouts.away}</p>
        )}
        {state.finished && <p className="mt-2 text-center font-semibold text-volt">Decided: {state.winner === "DRAW" ? "draw" : `${sideName(state.winner as Side)} win`}{state.method ? ` (${state.method})` : ""}</p>}
      </div>

      {finished ? (
        <div className="space-y-3 rounded-xl border border-border p-4">
          <p className="font-semibold">Result {p.resultStatus === "PENDING_CONFIRMATION" ? "submitted · awaiting the referee's confirmation" : p.resultStatus === "DISPUTED" ? "disputed · hidden from the public until resolved" : p.resultStatus === "UNDER_REVIEW" ? "under review" : "confirmed"}</p>
          <div className="flex flex-wrap gap-2">
            {p.canConfirm && ["PENDING_CONFIRMATION", "UNDER_REVIEW", "CORRECTED"].includes(p.resultStatus) && (
              <Button loading={busy} icon={<CheckCircle2 className="size-4" aria-hidden />} onClick={() => void act({ kind: "confirm" }, "Result confirmed")}>Confirm result</Button>
            )}
            {p.canConfirm && ["PENDING_CONFIRMATION", "CONFIRMED", "CORRECTED"].includes(p.resultStatus) && (
              <Button variant="outline" onClick={() => setDisputeOpen(true)}>Record a protest</Button>
            )}
          </div>
        </div>
      ) : p.rules.model === "MARKS" ? (
        <p className="rounded-lg bg-surface-2 p-3 text-small">This event is decided by times or distances. Enter marks and placings from the event&apos;s results page.</p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3">
            {(["HOME", "AWAY"] as const).map((side) => (
              <div key={side} className="space-y-2 rounded-xl border border-border p-3">
                <p className="truncate text-center font-semibold">{sideName(side)}</p>
                {perSide.map((c) => (
                  <Button
                    key={`${c.kind}-${c.label}`}
                    variant={isMain(c.kind) ? "primary" : "outline"}
                    size={isMain(c.kind) ? "lg" : "sm"}
                    className="w-full"
                    disabled={!dev || (state.finished && c.kind !== "CARD")}
                    onClick={() => {
                      const detail = c.kind === "FINISH" ? window.prompt("How was the bout won? (e.g. Fall, KO, Disqualification)", "Fall") : c.kind === "CARD" ? (window.confirm("Red card? (OK = red, Cancel = yellow)") ? "RED" : "YELLOW") : null;
                      if (c.kind === "FINISH" && !detail) return;
                      void record({ kind: c.kind, side, value: c.value ?? null, detail });
                    }}
                  >
                    {c.label}
                  </Button>
                ))}
              </div>
            ))}
          </div>
          {general.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {general.map((c) => (
                <Button key={`${c.kind}-${c.label}`} variant="outline" size="sm" disabled={!dev || state.finished} onClick={() => void record({ kind: c.kind, side: null, value: c.value ?? null, extra: c.extra ?? null, wicket: c.wicket ?? null })}>
                  {c.label}
                </Button>
              ))}
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <Button variant="ghost" icon={<RotateCcw className="size-4" aria-hidden />} onClick={undo} disabled={!events.length}>Undo last</Button>
            {state.interrupted ? (
              <Button variant="ghost" icon={<Play className="size-4" aria-hidden />} onClick={() => void record({ kind: "RESUME" })}>Resume</Button>
            ) : (
              <Button variant="ghost" icon={<Pause className="size-4" aria-hidden />} onClick={() => { const why = window.prompt("Why is play interrupted? (weather, injury, technical…)"); if (why) void record({ kind: "INTERRUPTION", detail: why.slice(0, 120) }); }}>Interruption</Button>
            )}
            <Button className="ml-auto" icon={<Flag className="size-4" aria-hidden />} disabled={!canSubmit} onClick={() => setSubmitOpen(true)}>Submit result</Button>
          </div>
          {!canSubmit && state.finished && (pending.length > 0 || conflicts.length > 0) && <p className="text-small text-muted">Upload every action before submitting (get signal, then Sync now).</p>}
          {state.ignored.length > 0 && <p className="text-small text-muted">{state.ignored.length} action(s) didn&apos;t change the score: {state.ignored[state.ignored.length - 1].reason}.</p>}
        </>
      )}

      {/* Event log (newest first) */}
      <details className="rounded-xl border border-border p-3 text-small">
        <summary className="cursor-pointer font-semibold">Event log ({events.length})</summary>
        <ol className="mt-2 max-h-64 space-y-1 overflow-auto">
          {[...events].reverse().map((e) => (
            <li key={e.id} className={cn(e.reversesId && "text-muted", e.sync === "CONFLICT" && "text-danger-fg")}>
              #{e.seq} {new Date(e.at).toLocaleTimeString("en-IN")} · {e.reversesId ? "undo" : e.kind}
              {e.side ? ` ${sideName(e.side)}` : ""}
              {e.value != null && e.kind !== "POINT" ? ` ${e.value}` : ""}
              {e.extra ? ` ${e.extra}` : ""}
              {e.wicket ? " wicket" : ""}
              {e.detail ? ` (${e.detail})` : ""} · {e.sync === "SYNCED" ? "uploaded" : e.sync === "PENDING" ? "on phone" : "refused"}
            </li>
          ))}
        </ol>
      </details>

      <ConfirmDialog
        open={submitOpen}
        onClose={() => setSubmitOpen(false)}
        title="Submit this result?"
        description={`${p.home} ${state.home}–${state.away} ${p.away} (${state.summary}). The referee then confirms it; until then it is shown as awaiting confirmation.`}
        confirmLabel="Submit result"
        loading={busy}
        onConfirm={async () => {
          if (await act({ kind: "submit", notes }, "Result submitted")) setSubmitOpen(false);
        }}
      >
        <Field id="ref-notes" label="Referee notes (optional)">
          <Input {...fieldA11y("ref-notes")} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Injuries, incidents, protests noted…" />
        </Field>
      </ConfirmDialog>
      <ConfirmDialog
        open={disputeOpen}
        onClose={() => setDisputeOpen(false)}
        title="Record a protest"
        description="The result is hidden from public pages and standings until the organiser resolves the protest."
        confirmLabel="Record protest"
        tone="danger"
        loading={busy}
        onConfirm={async () => {
          if (await act({ kind: "dispute", raisedBy: dispute.by, reason: dispute.reason }, "Protest recorded")) setDisputeOpen(false);
        }}
      >
        <div className="space-y-3">
          <Field id="dp-by" label="Raised by">
            <Input {...fieldA11y("dp-by")} value={dispute.by} onChange={(e) => setDispute({ ...dispute, by: e.target.value })} placeholder="Team or official" />
          </Field>
          <Field id="dp-reason" label="Reason">
            <Input {...fieldA11y("dp-reason")} value={dispute.reason} onChange={(e) => setDispute({ ...dispute, reason: e.target.value })} placeholder="What is being protested" />
          </Field>
        </div>
      </ConfirmDialog>
    </div>
  );
}

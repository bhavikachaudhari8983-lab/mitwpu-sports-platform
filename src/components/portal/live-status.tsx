"use client";

import { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import type { LiveState } from "./use-live";

const LABEL: Record<LiveState, string> = { live: "Live updates on", polling: "Updating every 10 seconds", reconnecting: "Reconnecting…", offline: "You're offline", ended: "Not live" };

/** Connection state, last update, a stale warning, and a manual refresh button. */
export function LiveStatus({ state, updatedAt, onRefresh }: { state: LiveState; updatedAt: number; onRefresh: () => void }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 5000); return () => clearInterval(t); }, []);
  const age = Math.round((now - updatedAt) / 1000);
  const stale = state !== "live" && age > 30;
  return (
    <div role="status" aria-live="polite" className={`flex flex-wrap items-center gap-2 rounded-xl border px-3 py-2 text-small ${stale || state === "offline" ? "border-warning/50 bg-warning-bg" : "border-border"}`}>
      <span className={`inline-block size-2 rounded-full ${state === "live" ? "animate-pulse bg-danger" : state === "polling" ? "bg-info" : "bg-muted"}`} aria-hidden />
      <span className="font-semibold">{LABEL[state]}</span>
      <span className="text-muted">· last updated {age < 5 ? "just now" : `${age} s ago`}</span>
      {(stale || state === "offline") && <span className="text-warning-fg">The scores shown may not be current.</span>}
      <button type="button" onClick={onRefresh} className="ml-auto inline-flex items-center gap-1 rounded-lg border border-border px-2 py-1 font-semibold"><RefreshCw className="size-3.5" aria-hidden />Refresh</button>
    </div>
  );
}

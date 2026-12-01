"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export type LiveState = "live" | "polling" | "reconnecting" | "offline" | "ended";

/**
 * Follows public live data: Server-Sent Events first; if the stream fails, polls the JSON endpoint every 10 s; a manual
 * refresh is always available. Exposes when the data was last confirmed, so the page can say a score may be stale.
 */
export function useLive<T>(initial: T, urls: { stream: string; poll: string }, enabled = true) {
  const [data, setData] = useState<T>(initial);
  const [state, setState] = useState<LiveState>(enabled ? "reconnecting" : "ended");
  const [updatedAt, setUpdatedAt] = useState<number>(Date.now());
  const pollTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const es = useRef<EventSource | null>(null);
  const failures = useRef(0);

  const refresh = useCallback(async () => {
    try {
      const r = await fetch(urls.poll, { cache: "no-store" });
      if (r.status === 404) { setState("ended"); return; }
      if (!r.ok) throw new Error(String(r.status));
      setData((await r.json()) as T);
      setUpdatedAt(Date.now());
      if (state === "offline") setState("polling");
    } catch {
      setState(navigator.onLine ? "polling" : "offline");
    }
  }, [urls.poll, state]);

  useEffect(() => {
    if (!enabled) return;
    const startPolling = () => {
      if (pollTimer.current) return;
      setState("polling");
      pollTimer.current = setInterval(() => void refresh(), 10_000);
    };
    const connect = () => {
      if (typeof EventSource === "undefined") return startPolling();
      const src = new EventSource(urls.stream);
      es.current = src;
      src.onopen = () => { failures.current = 0; setState("live"); if (pollTimer.current) { clearInterval(pollTimer.current); pollTimer.current = null; } };
      src.onmessage = (e) => { try { setData(JSON.parse(e.data) as T); setUpdatedAt(Date.now()); setState("live"); } catch { /* ignore a bad frame */ } };
      src.addEventListener("end", () => { src.close(); setState("ended"); });
      src.addEventListener("reconnect", () => { src.close(); setTimeout(connect, 500); });
      src.onerror = () => {
        failures.current++;
        setState(navigator.onLine ? "reconnecting" : "offline");
        if (failures.current >= 3) { src.close(); startPolling(); }
      };
    };
    connect();
    const online = () => { setState("reconnecting"); void refresh(); };
    const offline = () => setState("offline");
    window.addEventListener("online", online);
    window.addEventListener("offline", offline);
    return () => {
      es.current?.close();
      if (pollTimer.current) clearInterval(pollTimer.current);
      pollTimer.current = null;
      window.removeEventListener("online", online);
      window.removeEventListener("offline", offline);
    };
  }, [enabled, urls.stream, refresh]);

  return { data, state, updatedAt, refresh };
}

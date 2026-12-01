"use client";

import { useEffect, useState } from "react";
import type { PublicMatchDetail } from "@/lib/public-portal";
import { LiveStatus } from "./live-status";
import { useLive } from "./use-live";
import { cn } from "@/lib/utils";

const mmss = (ms: number) => `${String(Math.floor(ms / 60000)).padStart(2, "0")}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, "0")}`;
const KIND: Record<string, string> = { SCORE: "Score", POINT: "Point", GAME_RESULT: "Game", PERIOD_END: "End of period", SHOOTOUT: "Shoot-out", INNINGS_END: "End of innings", BALL: "Ball", FINISH: "Win by finish", MATCH_START: "Kick-off / start", MATCH_END: "Full time" };

/** Public scoreboard for one match: score, period / set / innings, a locally ticking clock, and the scoring timeline. */
export function MatchLive({ initial }: { initial: PublicMatchDetail }) {
  const { data, state, updatedAt, refresh } = useLive<PublicMatchDetail>(initial, { stream: `/api/public/matches/${initial.m.id}/stream`, poll: `/api/public/matches/${initial.m.id}` }, initial.m.live || ["READY", "SCHEDULED", "CHECK_IN_OPEN", "AWAITING_TEAM_SHEETS", "AWAITING_OFFICIALS"].includes(initial.m.opStatus));
  const m = data.m;
  // The first render (server and browser alike) shows the clock as of the snapshot, so hydration matches; it starts
  // ticking from the browser's own time once mounted.
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => { setNow(Date.now()); if (!m.clock?.running) return; const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, [m.clock?.running]);
  const clockMs = m.clock ? m.clock.elapsedMs + (m.clock.running && now != null ? Math.max(0, now - new Date(m.clock.asOf).getTime()) : 0) : null;
  const sideName = (s: string | null) => (s === "HOME" ? m.home : s === "AWAY" ? m.away : "");
  return (
    <div className="space-y-6">
      {(m.live || state !== "ended") && <LiveStatus state={state} updatedAt={updatedAt} onRefresh={() => void refresh()} />}
      <div className="rounded-2xl bg-stage p-5 text-stage-fg sm:p-8" aria-live="polite">
        <p className="text-center text-small font-bold tracking-wide text-stage-muted uppercase">{m.live ? "● " : ""}{m.status}{m.score?.provisional ? " · provisional" : ""}</p>
        <div className="mt-3 grid grid-cols-[1fr_auto_1fr] items-center gap-3 text-center sm:gap-6">
          <p className={cn("break-words font-heading text-xl sm:text-3xl", m.winner === "HOME" ? "font-black" : "font-bold")}>{m.home}<span className="block text-small font-normal text-stage-muted">{m.homeInst}</span></p>
          <p className="font-heading text-5xl font-black tabular-nums sm:text-7xl" aria-label={m.score ? `Score ${m.score.home} to ${m.score.away}` : "No score yet"}>{m.score ? `${m.score.home}–${m.score.away}` : m.underReview ? "—" : "vs"}</p>
          <p className={cn("break-words font-heading text-xl sm:text-3xl", m.winner === "AWAY" ? "font-black" : "font-bold")}>{m.away}<span className="block text-small font-normal text-stage-muted">{m.awayInst}</span></p>
        </div>
        {m.score?.tiebreak && <p className="mt-1 text-center text-stage-muted">Tie-break {m.score.tiebreak}</p>}
        {m.summary && <p className="mt-2 text-center text-stage-muted">{m.summary}</p>}
        {clockMs != null && <p className="mt-3 text-center font-mono text-3xl font-bold tabular-nums">{mmss(clockMs)}{!m.clock?.running ? <span className="ml-2 text-small font-normal text-stage-muted">clock stopped</span> : null}</p>}
        {m.live && m.model !== "CRICKET" && <p className="mt-1 text-center text-small text-stage-muted">{m.model === "SETS" ? `Set ${m.current + 1}` : m.model === "GAMES" ? `Game ${m.current + 1}` : m.phase === "EXTRA" ? "Extra time" : m.phase === "SHOOTOUT" ? "Shoot-out" : `${m.model === "BOUT" ? "Round" : "Period"} ${m.current + 1}`}</p>}
        {m.underReview && <p className="mt-2 text-center text-volt">The result is under review; the score will be shown once it is resolved.</p>}
        {m.statusReason && <p className="mt-2 text-center text-volt">{m.statusReason}</p>}
      </div>

      {m.parts.length > 1 && m.model !== "CRICKET" && (
        <div className="overflow-x-auto"><table className="table-fluid mx-auto text-center text-small"><caption className="sr-only">Score by {m.model === "SETS" ? "set" : "period"}</caption>
          <thead><tr><th className="p-2 text-left" scope="col"></th>{m.parts.map((_, i) => <th key={i} scope="col" className="p-2">{m.model === "SETS" ? `Set ${i + 1}` : m.model === "GAMES" ? `G${i + 1}` : `P${i + 1}`}</th>)}</tr></thead>
          <tbody>{(["home", "away"] as const).map((k) => <tr key={k}><th scope="row" className="p-2 text-left">{k === "home" ? m.home : m.away}</th>{m.parts.map((p, i) => <td key={i} className={cn("p-2 tabular-nums", p.winner === (k === "home" ? "HOME" : "AWAY") && "font-bold")}>{p[k]}</td>)}</tr>)}</tbody>
        </table></div>
      )}

      {m.cricket && (
        <div className="space-y-3">{m.cricket.map((inn, i) => (
          <div key={i} className="rounded-xl border border-border p-3 text-small">
            <p className="font-semibold">Innings {i + 1}: {sideName(inn.batting)} {inn.runs}/{inn.wickets} ({inn.overs} ov) · extras {inn.extras}</p>
            {inn.batters.length > 0 && <ul className="mt-1 grid gap-1 sm:grid-cols-2">{inn.batters.map((b, j) => <li key={j}>{b.name} {b.runs} ({b.balls}){b.out ? ` · ${b.how ?? "out"}` : " · not out"}</li>)}</ul>}
            {inn.bowlers.length > 0 && <p className="mt-1 text-muted">Bowling: {inn.bowlers.map((w) => `${w.name} ${Math.floor(w.balls / 6)}.${w.balls % 6}-${w.runs}-${w.wickets}`).join(" · ")}</p>}
          </div>
        ))}</div>
      )}

      {m.timeline.length > 0 && (
        <section className="space-y-2"><h2 className="text-lg font-bold">Match events</h2>
          <ol className="space-y-1 text-small">{[...m.timeline].reverse().map((e, i) => (
            <li key={i} className="flex gap-3"><span className="w-12 shrink-0 font-mono text-muted">{e.clockMs != null ? mmss(e.clockMs) : new Date(e.at).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" })}</span>
              <span>{e.kind === "BALL" ? (e.wicket ? `Wicket${e.how ? ` (${e.how})` : ""}` : `${e.value === 6 ? "Six" : "Four"}`) : KIND[e.kind] ?? e.kind}{e.kind === "SCORE" && e.value && e.value > 1 ? ` +${e.value}` : ""}{e.side ? ` · ${sideName(e.side)}` : ""}{e.player ? ` · ${e.player}` : ""}</span></li>
          ))}</ol>
        </section>
      )}
    </div>
  );
}

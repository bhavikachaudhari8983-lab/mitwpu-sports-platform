import Link from "next/link";
import { CalendarClock, ChevronRight, MapPin } from "lucide-react";
import type { PublicMatchRow } from "@/lib/public-portal";
import { cn } from "@/lib/utils";

const time = (d: Date | null) => (d ? d.toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" }) : "TBA");
const day = (d: Date | null) => (d ? d.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short" }) : "");
const CHANGE: Record<string, string> = { RESCHEDULED: "Time changed", COURT_CHANGED: "Venue changed", POSTPONED: "Postponed", CANCELLED: "Cancelled", REINSTATED: "Reinstated" };

function Side({ name, inst, known, score, won, lost }: { name: string; inst: string; known: boolean; score: number | null; won: boolean; lost: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <p className={cn("min-w-0 break-words leading-snug", won ? "font-bold text-fg" : lost ? "font-medium text-muted" : "font-semibold", !known && "italic font-normal text-muted")}>
        {name}{inst && <span className="block text-xs font-normal text-muted not-italic sm:ml-1.5 sm:inline sm:text-small">{inst}</span>}
      </p>
      {score != null && <span className={cn("shrink-0 font-mono text-lg tabular-nums", won ? "font-bold" : "text-muted")}>{score}</span>}
    </div>
  );
}

/** One public fixture as a compact card: time and status, the event, each side with its score, the venue. */
export function PublicMatchRowView({ m, showDay = false, showEvent = true }: { m: PublicMatchRow; showDay?: boolean; showEvent?: boolean }) {
  const cancelled = m.opStatus === "CANCELLED";
  const done = m.score != null && !m.live;
  return (
    <li>
      <Link href={`/matches/${m.id}`} className={cn("group grid grid-cols-[5.25rem_1fr_auto] items-center gap-3 rounded-xl border bg-surface p-3 shadow-card transition-colors hover:border-border-strong focus-visible:outline-2 sm:grid-cols-[6rem_1fr_auto] sm:gap-4 sm:p-4", m.live ? "border-danger/40" : "border-border")}>
        <div className="text-center">
          <p className="font-mono text-sm font-bold whitespace-nowrap tabular-nums sm:text-base">{time(m.scheduledAt)}</p>
          {showDay && m.scheduledAt && <p className="text-xs text-muted">{day(m.scheduledAt)}</p>}
          <p className={cn("mt-1 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold", m.live ? "bg-danger text-white" : done ? "bg-success-bg text-success-fg" : cancelled ? "bg-danger-bg text-danger-fg" : "bg-surface-2 text-muted")}>
            {m.live && <span className="size-1.5 animate-pulse rounded-full bg-white" aria-hidden />}{m.status}
          </p>
        </div>
        <div className={cn("min-w-0", cancelled && "line-through decoration-1 opacity-70")}>
          <p className="truncate text-xs font-semibold tracking-wide text-muted uppercase">{showEvent ? `${m.event} · ` : ""}{m.round}{m.group ? ` · Group ${m.group}` : ""}{m.number ? ` · #${m.number}` : ""}</p>
          <div className="mt-1 space-y-0.5">
            <Side name={m.home} inst={m.homeInst} known={m.homeKnown} score={m.homeScore} won={m.winner === "HOME"} lost={m.winner === "AWAY"} />
            <Side name={m.away} inst={m.awayInst} known={m.awayKnown} score={m.awayScore} won={m.winner === "AWAY"} lost={m.winner === "HOME"} />
          </div>
          {m.score && <span className="sr-only">Score {m.score}</span>}
          {m.tiebreak && <p className="text-xs text-muted">Tie-break {m.tiebreak}</p>}
          {m.venue && <p className="mt-1 flex items-center gap-1 truncate text-xs text-muted"><MapPin className="size-3 shrink-0" aria-hidden />{m.venue}{m.court ? ` · ${m.court}` : ""}</p>}
          {(m.provisional || m.underReview || m.statusReason || m.changed) && (
            <p className="mt-1 flex flex-wrap gap-x-3 text-xs">
              {m.provisional && <span className="text-warning-fg">Provisional — awaiting approval</span>}
              {m.underReview && <span className="text-warning-fg">Result under review</span>}
              {m.statusReason && <span className="text-warning-fg">{m.statusReason}</span>}
              {m.changed && <span className="inline-flex items-center gap-1 text-info-fg"><CalendarClock className="size-3" aria-hidden />{CHANGE[m.changed.kind] ?? "Changed"}{m.changed.reason ? `: ${m.changed.reason}` : ""}</span>}
            </p>
          )}
        </div>
        <ChevronRight className="size-4 text-muted transition-transform group-hover:translate-x-0.5" aria-hidden />
      </Link>
    </li>
  );
}

export function PublicMatchList({ matches, showDay, showEvent, empty }: { matches: PublicMatchRow[]; showDay?: boolean; showEvent?: boolean; empty: string }) {
  if (!matches.length) return <p className="rounded-xl border border-dashed border-border-strong p-6 text-center text-muted">{empty}</p>;
  return <ul className="space-y-2">{matches.map((m) => <PublicMatchRowView key={m.id} m={m} showDay={showDay} showEvent={showEvent} />)}</ul>;
}

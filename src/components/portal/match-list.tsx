import Link from "next/link";
import { CalendarClock } from "lucide-react";
import type { PublicMatchRow } from "@/lib/public-portal";
import { cn } from "@/lib/utils";

const time = (d: Date | null) => (d ? d.toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" }) : "Time TBA");
const day = (d: Date | null) => (d ? d.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short" }) : "");
const CHANGE: Record<string, string> = { RESCHEDULED: "Time changed", COURT_CHANGED: "Venue changed", POSTPONED: "Postponed", CANCELLED: "Cancelled", REINSTATED: "Reinstated" };

/** One public fixture as a stacked row (no wide table, readable on phones). */
export function PublicMatchRowView({ m, showDay = false, showEvent = true }: { m: PublicMatchRow; showDay?: boolean; showEvent?: boolean }) {
  const struck = ["CANCELLED"].includes(m.opStatus);
  return (
    <li className="py-3">
      <Link href={`/matches/${m.id}`} className="block rounded-lg px-2 py-1 hover:bg-surface-2 focus-visible:outline-2">
        <p className="flex flex-wrap items-center gap-x-2 text-small text-muted">
          <span className="font-mono">{m.number ? `#${m.number}` : ""}</span>
          <span>{showDay && m.scheduledAt ? `${day(m.scheduledAt)} · ` : ""}{time(m.scheduledAt)}</span>
          {showEvent && <span>· {m.event}</span>}
          <span>· {m.round}{m.group ? ` · Group ${m.group}` : ""}</span>
          {m.venue && <span>· {m.venue}{m.court ? ` · ${m.court}` : ""}</span>}
        </p>
        <div className={cn("mt-1 grid grid-cols-[1fr_auto_1fr] items-center gap-3", struck && "line-through decoration-1 opacity-70")}>
          <p className={cn("min-w-0 break-words", m.winner === "HOME" ? "font-black" : "font-semibold", !m.homeKnown && "italic text-muted")}>{m.home}<span className="block text-small font-normal text-muted not-italic">{m.homeInst}</span></p>
          <p className={cn("shrink-0 rounded-md px-2.5 py-1 text-center font-mono font-bold tabular-nums", m.live ? "bg-danger text-white" : "bg-surface-2")}>
            {m.score ?? (m.underReview ? "review" : "vs")}{m.tiebreak && <span className="block text-xs font-normal">({m.tiebreak})</span>}
          </p>
          <p className={cn("min-w-0 break-words text-right", m.winner === "AWAY" ? "font-black" : "font-semibold", !m.awayKnown && "italic text-muted")}>{m.away}<span className="block text-small font-normal text-muted not-italic">{m.awayInst}</span></p>
        </div>
        <p className="mt-1 flex flex-wrap items-center justify-center gap-x-3 text-small">
          <span className={cn(m.live ? "font-semibold text-danger-fg" : "text-muted")}>{m.live ? "● " : ""}{m.status}</span>
          {m.provisional && <span className="text-warning-fg">Provisional — awaiting approval</span>}
          {m.underReview && <span className="text-warning-fg">Result under review</span>}
          {m.statusReason && <span className="text-warning-fg">{m.statusReason}</span>}
          {m.changed && <span className="inline-flex items-center gap-1 text-info-fg"><CalendarClock className="size-3.5" aria-hidden />{CHANGE[m.changed.kind] ?? "Changed"}{m.changed.reason ? `: ${m.changed.reason}` : ""}</span>}
        </p>
      </Link>
    </li>
  );
}

export function PublicMatchList({ matches, showDay, showEvent, empty }: { matches: PublicMatchRow[]; showDay?: boolean; showEvent?: boolean; empty: string }) {
  if (!matches.length) return <p className="rounded-lg border border-dashed border-border-strong p-6 text-center text-muted">{empty}</p>;
  return <ul className="divide-y divide-border">{matches.map((m) => <PublicMatchRowView key={m.id} m={m} showDay={showDay} showEvent={showEvent} />)}</ul>;
}

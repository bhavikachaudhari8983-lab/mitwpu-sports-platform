import Link from "next/link";
import { ArrowRight, CalendarDays, CircleAlert, Radio } from "lucide-react";
import type { Duty, TournamentCard } from "@/lib/work-dashboard";
import { formatIst } from "@/lib/tournaments";
import { Badge } from "@/components/ui/badge";

/** Tournament cards for staff dashboards: stage, what is waiting (as links to the right section), today, next blocker. */
export function TournamentCards({ cards, empty }: { cards: TournamentCard[]; empty: React.ReactNode }) {
  if (!cards.length) return <div className="rounded-xl border border-dashed border-border-strong p-6 text-center">{empty}</div>;
  return (
    <ul className="grid gap-3 lg:grid-cols-2">
      {cards.map((c) => {
        const base = `/admin/tournaments/${c.id}`;
        const waiting = [
          c.waitingEntries ? { n: c.waitingEntries, label: c.waitingEntries === 1 ? "registration to review" : "registrations to review", href: `${base}/registrations?status=OPEN` } : null,
          c.openCases ? { n: c.openCases, label: c.openCases === 1 ? "verification case open" : "verification cases open", href: `${base}/verification` } : null,
          c.squadsPending ? { n: c.squadsPending, label: c.squadsPending === 1 ? "squad to approve" : "squads to approve", href: `${base}/teams?squad=PENDING_REVIEW` } : null,
        ].filter((x): x is { n: number; label: string; href: string } => !!x);
        return (
          <li key={c.id} className="flex flex-col rounded-xl border border-border bg-surface p-4 shadow-card">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <Link href={base} className="font-bold break-words text-fg hover:underline">{c.name}</Link>
                <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-small text-muted">
                  {c.dates && <span className="inline-flex items-center gap-1"><CalendarDays className="size-3.5" aria-hidden />{c.dates}</span>}
                  {c.roles.length > 0 && <span>Your role: {c.roles.join(", ")}</span>}
                </p>
              </div>
              <Badge tone={c.tone} className="shrink-0">{c.status}</Badge>
            </div>
            <div className="mt-3 flex flex-wrap gap-2 text-small">
              {c.liveMatches > 0 && <Link href={`/admin/match-day?tournament=${c.id}`} className="inline-flex items-center gap-1 rounded-full bg-danger-bg px-2.5 py-1 font-semibold text-danger-fg"><Radio className="size-3.5" aria-hidden />{c.liveMatches} live</Link>}
              {c.matchesToday > 0 && <Link href={`/admin/match-day?tournament=${c.id}`} className="rounded-full bg-info-bg px-2.5 py-1 font-semibold text-info-fg">{c.matchesToday} match{c.matchesToday === 1 ? "" : "es"} today</Link>}
              {waiting.map((w) => <Link key={w.label} href={w.href} className="rounded-full bg-warning-bg px-2.5 py-1 font-semibold text-warning-fg">{w.n} {w.label}</Link>)}
              {!waiting.length && !c.liveMatches && !c.matchesToday && <span className="text-muted">Nothing waiting for you.</span>}
            </div>
            {c.nextLabel && c.nextBlocker && (
              <p className="mt-3 flex gap-2 border-t border-border pt-3 text-small text-muted"><CircleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden /><span><span className="font-semibold text-fg">Before “{c.nextLabel}”:</span> {c.nextBlocker}</span></p>
            )}
            <Link href={base} className="mt-auto inline-flex items-center gap-1 self-start pt-3 text-small font-semibold text-primary hover:underline">Open tournament <ArrowRight className="size-3.5" aria-hidden /></Link>
          </li>
        );
      })}
    </ul>
  );
}

const DUTY = (d: string) => d.toLowerCase().replace(/_/g, " ");
/** The viewer's own match duties with the right next step for each (score it, or prepare it). */
export function DutyList({ duties, canScore }: { duties: Duty[]; canScore: boolean }) {
  if (!duties.length) return <p className="text-muted">No matches are assigned to you for the next 7 days. When an organiser assigns you, the match appears here.</p>;
  return (
    <ul className="divide-y divide-border">
      {duties.map((d) => (
        <li key={d.id} className="flex flex-wrap items-center gap-3 py-3">
          <span className="w-28 shrink-0 text-small">{d.live ? <span className="inline-flex items-center gap-1 font-bold text-danger-fg"><span className="size-2 animate-pulse rounded-full bg-danger" aria-hidden />Live</span> : d.when ? formatIst(d.when) : <span className="text-muted">Time TBA</span>}</span>
          <span className="min-w-0 flex-1">
            <span className="block font-semibold break-words">{d.title}</span>
            <span className="block text-small text-muted">{d.event}{d.tournament ? ` · ${d.tournament}` : ""}{d.where ? ` · ${d.where}` : ""} · you: {DUTY(d.duty)}{d.status === "ASSIGNED" ? " (not confirmed yet)" : ""}</span>
          </span>
          <span className="flex gap-2">
            <Link href={`/admin/matches/${d.matchId}`} className="inline-flex min-h-10 items-center rounded-lg border border-border-strong px-3 text-small font-semibold hover:bg-surface-2">Match sheet</Link>
            {canScore && <Link href={`/score/${d.matchId}`} className="inline-flex min-h-10 items-center rounded-lg bg-primary px-3 text-small font-semibold text-primary-fg hover:bg-primary-hover">Score</Link>}
          </span>
        </li>
      ))}
    </ul>
  );
}

import Link from "next/link";
import { ArrowRight, Check, CircleAlert } from "lucide-react";
import { MAIN_PATH, SIDE_STATES, STATUS_LABEL, pathFor, type LifecycleStatus } from "@/lib/tournament-lifecycle";
import { cn } from "@/lib/utils";

/** What one step of the tournament process needs, from real counts only. */
export type WorkflowCounts = {
  waitingEntries: number; waitingTeams: number; squadsPending: number; openCases: number;
  eventsWithoutFixtures: number; unpublishedMatches: number; liveMatches: number; toPlay: number;
  resultsPending: number; disputes: number; eventsNotFinal: number; certificates: number;
};
type Step = { key: string; label: string; stages: LifecycleStatus[]; role: string; href: string; action: string; tasks: (c: WorkflowCounts) => string[] };

const STEPS: Step[] = [
  { key: "setup", label: "Set up", stages: ["DRAFT"], role: "Organiser", href: "/edit", action: "Continue set-up", tasks: () => [] },
  { key: "approval", label: "Approval", stages: ["UNDER_REVIEW", "APPROVED"], role: "Platform administrator", href: "", action: "Review the tournament", tasks: () => [] },
  { key: "publish", label: "Publish", stages: ["PUBLISHED"], role: "Organiser", href: "/public", action: "Check the public page", tasks: () => [] },
  { key: "registration", label: "Registration", stages: ["REGISTRATION_OPEN", "REGISTRATION_CLOSED"], role: "Registration officer", href: "/registrations", action: "Review registrations",
    tasks: (c) => [c.waitingEntries ? `${c.waitingEntries} entr${c.waitingEntries === 1 ? "y" : "ies"} waiting for a decision` : "", c.waitingTeams ? `${c.waitingTeams} team registration(s) waiting` : ""] },
  { key: "verification", label: "Verification & squads", stages: ["VERIFICATION", "PARTICIPANTS_CONFIRMED"], role: "Verification officer", href: "/verification", action: "Open verification",
    tasks: (c) => [c.openCases ? `${c.openCases} verification case(s) open` : "", c.squadsPending ? `${c.squadsPending} squad(s) waiting for approval` : ""] },
  { key: "fixtures", label: "Draws & fixtures", stages: ["FIXTURES_GENERATED"], role: "Organiser", href: "/fixtures", action: "Open fixtures & draws",
    tasks: (c) => [c.eventsWithoutFixtures ? `${c.eventsWithoutFixtures} event(s) have no fixtures yet` : "", c.unpublishedMatches ? `${c.unpublishedMatches} fixture(s) not published` : ""] },
  { key: "matches", label: "Matches", stages: ["TOURNAMENT_IN_PROGRESS"], role: "Officials & scorers", href: "@match-day", action: "Open match day",
    tasks: (c) => [c.liveMatches ? `${c.liveMatches} match(es) live` : "", c.toPlay ? `${c.toPlay} match(es) still to play` : "", c.resultsPending ? `${c.resultsPending} result(s) waiting for approval` : "", c.disputes ? `${c.disputes} open protest(s)` : ""] },
  { key: "results", label: "Results & certificates", stages: ["COMPLETED", "RESULTS_VERIFIED", "CERTIFICATES_ISSUED"], role: "Organiser", href: "/fixtures", action: "Confirm results",
    tasks: (c) => [c.eventsNotFinal ? `${c.eventsNotFinal} event(s) without final positions` : "", c.certificates ? `${c.certificates} certificate(s) issued` : ""] },
  { key: "archive", label: "Archive", stages: ["ARCHIVED"], role: "Platform administrator", href: "", action: "", tasks: () => [] },
];

/**
 * The tournament process from set-up to archive as one guide: where the tournament is, what is done, what the current
 * step still needs (from real counts), who is responsible, and what blocks the next stage. Steps switched off for this
 * tournament (no approval stage, no registration) are left out.
 */
export function WorkflowGuide({ tournamentId, stage, resumeStage, workflow, nextLabel, nextBlocker, counts, nextAction }: {
  tournamentId: string; stage: string; resumeStage: string | null; workflow: { requiresApproval: boolean; hasRegistration: boolean };
  nextLabel: string | null; nextBlocker: string | null; counts: WorkflowCounts; nextAction?: { label: string; href: string } | null;
}) {
  const path = pathFor(workflow);
  const side = (SIDE_STATES as readonly string[]).includes(stage);
  const effective = (side && resumeStage ? resumeStage : stage) as LifecycleStatus;
  const at = MAIN_PATH.indexOf(effective as (typeof MAIN_PATH)[number]);
  const steps = STEPS.filter((s) => s.stages.some((x) => (path as string[]).includes(x)));
  const currentIdx = steps.findIndex((s) => s.stages.includes(effective));
  const base = `/admin/tournaments/${tournamentId}`;
  const hrefOf = (s: Step) => (s.href === "@match-day" ? `/admin/match-day?tournament=${tournamentId}` : s.href ? `${base}${s.href}` : base);
  const current = steps[currentIdx];
  const tasks = current ? current.tasks(counts).filter(Boolean) : [];
  return (
    <section aria-labelledby="wf-title" className="rounded-xl border border-border bg-surface shadow-card">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border p-4 sm:p-5">
        <div>
          <h2 id="wf-title" className="text-lg font-bold">Tournament progress</h2>
          <p className="text-small text-muted">
            {side ? `${STATUS_LABEL[stage as LifecycleStatus]}${resumeStage ? ` — will resume at “${STATUS_LABEL[resumeStage as LifecycleStatus]}”` : ""}.` : current ? `Now: ${current.label} (${STATUS_LABEL[effective]}).` : STATUS_LABEL[effective]}
            {current && <> Responsible: {current.role}.</>}
          </p>
        </div>
        {nextAction && <Link href={nextAction.href} className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-accent px-4 text-small font-bold text-accent-fg hover:bg-accent-hover">{nextAction.label}<ArrowRight className="size-4" aria-hidden /></Link>}
      </div>
      <ol className="grid grid-cols-2 gap-px bg-border sm:grid-cols-4 xl:grid-cols-[repeat(var(--n),minmax(0,1fr))]" style={{ ["--n" as string]: steps.length }}>
        {steps.map((s, i) => {
          const done = currentIdx >= 0 ? i < currentIdx : s.stages.every((x) => MAIN_PATH.indexOf(x as (typeof MAIN_PATH)[number]) < at);
          const now = i === currentIdx;
          return (
            <li key={s.key} className={cn("bg-surface p-3", now && "bg-tint/40")} aria-current={now ? "step" : undefined}>
              <Link href={hrefOf(s)} className="group block rounded-md focus-visible:outline-2">
                <span className="flex flex-col items-start gap-1.5">
                  <span className={cn("grid size-6 shrink-0 place-items-center rounded-full text-xs font-bold", done ? "bg-success text-white" : now ? "bg-accent text-accent-fg" : "border border-border-strong text-muted")}>
                    {done ? <Check className="size-3.5" aria-hidden /> : i + 1}
                  </span>
                  <span className={cn("text-small leading-tight font-semibold group-hover:underline", !done && !now && "text-muted")}>{s.label}</span>
                </span>
                <span className="sr-only">{done ? " (done)" : now ? " (current step)" : " (to do)"}</span>
              </Link>
            </li>
          );
        })}
      </ol>
      {(tasks.length > 0 || nextBlocker || nextLabel) && (
        <div className="grid gap-3 p-4 text-small sm:grid-cols-2 sm:p-5">
          <div>
            <p className="font-semibold">Waiting in this step</p>
            {tasks.length ? <ul className="mt-1 space-y-1">{tasks.map((x) => <li key={x}><Link href={current ? hrefOf(current) : base} className="underline-offset-4 hover:underline">{x}</Link></li>)}</ul> : <p className="mt-1 text-muted">Nothing is waiting here.</p>}
          </div>
          {nextLabel && !side && (
            <div>
              <p className="font-semibold">Next stage: {nextLabel}</p>
              {nextBlocker ? <p className="mt-1 flex gap-2 text-warning-fg"><CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />{nextBlocker}</p> : <p className="mt-1 text-success-fg">Ready: nothing blocks the next stage.</p>}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AlertTriangle, ArrowLeft, Award, CalendarClock, CheckCircle2, ClipboardList, Radio, RefreshCw, Users } from "lucide-react";
import { requireTournamentPage } from "@/lib/rbac";
import { tournamentDashboard } from "@/lib/tournament-dashboard";
import { REPORTS, PDF_REPORTS } from "@/lib/tournament-reports";
import { ENTRY_LABEL, type EntryStatus } from "@/lib/entries";
import { formatIst } from "@/lib/tournaments";
import { can } from "@/lib/permissions";
import { LIFECYCLE_STATUSES, STATUS_LABEL, availableMoves, checkTransition, tournamentHistory, type LifecycleStatus } from "@/lib/tournament-lifecycle";
import { StandaloneStageControls } from "@/components/admin/tournaments-panel";
import { Card, CardBody, CardHeader, PageHeader } from "@/components/ui/card";
import { StatCard } from "@/components/admin/stat-card";
import { Alert } from "@/components/ui/badge";
import { buttonClass } from "@/components/ui/button";

export const metadata: Metadata = { title: "Tournament dashboard" };
export const dynamic = "force-dynamic";

/** Operations dashboard for one tournament: everything counted from real records. */
export default async function TournamentDashboard({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  // Tournament staff with an organising role (or admins) can see this tournament's dashboard.
  const me = await requireTournamentPage(["audit_logs.view", "reports.export", "registrations.view", "schedule.manage"], id, `/admin/tournaments/${id}`);
  const d = await tournamentDashboard(id);
  if (!d) notFound();
  const canMove = await can(me, "tournaments.lifecycle", { tournamentId: id });
  const isAdmin = me.role === "ADMIN" || me.role === "SUPER_ADMIN";
  const moves = availableMoves(d.stage, d.tournament.resumeStatus, isAdmin).map((m) => ({ ...m, label: STATUS_LABEL[m.to] }));
  const adminMoves = isAdmin ? LIFECYCLE_STATUSES.filter((to) => { const c = checkTransition(d.stage, to, d.tournament.resumeStatus); return c.ok && !moves.some((m) => m.to === to); }).map((to) => ({ to, label: STATUS_LABEL[to] })) : [];
  const history = (await tournamentHistory(id)).reverse().map((h) => ({ id: h.id, at: formatIst(h.createdAt), from: h.fromStatus in STATUS_LABEL ? STATUS_LABEL[h.fromStatus as LifecycleStatus] : h.fromStatus, to: STATUS_LABEL[h.toStatus as LifecycleStatus] ?? h.toStatus, by: h.actorName, reason: h.reason, skipped: h.skipped }));
  const sum = (o: Record<string, number>, keys?: string[]) => Object.entries(o).filter(([k]) => !keys || keys.includes(k)).reduce((a, [, v]) => a + v, 0);
  const pendingEntries = sum(d.entries, ["SUBMITTED", "PENDING_VERIFICATION", "INCOMPLETE"]);
  return (
    <div className="space-y-6">
      <Link href="/admin/tournaments" className="-ml-2 inline-flex min-h-11 items-center gap-1 rounded-lg px-2 font-medium text-muted hover:text-fg"><ArrowLeft className="size-4" aria-hidden /> All tournaments</Link>
      <PageHeader title={d.tournament.name} description={`Stage: ${d.stageLabel} · Season ${d.tournament.season} · ${d.events} event(s)`}actions={
          <span className="flex flex-wrap gap-2">
            <Link href={`/admin/tournaments/${id}/institutions`} className={buttonClass("outline", "sm")}>Institutions & delegations</Link>
            <Link href={`/tournaments/${d.tournament.slug}`} className={buttonClass("outline", "sm")} target="_blank">Public page</Link>
            {isAdmin && <a href={`/api/admin/tournaments/${id}/venue-pack`} className={buttonClass("outline", "sm")} title="For venues without internet: load this on a laptop running the platform on the venue Wi-Fi">Download venue pack</a>}
          </span>
        } />
      {d.nextStage && (
        <Alert tone={d.nextBlocker ? "warning" : "success"} title={`Next stage: ${d.nextLabel}`}>
          {d.nextBlocker ?? "Nothing blocks the next stage."}
        </Alert>
      )}
      {canMove && <StandaloneStageControls t={{ id, name: d.tournament.name, stage: d.stage, moves, adminMoves, history }} />}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Athletes entered" value={d.athletes} icon={<Users className="size-5" aria-hidden />} />
        <StatCard label="Athletes verified" value={d.verifiedAthletes} icon={<CheckCircle2 className="size-5" aria-hidden />} />
        <StatCard label="Entries awaiting decision" value={pendingEntries} icon={<ClipboardList className="size-5" aria-hidden />} />
        <StatCard label="Teams" value={sum(d.teams)} icon={<Users className="size-5" aria-hidden />} />
        <StatCard label="Matches live" value={d.matches.LIVE ?? 0} icon={<Radio className="size-5" aria-hidden />} />
        <StatCard label="Matches to play" value={(d.matches.SCHEDULED ?? 0)} icon={<CalendarClock className="size-5" aria-hidden />} />
        <StatCard label="Postponed" value={d.matches.POSTPONED ?? 0} icon={<CalendarClock className="size-5" aria-hidden />} />
        <StatCard label="Completed" value={(d.matches.COMPLETED ?? 0) + (d.matches.WALKOVER ?? 0)} icon={<CheckCircle2 className="size-5" aria-hidden />} />
        <StatCard label="Results awaiting confirmation" value={d.results.PENDING_CONFIRMATION ?? 0} icon={<ClipboardList className="size-5" aria-hidden />} />
        <StatCard label="Open disputes" value={d.disputes} icon={<AlertTriangle className="size-5" aria-hidden />} />
        <StatCard label="Scoring sync conflicts" value={d.syncConflicts} icon={<RefreshCw className="size-5" aria-hidden />} />
        <StatCard label="Certificates issued" value={`${d.certs}${d.revoked ? ` (+${d.revoked} revoked)` : ""}`} icon={<Award className="size-5" aria-hidden />} />
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="Entries by status" />
          <CardBody>
            <ul className="space-y-1">
              {Object.entries(d.entries).map(([k, v]) => <li key={k} className="flex justify-between"><span>{ENTRY_LABEL[k as EntryStatus] ?? k}</span><strong>{v}</strong></li>)}
              {!Object.keys(d.entries).length && <li className="text-muted">No entries yet.</li>}
            </ul>
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Notifications" description="Delivery as recorded per channel. Nothing is marked sent unless the provider accepted it." />
          <CardBody>
            <ul className="space-y-1">
              {Object.entries(d.notifications).map(([k, v]) => <li key={k} className="flex justify-between"><span>{k.replace("_", " ").toLowerCase()}</span><strong>{v}</strong></li>)}
              {!Object.keys(d.notifications).length && <li className="text-muted">None sent for this tournament yet.</li>}
            </ul>
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Latest schedule changes" />
          <CardBody>
            <ul className="space-y-2 text-small">
              {d.changes.map((c) => <li key={c.id}><span className="text-muted">{formatIst(c.at)}</span> · {c.event} {c.round}: {c.kind.toLowerCase().replace("_", " ")}{c.reason ? ` — ${c.reason}` : ""} · {c.by}</li>)}
              {!d.changes.length && <li className="text-muted">No changes recorded.</li>}
            </ul>
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Reports" description="Every download is recorded in the audit log. Contact details are masked." />
          <CardBody className="flex flex-wrap gap-2">
            {REPORTS.map((k) => (
              <span key={k} className="inline-flex gap-1">
                <a className={buttonClass("outline", "sm")} href={`/api/admin/tournaments/${id}/report?kind=${k}&format=csv`}>{k.replace("-", " ")} CSV</a>
                {PDF_REPORTS.includes(k) && <a className={buttonClass("ghost", "sm")} href={`/api/admin/tournaments/${id}/report?kind=${k}&format=pdf`}>PDF</a>}
              </span>
            ))}
          </CardBody>
        </Card>
      </div>
    </div>
  );
}

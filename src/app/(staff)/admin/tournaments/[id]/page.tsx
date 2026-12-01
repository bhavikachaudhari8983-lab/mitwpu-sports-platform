import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AlertTriangle, Award, CalendarClock, CheckCircle2, ClipboardList, Radio, RefreshCw, Users } from "lucide-react";
import { requireTournamentPage } from "@/lib/rbac";
import { tournamentDashboard } from "@/lib/tournament-dashboard";
import { REPORTS, PDF_REPORTS } from "@/lib/tournament-reports";
import { ENTRY_LABEL, type EntryStatus } from "@/lib/entries";
import { formatIst } from "@/lib/tournaments";
import { can } from "@/lib/permissions";
import { phaseOf } from "@/lib/tournament-lifecycle";
import { quickActions, tournamentTimeline } from "@/lib/tournament-list";
import { CATEGORY_LABEL, COMPETITION_TYPE_LABEL, VISIBILITY_INFO, applyDeadlines, publishProblems } from "@/lib/tournament-workflows";
import { SCOPE_LABEL, registrationWindowProblem, type TournamentScope } from "@/lib/tournaments";
import { listAssignments } from "@/lib/role-assignments";
import { TOURNAMENT_ROLES, TOURNAMENT_ROLE_LABEL, isGlobalAdmin } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { TournamentSettings } from "@/components/admin/tournament-settings";
import { TournamentImageUpload } from "@/components/tournaments/lifecycle-panels";
import { Card, CardBody, CardHeader, DefinitionList, PageHeader } from "@/components/ui/card";
import { StatCard } from "@/components/admin/stat-card";
import { Alert } from "@/components/ui/badge";
import { buttonClass } from "@/components/ui/button";
import { WorkflowGuide } from "@/components/tournaments/workflow-guide";

export const metadata: Metadata = { title: "Tournament dashboard" };
export const dynamic = "force-dynamic";

/** Operations dashboard for one tournament: everything counted from real records. */
export default async function TournamentDashboard({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const me = await requireTournamentPage(["tournaments.view"], id, `/admin/tournaments/${id}`);
  await applyDeadlines(id);
  const d = await tournamentDashboard(id);
  if (!d) notFound();
  const t = d.tournament;
  const isAdmin = isGlobalAdmin(me);
  const sum = (o: Record<string, number>, keys?: string[]) => Object.entries(o).filter(([k]) => !keys || keys.includes(k)).reduce((a, [, v]) => a + v, 0);
  const pendingEntries = sum(d.entries, ["SUBMITTED", "PENDING_REVIEW", "PENDING_DOCUMENTS", "CORRECTION_REQUESTED", "RESUBMITTED", "PENDING_VERIFICATION", "INCOMPLETE"]);
  const phase = phaseOf(d.stage);
  const [actions, host, sports, venueLinks, assignments, staffList, courts, delegations, invitations, postponement, timeline, canHistory, canStaff, problems, lastPause] = await Promise.all([
    quickActions(t, me),
    t.hostInstitutionId ? prisma.institution.findUnique({ where: { id: t.hostInstitutionId }, select: { officialName: true } }) : null,
    prisma.tournamentSport.findMany({ where: { tournamentId: id }, select: { sportId: true } }).then(async (ts) => prisma.sport.findMany({ where: { OR: [{ id: { in: ts.map((x) => x.sportId) } }, { events: { some: { tournamentId: id } } }] }, select: { name: true }, orderBy: { name: "asc" } })),
    prisma.tournamentVenue.findMany({ where: { tournamentId: id, active: true }, orderBy: [{ isPrimary: "desc" }, { addedAt: "asc" }] }),
    listAssignments({ tournamentId: id }),
    prisma.staffUser.findMany({ where: { active: true, status: "ACTIVE", role: { notIn: ["TEAM_MANAGER", "REPRESENTATIVE"] } }, select: { id: true, name: true, role: true }, orderBy: { name: "asc" } }),
    prisma.court.findMany({ where: { active: true }, include: { venue: true }, orderBy: [{ venue: { name: "asc" } }, { name: "asc" }] }),
    prisma.delegation.groupBy({ by: ["status"], where: { tournamentId: id }, _count: true }),
    prisma.tournamentInvitation.groupBy({ by: ["status"], where: { tournamentId: id }, _count: true }),
    prisma.tournamentPostponement.findFirst({ where: { tournamentId: id }, orderBy: { createdAt: "desc" } }),
    tournamentTimeline(id, 60),
    can(me, "tournaments.view_history", { tournamentId: id }),
    can(me, "tournament_staff.assign", { tournamentId: id }),
    ["DRAFT", "UNDER_REVIEW", "APPROVED"].includes(d.stage) ? publishProblems(id) : Promise.resolve([] as string[]),
    d.stage === "SUSPENDED" ? prisma.tournamentStatusChange.findFirst({ where: { tournamentId: id, toStatus: "SUSPENDED" }, orderBy: { createdAt: "desc" } }) : null,
  ]);
  const [squadsPending, openCases, eventsWithoutFixtures, unpublishedMatches, eventsNotFinal] = await Promise.all([
    prisma.team.count({ where: { tournamentId: id, squadStatus: "PENDING_REVIEW" } }),
    prisma.verificationCase.count({ where: { tournamentId: id, status: { in: ["NOT_STARTED", "PENDING", "UNDER_REVIEW", "NEEDS_CORRECTION"] } } }),
    prisma.event.count({ where: { tournamentId: id, active: true, format: { not: "RACE" }, matches: { none: {} } } }),
    prisma.match.count({ where: { event: { tournamentId: id }, bye: false, publishedAt: null, status: { not: "CANCELLED" } } }),
    prisma.event.count({ where: { tournamentId: id, active: true, resultsFinal: false, matches: { some: {} } } }),
  ]);
  const waitingTeams = sum(d.teams, ["SUBMITTED", "PENDING_REVIEW", "PENDING_DOCUMENTS", "CORRECTION_REQUESTED", "RESUBMITTED", "PENDING_VERIFICATION"]);
  // The guide's main button is the natural next step of the process (never a skip such as "Complete" during registration).
  const NEXT_ORDER = ["submit", "decide", "publish", "open-registration", "close-registration", "advance", "confirm-dates", "resume", "resume-postponed"];
  const primary = NEXT_ORDER.map((k) => actions.find((a) => a.action === k)).find(Boolean) ?? (d.stage === "TOURNAMENT_IN_PROGRESS" ? actions.find((a) => a.action === "complete") : undefined);
  const canEditImages = !["COMPLETED", "CANCELLED", "ARCHIVED"].includes(phase) && (await can(me, "tournaments.update", { tournamentId: id }));
  const venueName = new Map((await prisma.venue.findMany({ where: { id: { in: venueLinks.map((v) => v.venueId) } }, select: { id: true, name: true } })).map((v) => [v.id, v.name]));
  const organisers = assignments.filter((a) => a.role === "TOURNAMENT_ADMIN" || a.role === "ORGANIZER");
  const today = new Date().toISOString().slice(0, 10);
  const warnings: string[] = [
    ...(organisers.length ? [] : ["No tournament administrator or organiser is assigned."]),
    ...(problems.length ? [`Before publishing: ${problems.join("; ")}.`] : []),
    ...(d.stage === "REGISTRATION_OPEN" && t.registrationClosesAt && t.registrationClosesAt.getTime() - Date.now() < 3 * 86_400_000 ? [`Registration closes ${formatIst(t.registrationClosesAt)}.`] : []),
    ...(t.startDate && t.startDate <= today && ["PUBLISHED", "REGISTRATION_OPEN", "REGISTRATION_CLOSED", "VERIFICATION", "PARTICIPANTS_CONFIRMED", "FIXTURES_GENERATED"].includes(d.stage) ? [`The start date (${t.startDate}) has arrived but the tournament isn't in progress yet.`] : []),
    ...(t.endDate && t.endDate < today && d.stage === "TOURNAMENT_IN_PROGRESS" ? [`The end date (${t.endDate}) has passed. Review the completion checklist.`] : []),
    ...(d.nextBlocker && !["DRAFT", "UNDER_REVIEW", "APPROVED"].includes(d.stage) ? [`Next stage (${d.nextLabel}): ${d.nextBlocker}`] : []),
  ];
  const settingsConfig = { description: t.description ?? "", venueText: t.venueText ?? "", timezone: t.timezone, rulesText: t.rulesText ?? "", termsText: t.termsText ?? "", withdrawalPolicy: t.withdrawalPolicy ?? "", disqualificationRules: t.disqualificationRules ?? "", organisingCommittee: t.organisingCommittee ?? "", sponsorsText: t.sponsorsText ?? "", contactName: t.contactName ?? "", contactEmail: t.contactEmail ?? "", contactPhone: t.contactPhone ?? "", emergencyInfo: t.emergencyInfo ?? "", requiredDocs: t.requiredDocs ?? "", entryFee: t.entryFee == null ? "" : String(t.entryFee), ageCutoffDate: t.ageCutoffDate ?? "" };
  return (
    <div className="space-y-6">
      <PageHeader title={t.name} description={`${t.code ?? ""} · Season ${t.season}${t.edition ? ` · ${t.edition}` : ""} · ${d.events} event${d.events === 1 ? "" : "s"}`} actions={
          isAdmin ? <a href={`/api/admin/tournaments/${id}/venue-pack`} className={buttonClass("outline", "sm")} title="For venues without internet: load this on a laptop running the platform on the venue Wi-Fi">Download venue pack</a> : undefined
        } />
      <WorkflowGuide tournamentId={id} stage={d.stage} resumeStage={t.resumeStatus} workflow={{ requiresApproval: t.requiresApproval, hasRegistration: t.hasRegistration }} nextLabel={d.nextLabel} nextBlocker={d.nextBlocker}
        nextAction={primary ? { label: primary.label, href: primary.action === "edit" ? `/admin/tournaments/${id}/edit` : `/admin/tournaments/${id}/manage?action=${primary.action}` } : null}
        counts={{ waitingEntries: pendingEntries, waitingTeams, squadsPending, openCases, eventsWithoutFixtures, unpublishedMatches, liveMatches: d.matches.LIVE ?? 0, toPlay: d.matches.SCHEDULED ?? 0, resultsPending: d.results.PENDING_CONFIRMATION ?? 0, disputes: d.disputes, eventsNotFinal, certificates: d.certs }} />
      {d.stage === "SUSPENDED" && <Alert tone="warning" title="Paused">{lastPause?.reason ?? "Paused"} — since {lastPause ? formatIst(lastPause.createdAt) : ""}. Scoring is blocked; scores are kept.</Alert>}
      {d.stage === "POSTPONED" && <Alert tone="warning" title={t.postponementState === "NEW_DATE_CONFIRMED" ? "Postponed — new dates confirmed" : "Postponed — new date pending"}>{postponement?.reason}{postponement ? ` (was ${postponement.previousStartDate ?? "?"} to ${postponement.previousEndDate ?? "?"})` : ""}</Alert>}
      {d.stage === "CANCELLED" && <Alert tone="danger" title="Cancelled">All records are kept. {isAdmin ? "You can reopen it from the actions below." : ""}</Alert>}
      {warnings.length > 0 && <Alert tone="warning" title="Needs attention"><ul className="list-disc pl-5">{warnings.map((w, i) => <li key={i}>{w}</li>)}</ul></Alert>}
      {actions.filter((a) => a !== primary).length > 0 && (
        <nav aria-label="Actions" className="flex flex-wrap gap-2">
          {actions.filter((a) => a !== primary).map((a) => <Link key={`${a.action}-${a.label}`} href={a.action === "edit" ? `/admin/tournaments/${id}/edit` : `/admin/tournaments/${id}/manage?action=${a.action}`} className={buttonClass(a.tone === "danger" ? "danger" : "outline", "sm")}>{a.label}</Link>)}
        </nav>
      )}
      <div className="grid gap-6 lg:grid-cols-3">
        <Card>
          <CardHeader title="Overview" />
          <CardBody>
            <DefinitionList items={[
              { label: "Category", value: t.category ? CATEGORY_LABEL[t.category as keyof typeof CATEGORY_LABEL] ?? t.category : "—" },
              { label: "Sport(s)", value: sports.map((s) => s.name).join(", ") || "—" },
              { label: "Participation", value: SCOPE_LABEL[t.scope as TournamentScope] ?? t.scope },
              { label: "Competition type", value: t.competitionType ? COMPETITION_TYPE_LABEL[t.competitionType as keyof typeof COMPETITION_TYPE_LABEL] : "—" },
              { label: "Host institution", value: host?.officialName ?? t.hostInstitution ?? "—" },
              { label: "Governing body", value: t.governingBody ?? "—" },
              { label: "Format", value: t.formatSummary ?? "Set per event" },
              { label: "Visibility", value: VISIBILITY_INFO[t.visibility as keyof typeof VISIBILITY_INFO]?.label ?? t.visibility },
              { label: "Workflow", value: `${t.requiresApproval ? "Approval required" : "No approval stage"} · ${t.hasRegistration ? "registration in the platform" : "no registration"}` },
              { label: "Organiser(s)", value: organisers.map((o) => `${o.staffName} (${o.roleLabel})`).join(", ") || "None assigned" },
            ]} />
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Dates" description={`Time zone: ${t.timezone}`} />
          <CardBody>
            <DefinitionList items={[
              { label: "Tournament", value: `${t.startDate ?? "?"} to ${t.endDate ?? "?"}` },
              ...(t.hasRegistration ? [{ label: "Registration", value: `${formatIst(t.registrationOpensAt)} → ${formatIst(t.registrationClosesAt)}` }, { label: "Registration now", value: registrationWindowProblem(t) ?? "Open" }] : []),
              ...(postponement ? [{ label: "Last postponement", value: `${formatIst(postponement.createdAt)}: was ${postponement.previousStartDate ?? "?"}–${postponement.previousEndDate ?? "?"}${postponement.newStartDate ? `, now ${postponement.newStartDate}–${postponement.newEndDate}` : ", new date pending"}` }] : []),
              { label: "Completed", value: t.completedAt ? formatIst(t.completedAt) : "—" },
            ]} />
            {timeline.some((x) => x.kind === "DATE") && <details className="mt-3 text-small"><summary className="cursor-pointer">Earlier dates</summary><ul className="mt-2 list-disc pl-5">{timeline.filter((x) => x.kind === "DATE").map((x) => <li key={x.id}>{formatIst(x.at)} · {x.title}: {x.oldValue ?? "—"} → {x.newValue ?? "—"}{x.reason ? ` (${x.reason})` : ""}</li>)}</ul></details>}
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Venues & participation" />
          <CardBody className="space-y-3">
            <div className="grid grid-cols-[auto_1fr] gap-3">
              <TournamentImageUpload tournamentId={id} kind="logo" current={t.logoKey ? `/api/tournament-image/${id}?kind=logo` : null} canEdit={canEditImages} />
              <TournamentImageUpload tournamentId={id} kind="banner" current={t.bannerKey ? `/api/tournament-image/${id}?kind=banner` : null} canEdit={canEditImages} />
            </div>
            <ul className="text-small">{venueLinks.map((v) => <li key={v.id}>{venueName.get(v.venueId) ?? "Venue"}{v.isPrimary ? " (main)" : ""}{v.details ? ` — ${v.details}` : ""}</li>)}{!venueLinks.length && <li className="text-muted">{t.venueText ?? "No venue set"}</li>}</ul>
            <div className="text-small">
              <p className="font-semibold">Delegations</p>
              <p>{delegations.length ? delegations.map((x) => `${x._count} ${x.status.toLowerCase().replace(/_/g, " ")}`).join(" · ") : "None"}</p>
              <p className="mt-1 font-semibold">Invitations</p>
              <p>{invitations.length ? invitations.map((x) => `${x._count} ${x.status.toLowerCase()}`).join(" · ") : "None"}</p>
              <Link href={`/admin/tournaments/${id}/institutions`} className="mt-1 inline-block underline">View institutions & delegations</Link>
            </div>
          </CardBody>
        </Card>
      </div>
      {canStaff && phase !== "ARCHIVED" && (
        <TournamentSettings id={id} config={settingsConfig} staff={staffList}
          assignments={assignments.map((a) => ({ id: a.id, staffId: a.staffId, name: a.staffName, role: a.role, roleLabel: a.roleLabel, court: a.scopeType === "COURT" ? a.scopeLabel : null, expiresAt: a.expiresAt ? formatIst(a.expiresAt) : null, assignedBy: a.assignedByName }))}
          courts={courts.map((c) => ({ id: c.id, label: `${c.venue.name} · ${c.name}` }))} roles={TOURNAMENT_ROLES.map((r) => ({ value: r, label: TOURNAMENT_ROLE_LABEL[r] }))} />
      )}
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
      {canHistory && (
        <Card>
          <CardHeader title="Activity history" description="Every stage change and lifecycle action, newest first. Not editable." />
          <CardBody>
            <ul className="divide-y divide-border text-small">
              {!timeline.length && <li className="py-2 text-muted">No stage changes or lifecycle actions recorded yet.</li>}
              {timeline.map((x) => <li key={x.id} className="py-2"><span className="text-muted">{formatIst(x.at)}</span> · {x.actor} · <span className="font-semibold">{x.title}</span>{x.kind !== "STATUS" && (x.oldValue || x.newValue) ? ` (${x.oldValue ?? "—"} → ${x.newValue ?? "—"})` : ""}{x.reason ? ` — ${x.reason}` : ""}{x.notes ? ` · ${x.notes}` : ""}</li>)}
            </ul>
          </CardBody>
        </Card>
      )}
    </div>
  );
}
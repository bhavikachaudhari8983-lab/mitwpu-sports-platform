import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requireTournamentPage } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { can, isGlobalAdmin } from "@/lib/permissions";
import { formatIst } from "@/lib/tournaments";
import { LIFECYCLE_STATUSES, checkTransition, fromLegacyStatus, statusText, transitionPermission } from "@/lib/tournament-lifecycle";
import { quickActions } from "@/lib/tournament-list";
import { PAUSE_REASONS, PAUSE_REASON_LABEL, VISIBILITIES, VISIBILITY_INFO, completionChecklist, matchesAtVenue, publishProblems, toLocalInZone, tournamentImpact } from "@/lib/tournament-workflows";
import { PageHeader } from "@/components/ui/card";
import { Alert } from "@/components/ui/badge";
import { ActionForm, type FieldSpec } from "@/components/tournaments/lifecycle-panels";

export const metadata: Metadata = { title: "Manage tournament" };
export const dynamic = "force-dynamic";

/** One lifecycle action at a time, with its consequences shown before anything happens. */
export default async function ManagePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ action?: string }> }) {
  const { id } = await params;
  const { action = "" } = await searchParams;
  const me = await requireTournamentPage(["tournaments.view"], id, `/admin/tournaments/${id}/manage?action=${action}`);
  const t = await prisma.tournament.findUnique({ where: { id } });
  if (!t) notFound();
  const stage = fromLegacyStatus(t.status, t.registrationClosesAt);
  const offered = await quickActions(t, me);
  if (action === "edit") redirect(`/admin/tournaments/${id}/edit`);
  if (!offered.some((a) => a.action === action)) {
    return (
      <div className="space-y-4">
        <p><Link href={`/admin/tournaments/${id}`} className="text-small underline">← {t.name}</Link></p>
        <Alert tone="warning" title="This action isn't available">Either the tournament&apos;s current status ({statusText(stage)}) doesn&apos;t allow it, or you don&apos;t have the permission for it in this tournament.</Alert>
      </div>
    );
  }
  const ep = `/api/admin/tournaments/${id}/lifecycle`;
  const back = `/admin/tournaments/${id}`;
  const tz = t.timezone;
  const impact = ["postpone", "cancel", "pause", "archive"].includes(action) ? await tournamentImpact(id) : null;
  const dateHistory = await prisma.tournamentActivity.findMany({ where: { tournamentId: id, category: "DATE" }, orderBy: { createdAt: "desc" }, take: 20 });
  const reason = (label = "Reason (kept in the history)", required = true): FieldSpec => ({ name: "reason", label, type: "textarea", required });
  let title = "", intro: React.ReactNode = null, fields: FieldSpec[] = [], submit = "Save", tone: "primary" | "danger" = "primary", confirm: string | undefined, disabled: string | null = null, op = action, done = "Done";

  const Impact = () => impact ? (
    <ul className="list-disc pl-5 text-small">
      <li>{impact.entries} entr{impact.entries === 1 ? "y" : "ies"} · {impact.liveDelegations} delegation(s) · {impact.openInvitations} open invitation(s)</li>
      <li>{impact.scheduledMatches} match(es) still to play · {impact.playedMatches} already played</li>
    </ul>
  ) : null;
  const PrevDates = () => dateHistory.length ? (
    <details className="text-small"><summary className="cursor-pointer">Earlier date changes ({dateHistory.length})</summary>
      <ul className="mt-2 list-disc pl-5">{dateHistory.map((d) => <li key={d.id}>{formatIst(d.createdAt)} · {d.field}: {d.oldValue ?? "—"} → {d.newValue ?? "—"} · {d.actorName}{d.reason ? ` — ${d.reason}` : ""}</li>)}</ul>
    </details>
  ) : null;

  switch (action) {
    case "publish": {
      const problems = await publishProblems(id);
      title = "Publish"; submit = "Publish"; done = "Published";
      intro = <p>Publishing makes the tournament visible according to its visibility ({VISIBILITY_INFO[t.visibility as keyof typeof VISIBILITY_INFO]?.label ?? t.visibility}). Entered athletes and delegations are notified.</p>;
      disabled = problems.length ? `Still needed: ${problems.join("; ")}.` : null;
      break;
    }
    case "submit": title = "Submit for approval"; fields = [{ name: "note", label: "Note for the reviewer", type: "textarea" }]; submit = "Submit"; done = "Submitted"; disabled = (await publishProblems(id)).join("; ") || null; break;
    case "decide": {
      const admins = await prisma.staffUser.findMany({ where: { role: { in: ["ADMIN", "SUPER_ADMIN"] }, status: "ACTIVE" }, select: { id: true, name: true } });
      const review = await prisma.tournamentReview.findFirst({ where: { tournamentId: id, status: "SUBMITTED" }, orderBy: { submittedAt: "desc" } });
      const submitter = review ? await prisma.staffUser.findUnique({ where: { id: review.submittedById }, select: { name: true } }) : null;
      title = "Review the tournament"; op = "decide"; submit = "Record decision"; done = "Decision recorded";
      intro = <div className="space-y-2 text-small"><p>Submitted by {submitter?.name ?? "—"} on {review ? formatIst(review.submittedAt) : "—"}{review?.note ? `: “${review.note}”` : ""}.</p><p>Assigned reviewer: {admins.find((a) => a.id === t.reviewerId)?.name ?? "any platform administrator"}.</p></div>;
      fields = [{ name: "decision", label: "Decision", type: "select", required: true, options: [{ value: "APPROVED", label: "Approve" }, { value: "CHANGES_REQUESTED", label: "Return for changes" }, { value: "REJECTED", label: "Reject (back to draft)" }], value: "APPROVED" }, { name: "comments", label: "Comments (required unless approving)", type: "textarea" }];
      break;
    }
    case "open-registration": {
      const past = !t.registrationClosesAt || t.registrationClosesAt <= new Date();
      title = stage === "REGISTRATION_CLOSED" ? "Reopen registration" : "Open registration"; submit = title; done = "Registration is open";
      intro = <p>{past ? "The deadline has passed or isn't set, so a new deadline is required. Registration is never reopened silently." : `Registration will be open until ${formatIst(t.registrationClosesAt)}.`}</p>;
      fields = [...(past ? [{ name: "newDeadline", label: "New registration deadline", type: "datetime" as const, required: true }] : []), reason(stage === "REGISTRATION_CLOSED" ? "Why is it reopened?" : "Note", stage === "REGISTRATION_CLOSED")];
      break;
    }
    case "close-registration": title = "Close registration"; submit = "Close registration"; done = "Registration closed"; intro = <p>Submitted entries are kept. Reopening later is a separate action with a reason.</p>; fields = [reason("Note", false)]; break;
    case "change-dates": {
      const events = await prisma.event.findMany({ where: { tournamentId: id }, include: { sport: true }, orderBy: [{ sport: { name: "asc" } }, { name: "asc" }] });
      title = "Change dates"; op = "change-dates"; submit = "Save new dates"; done = "Dates changed";
      intro = <div className="space-y-2"><p className="text-small">Old dates stay in the history. Matches are not moved automatically; conflicts are shown before saving. Extending the deadline doesn&apos;t reopen a closed registration. Times are in {tz}.</p><PrevDates /></div>;
      fields = [{ name: "startDate", label: "Start date", type: "date", value: t.startDate ?? "" }, { name: "endDate", label: "End date", type: "date", value: t.endDate ?? "" }, ...(t.hasRegistration ? [{ name: "registrationOpensAt", label: "Registration opens", type: "datetime" as const, value: toLocalInZone(t.registrationOpensAt, tz) }, { name: "registrationClosesAt", label: "Registration deadline", type: "datetime" as const, value: toLocalInZone(t.registrationClosesAt, tz) }] : []),
        ...events.map((e) => ({ name: `eventDates.${e.id}`, label: `Event date: ${e.sport.name} · ${e.name}`, type: "date" as const, value: e.eventDate ?? "", hint: "Within the tournament dates" })), reason()];
      break;
    }
    case "postpone":
      title = "Postpone the tournament"; submit = "Postpone"; tone = "danger"; done = "Postponed";
      intro = <div className="space-y-2"><p>Current dates: {t.startDate ?? "?"} to {t.endDate ?? "?"} (kept in the history). New dates can be given now or later. Fixtures are not moved automatically.</p><Impact /></div>;
      fields = [reason("Reason for postponement"), { name: "newStartDate", label: "New start date (if known)", type: "date" }, { name: "newEndDate", label: "New end date (if known)", type: "date" }, ...(t.hasRegistration ? [{ name: "newRegistrationClosesAt", label: "New registration deadline (if it changes)", type: "datetime" as const }] : []),
        { name: "venueAffected", label: "The venue is affected", type: "checkbox" }, { name: "registrationChanges", label: "The registration deadline changes", type: "checkbox" }, { name: "invitationsAffected", label: "Invitations are affected", type: "checkbox" }, { name: "delegationsAffected", label: "Delegations are affected", type: "checkbox" }, { name: "notes", label: "Additional notes", type: "textarea" }];
      break;
    case "confirm-dates":
      title = t.postponementState === "NEW_DATE_CONFIRMED" ? "Change the new dates" : "Confirm new dates"; op = "confirm-dates"; submit = "Save new dates"; done = "New dates saved";
      intro = <PrevDates />;
      fields = [{ name: "startDate", label: "New start date", type: "date", required: true }, { name: "endDate", label: "New end date", type: "date", required: true }, ...(t.hasRegistration ? [{ name: "registrationClosesAt", label: "New registration deadline", type: "datetime" as const }] : []), reason()];
      break;
    case "resume-postponed":
      title = "Resume after postponement"; op = "resume-postponed"; submit = "Resume"; done = "Resumed";
      intro = <p>Returns to: {statusText(t.resumeStatus ?? "")}. {t.postponementState === "NEW_DATE_CONFIRMED" ? `New dates: ${t.startDate} to ${t.endDate}.` : "New dates aren't confirmed: tick “keep the original dates” only if it goes ahead as first planned."}</p>;
      fields = [...(t.postponementState !== "NEW_DATE_CONFIRMED" ? [{ name: "keepOriginalDates", label: "Keep the original dates", type: "checkbox" as const }] : []), { name: "notes", label: "Notes", type: "textarea" }];
      break;
    case "venue": {
      const links = await prisma.tournamentVenue.findMany({ where: { tournamentId: id }, orderBy: { addedAt: "asc" } });
      const venues = await prisma.venue.findMany({ where: { active: true }, orderBy: { name: "asc" }, select: { id: true, name: true } });
      const counts = await Promise.all(links.map(async (l) => ({ id: l.venueId, n: await matchesAtVenue(id, l.venueId) })));
      const vName = new Map(venues.map((v) => [v.id, v.name]));
      const hist = await prisma.tournamentActivity.findMany({ where: { tournamentId: id, category: "VENUE" }, orderBy: { createdAt: "desc" }, take: 20 });
      title = "Change venue"; submit = "Save"; done = "Venue updated";
      intro = (
        <div className="space-y-2 text-small">
          <p className="font-semibold">Current venues</p>
          <ul className="list-disc pl-5">{links.filter((l) => l.active).map((l) => <li key={l.id}>{vName.get(l.venueId) ?? "Venue"}{l.isPrimary ? " (main)" : ""}{l.details ? ` — ${l.details}` : ""} · {counts.find((c) => c.id === l.venueId)?.n ?? 0} match(es) to play there</li>)}{!links.some((l) => l.active) && <li>None yet</li>}</ul>
          <p>Matches are never moved automatically; a venue with matches still to play can&apos;t be removed.</p>
          {hist.length > 0 && <details><summary className="cursor-pointer">Venue history ({hist.length})</summary><ul className="mt-2 list-disc pl-5">{hist.map((h) => <li key={h.id}>{formatIst(h.createdAt)} · {h.action}{h.reason ? ` — ${h.reason}` : ""} · {h.actorName}</li>)}</ul></details>}
        </div>
      );
      fields = [{ name: "action", label: "Change", type: "select", required: true, value: "SET_PRIMARY", options: [{ value: "SET_PRIMARY", label: "Make this the main venue" }, { value: "ADD", label: "Add as another venue" }, { value: "DETAILS", label: "Update details" }, { value: "REMOVE", label: "Remove" }] },
        { name: "venueId", label: "Venue", type: "select", required: true, options: venues.map((v) => ({ value: v.id, label: v.name })) }, { name: "details", label: "Details (for add / update)", type: "text" }, reason()];
      break;
    }
    case "pause":
      title = "Pause the tournament"; submit = "Pause"; tone = "danger"; done = "Paused";
      intro = <div className="space-y-2"><p>While paused, scoring and starting matches are blocked. Scores and records are kept; scheduled matches are not cancelled. The public page shows the pause.</p><Impact /></div>;
      fields = [{ name: "category", label: "Reason", type: "select", required: true, value: "WEATHER", options: PAUSE_REASONS.map((r) => ({ value: r, label: PAUSE_REASON_LABEL[r] })) }, reason("What happened"), { name: "impact", label: "Impact (optional)", type: "textarea" }, { name: "notes", label: "Notes", type: "textarea" }];
      break;
    case "resume": title = "Resume the tournament"; submit = "Resume"; done = "Resumed"; intro = <p>Returns to: {statusText(t.resumeStatus ?? "")}. Scoring is allowed again.</p>; fields = [{ name: "notes", label: "Notes", type: "textarea" }]; break;
    case "cancel":
      title = "Cancel the tournament"; submit = "Cancel tournament"; tone = "danger"; done = "Cancelled";
      intro = (
        <div className="space-y-2">
          <Alert tone="warning" title="What cancelling does">Registration stops and the public page shows a cancellation notice. Nothing is deleted: registrations, delegations, participants, teams, matches, scores, results, documents and the history all stay, visible to administrators. A platform administrator can reopen it later.</Alert>
          <Impact />
        </div>
      );
      fields = [reason("Cancellation reason"), { name: "withdrawInvitations", label: "Withdraw invitations that haven't been answered", type: "checkbox", value: true }, { name: "cancelDelegations", label: "Mark live delegations cancelled (they are kept)", type: "checkbox", value: true }, { name: "notes", label: "Notes", type: "textarea" }];
      confirm = "I understand the consequences and want to cancel this tournament.";
      break;
    case "complete": {
      const items = await completionChecklist(id);
      const blocking = items.filter((i) => i.required && i.state === "BLOCK");
      title = "Complete the tournament"; submit = "Mark completed"; done = "Completed";
      intro = (
        <div className="space-y-2">
          <ul className="space-y-1">{items.map((i) => <li key={i.key} className="text-small">{i.state === "OK" ? "✓" : i.state === "BLOCK" ? "✗" : i.state === "WARN" ? "!" : "–"} <span className="font-semibold">{i.label}</span>: {i.detail}{i.required ? " (required)" : ""}</li>)}</ul>
          <p className="text-small text-muted">After completion, changes need a controlled correction by a platform administrator.</p>
        </div>
      );
      fields = [{ name: "notes", label: "Notes", type: "textarea" }, ...(blocking.length && isGlobalAdmin(me) ? [{ name: "overrideReason", label: "Complete anyway — reason (administrators only)", type: "textarea" as const, required: true }] : [])];
      disabled = blocking.length && !isGlobalAdmin(me) ? `Not ready: ${blocking.map((b) => b.detail).join("; ")}.` : null;
      confirm = "I confirm the tournament is complete.";
      break;
    }
    case "archive":
      title = "Archive the tournament"; submit = "Archive"; done = "Archived";
      intro = <div className="space-y-2"><Alert tone="info" title="What archiving does">The tournament becomes read-only history: searchable, reportable, with results, certificates and institution participation kept. It can only be reopened by a platform administrator, with a reason. Nothing is deleted.</Alert><Impact /></div>;
      fields = [{ name: "notes", label: "Notes", type: "textarea" }];
      confirm = "I understand; archive this tournament.";
      break;
    case "reopen": title = "Reopen"; submit = "Reopen"; done = "Reopened"; intro = <p>Returns the tournament to {statusText(t.resumeStatus ?? (stage === "ARCHIVED" ? "CERTIFICATES_ISSUED" : ""))}. This is recorded with your reason.</p>; fields = [reason()]; break;
    case "visibility":
      title = "Visibility"; submit = "Save"; done = "Visibility changed";
      intro = <ul className="space-y-1 text-small">{VISIBILITIES.map((v) => <li key={v}><span className="font-semibold">{VISIBILITY_INFO[v].label}:</span> {VISIBILITY_INFO[v].description}</li>)}</ul>;
      fields = [{ name: "visibility", label: "Visibility", type: "select", required: true, value: t.visibility, options: VISIBILITIES.map((v) => ({ value: v, label: VISIBILITY_INFO[v].label })) }, reason("Reason", false)];
      break;
    case "correct":
      title = "Controlled correction"; submit = "Save correction"; done = "Corrected";
      intro = <p className="text-small">For a completed, cancelled or archived tournament. Each changed field is recorded with the old value and your reason.</p>;
      fields = [{ name: "description", label: "Description", type: "textarea", value: t.description ?? "" }, { name: "organisingCommittee", label: "Organising committee", type: "textarea", value: t.organisingCommittee ?? "" }, { name: "contactEmail", label: "Contact email", type: "text", value: t.contactEmail ?? "" }, { name: "contactPhone", label: "Contact phone", type: "text", value: t.contactPhone ?? "" }, reason()];
      break;
    case "advance": {
      const moves = [];
      for (const to of LIFECYCLE_STATUSES) {
        const c = checkTransition(stage, to, t.resumeStatus, { requiresApproval: t.requiresApproval, hasRegistration: t.hasRegistration });
        if (!c.ok || ["SUSPENDED", "POSTPONED", "CANCELLED", "ARCHIVED"].includes(to) || c.kind === "REOPEN" || c.kind === "UNCANCEL") continue;
        if (c.adminOnly && !isGlobalAdmin(me)) continue;
        if (!(await can(me, transitionPermission(stage, to, c.kind), { tournamentId: id }))) continue;
        moves.push({ value: to, label: `${statusText(to)}${c.kind === "SKIP" ? " (skips stages — reason required)" : c.kind === "BACK" ? " (back — reason required)" : ""}` });
      }
      title = "Change stage"; submit = "Move"; done = "Stage changed";
      intro = <p className="text-small">Current: {statusText(stage)}. Stage checks still apply; skipping or going back needs a reason and is recorded.</p>;
      fields = [{ name: "to", label: "Move to", type: "select", required: true, options: moves, value: moves[0]?.value ?? "" }, { name: "reason", label: "Reason (needed for skips and moving back)", type: "textarea" }];
      disabled = moves.length ? null : "No stage changes are available to you right now.";
      break;
    }
    case "delete-draft":
      title = "Delete draft"; submit = "Delete"; tone = "danger"; done = "Deleted";
      intro = <p>Only an empty draft (no events) can be deleted. Anything else should be cancelled or archived so its history is kept.</p>;
      confirm = "Delete this draft permanently.";
      break;
  }
  return (
    <div className="space-y-6">
      <p><Link href={back} className="text-small underline underline-offset-4">← {t.name}</Link></p>
      <PageHeader title={title} description={`${t.name} · ${statusText(stage)}`} />
      {intro}
      <div className="max-w-2xl rounded-xl border border-border bg-surface p-4">
        <ActionForm endpoint={ep} op={op} fields={fields} submitLabel={submit} tone={tone} confirmText={confirm} disabledReason={disabled} done={done} backTo={action === "delete-draft" ? "/admin/tournaments" : back} />
      </div>
    </div>
  );
}

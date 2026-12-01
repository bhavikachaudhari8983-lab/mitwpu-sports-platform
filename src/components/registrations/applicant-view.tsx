import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { PageHeader } from "@/components/ui/card";
import { formatIst } from "@/lib/tournaments";
import { REG_TONE, STEP_LABEL, label, type RegStatus } from "@/lib/registration-workflow";
import type { applicantDetail } from "@/lib/registration-service";
import { VerificationPanel } from "./verification-panel";
import { DeclarationList, DocumentList, DynamicForm, SubmitPanel, TeamDetails } from "./panels";

type Detail = Awaited<ReturnType<typeof applicantDetail>>;

/** The applicant's view of one registration (athlete, institution representative or team manager). No reviewer notes. */
export function ApplicantView({ d, back }: { d: Detail; back: { href: string; label: string }; athletes?: Array<{ id: string; label: string }> }) {
  const { s } = d;
  const draft = s.status === "DRAFT" || s.status === "STARTED";
  const correction = s.status === "CORRECTION_REQUESTED" ? d.corrections.find((c) => c.status === "OPEN" || c.status === "EXPIRED") ?? null : null;
  const cFields = correction ? (JSON.parse(correction.fields) as string[]) : [];
  const cDocs = correction ? (JSON.parse(correction.documents) as string[]) : [];
  const correctionOpen = correction?.status === "OPEN" && (!correction.deadline || correction.deadline > new Date());
  const canEditAnswers = d.can.edit && (draft || (!!correctionOpen && cFields.length > 0));
  const uploadable = !d.can.docs ? null : draft || s.status === "PENDING_DOCUMENTS" ? "all" as const : correctionOpen ? cDocs : null;
  const labelOf = (k: string) => d.fields.find((f) => f.key === k)?.label ?? d.docs.find((x) => (x.requirementId ?? x.fieldKey) === k)?.label ?? d.declarationsNeeded.find((x) => `DECLARATION:${x.id}` === k)?.name ?? ({ MEMBERS: "Squad", CAPTAIN: "Captain", DETAILS: "Team details" } as Record<string, string>)[k] ?? k;
  const pending = s.status === "APPROVED" ? [] : d.steps.steps.filter((x) => !d.steps.passed.has(x) && !d.steps.notApplicable.has(x));
  return (
    <div className="space-y-6">
      <p><Link href={back.href} className="text-small underline underline-offset-4">← {back.label}</Link></p>
      <PageHeader
        title={`${s.event.sport.name} · ${s.event.name}`}
        description={`${s.event.tournament?.name ?? ""} · ${s.kind === "team" ? `Team ${s.name}` : s.name}${s.institution ? ` · ${s.institution.officialName}` : ""}${s.regNumber ? ` · ${s.regNumber}` : ""}`}
        actions={<Badge tone={REG_TONE[s.status as RegStatus] ?? "neutral"}>{label(s.status)}</Badge>}
      />
      {s.statusReason && !draft && <p className="rounded-lg border border-border p-3"><span className="font-semibold">{s.status === "WAITLISTED" ? "Waitlist:" : "Reason:"}</span> {s.statusReason}</p>}
      {s.status === "WAITLISTED" && d.waitlistPosition && <p className="text-small">Waitlist position: <strong>{d.waitlistPosition}</strong>. You’ll be told if a place opens{s.waitlistExpiresAt ? ` (the waitlist place expires ${formatIst(s.waitlistExpiresAt)})` : ""}.</p>}
      {draft && d.window.problem && <p className="rounded-lg border border-warning-fg/40 p-3 text-small">{d.window.problem} — you can’t submit until registration is open.</p>}
      {draft && d.window.late && <p className="rounded-lg border border-border p-3 text-small">Late registration is open{d.window.lateUntil ? ` until ${formatIst(d.window.lateUntil)}` : ""}. Late registrations are marked as such.</p>}
      {s.type === "DELEGATION" && d.role === "OWNER" && <p className="rounded-lg border border-border p-3 text-small">Your institution entered you in this event; its representative manages this registration.</p>}

      {correction && (
        <section className="space-y-1 rounded-xl border border-warning-fg/40 p-4">
          <h2 className="font-semibold">Correction requested</h2>
          <p>{correction.message}</p>
          <p className="text-small">To correct: {[...cFields, ...cDocs].map(labelOf).join(", ")}</p>
          {correction.deadline && <p className="text-small">Deadline: <strong>{formatIst(correction.deadline)}</strong>{!correctionOpen && " — passed. Contact the organiser to extend it."}</p>}
        </section>
      )}

      {s.submittedAt && (
        <section className="space-y-2">
          <h2 className="text-xl font-semibold">Review</h2>
          <ul className="flex flex-wrap gap-2 text-small">
            {d.steps.steps.map((x) => <li key={x}><Badge tone={d.steps.passed.has(x) || s.status === "APPROVED" ? "success" : d.steps.notApplicable.has(x) ? "neutral" : "warning"}>{STEP_LABEL[x] ?? x}: {d.steps.passed.has(x) || s.status === "APPROVED" ? "done" : d.steps.notApplicable.has(x) ? "not needed" : "waiting"}</Badge></li>)}
          </ul>
          {pending.includes("ELIGIBILITY") && s.kind === "entry" && <p className="text-small text-muted">Eligibility is checked when the sports office verifies the athlete’s profile (identity, age and documents) at the desk.</p>}
        </section>
      )}

      {d.verification && <VerificationPanel c={d.verification} appealsEnabled={d.appealsEnabled} canAct={d.role === "OWNER" || d.role === "INSTITUTION"} />}

      {s.kind === "team" && (
        <section className="space-y-3">
          <h2 className="text-xl font-semibold">Team</h2>
          <TeamDetails id={s.id} editable={d.can.edit && (draft || (!!correctionOpen && cFields.includes("DETAILS")))} initial={{ name: s.name, shortName: s.shortName ?? "", coachName: s.coachName ?? "", contactPhone: s.contactPhone ?? "" }} />
          <h3 className="font-semibold">Squad</h3>
          <p className="text-small">{s.members.length} player(s). <Link href={`/portal/teams/${s.id}`} className="font-semibold underline underline-offset-4">Manage the squad: players, places, captaincy, validation and replacements →</Link></p>
        </section>
      )}

      {d.fields.filter((f) => f.fieldType !== "FILE").length > 0 && (
        <section className="space-y-2">
          <h2 className="text-xl font-semibold">Registration form</h2>
          <DynamicForm kind={s.kind} id={s.id} fields={d.fields} answers={d.answers} editable={canEditAnswers} lockedKeys={draft ? null : cFields} />
        </section>
      )}

      <section className="space-y-2">
        <h2 className="text-xl font-semibold">Documents</h2>
        <p className="text-small text-muted">Only the documents this tournament asks for. Files are private: only you{s.kind === "team" || s.type === "DELEGATION" ? ", your institution" : ""} and the tournament’s reviewers can open them.</p>
        <DocumentList kind={s.kind} id={s.id} lines={d.docs} uploadable={uploadable} />
      </section>

      {d.declarationsNeeded.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-xl font-semibold">Declarations</h2>
          <DeclarationList kind={s.kind} id={s.id} needed={d.declarationsNeeded} accepted={d.declarations.map((x) => x.requirementId ?? "")} editable={d.can.edit && (draft || (!!correctionOpen && d.declarationsNeeded.some((x) => cFields.includes(`DECLARATION:${x.id}`))))} />
        </section>
      )}

      <SubmitPanel kind={s.kind} id={s.id} status={s.status} problems={d.problems} canSubmit={d.can.submit} canResubmit={d.can.resubmit && !!correctionOpen} canWithdraw={d.can.withdraw} withdrawalRequested={!!s.withdrawalRequestedAt} />
      {s.submittedAt && <p><a className="text-small underline underline-offset-4" href={`/api/registrations/${s.kind}/${s.id}/receipt`}>Download receipt (PDF)</a> <span className="text-small text-muted">— shows the current status; it is not an approval unless the status is approved.</span></p>}

      <section className="space-y-2">
        <h2 className="text-xl font-semibold">History</h2>
        <ul className="divide-y divide-border rounded-xl border border-border text-small">
          {d.history.map((h) => <li key={h.id} className="p-3">{formatIst(h.createdAt)} · {h.actorName} · {h.fromStatus === "NONE" ? "started" : `${label(h.fromStatus)} → ${label(h.toStatus)}`}{h.reason ? ` — ${h.reason}` : ""}{h.notes ? ` (${h.notes})` : ""}</li>)}
        </ul>
        {d.submissions.length > 0 && <p className="text-small text-muted">{d.submissions.length} submission(s) kept: {d.submissions.map((x) => `v${x.version} ${x.kind === "RESUBMITTED" ? "resubmitted" : "submitted"} ${formatIst(x.createdAt)}`).join(" · ")}</p>}
      </section>
    </div>
  );
}

import type { Metadata } from "next";
import { Fragment } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireTournamentPage } from "@/lib/rbac";
import { isGlobalAdmin } from "@/lib/permissions";
import { ApiError } from "@/lib/api";
import { reviewDetail } from "@/lib/registration-review";
import { DECIDABLE, IN_REVIEW, REG_TONE, STEP_LABEL, label, type RegStatus } from "@/lib/registration-workflow";
import { formatIst } from "@/lib/tournaments";
import { Badge } from "@/components/ui/badge";
import { PageHeader } from "@/components/ui/card";
import { InlineAction } from "@/components/registrations/panels";

export const metadata: Metadata = { title: "Review registration" };
export const dynamic = "force-dynamic";

const show = (v: unknown) => (v === null || v === undefined || v === "" ? "—" : Array.isArray(v) ? v.join(", ") : v === true ? "Yes" : v === false ? "No" : String(v));

export default async function ReviewRegistration({ params }: { params: Promise<{ id: string; kind: string; rid: string }> }) {
  const { id, kind, rid } = await params;
  if (kind !== "entry" && kind !== "team") notFound();
  const me = await requireTournamentPage("registrations.view", id, `/admin/tournaments/${id}/registrations/${kind}/${rid}`);
  const d = await reviewDetail(kind, rid, { type: "STAFF", id: me.id, name: me.name, role: me.role }).catch((e) => { if (e instanceof ApiError && (e.status === 404 || e.status === 403)) return null; throw e; });
  if (!d || d.s.tournamentId !== id) notFound();
  const { s, can } = d;
  const ep = `/api/admin/tournaments/${id}/registrations`;
  const base = { kind, id: rid };
  const decidable = (DECIDABLE as readonly string[]).includes(s.status);
  const inReview = (IN_REVIEW as readonly string[]).includes(s.status);
  const closed = ["REJECTED", "WITHDRAWN", "CANCELLED", "DISQUALIFIED"].includes(s.status);
  const correctionOptions = [...d.fields.filter((f) => f.fieldType !== "FILE" && f.visibility === "APPLICANT").map((f) => ({ value: f.key, label: f.label })), ...d.declarationsNeeded.map((x) => ({ value: `DECLARATION:${x.id}`, label: `Declaration: ${x.name}` })), ...(s.kind === "team" ? [{ value: "MEMBERS", label: "Squad" }, { value: "CAPTAIN", label: "Captain" }, { value: "DETAILS", label: "Team details" }] : [])];
  const docOptions = d.docs.map((x) => ({ value: x.requirementId ?? x.fieldKey ?? "", label: x.label }));
  const openCorrection = d.corrections.find((c) => c.status === "OPEN" || c.status === "EXPIRED");
  return (
    <div className="space-y-6">
      <p><Link href={`/admin/tournaments/${id}/registrations`} className="text-small underline underline-offset-4">← Registrations</Link></p>
      <PageHeader title={s.kind === "team" ? `Team ${s.name}` : s.name} description={`${s.event.sport.name} · ${s.event.name} · ${s.regNumber ?? "no reference yet"} · ${s.kind === "team" ? "team registration" : s.type === "DELEGATION" ? "entered by the institution" : "registered by the athlete"}${s.late ? " · late" : ""}`} actions={<Badge tone={REG_TONE[s.status as RegStatus] ?? "neutral"}>{label(s.status)}</Badge>} />
      {s.statusReason && <p className="rounded-lg border border-border p-3"><span className="font-semibold">Reason:</span> {s.statusReason}</p>}
      {s.withdrawalRequestedAt && can.withdraw && (
        <section className="space-y-2 rounded-xl border border-warning-fg/40 p-4">
          <p><span className="font-semibold">Withdrawal requested</span> {formatIst(s.withdrawalRequestedAt)}: {s.withdrawalReason}</p>
          <div className="flex flex-wrap gap-2"><InlineAction endpoint={ep} body={{ op: "decide-withdrawal", ...base, approve: true }} label="Approve withdrawal" done="Withdrawn" fields={[{ name: "note", label: "Note (optional)", type: "text" }]} /><InlineAction endpoint={ep} body={{ op: "decide-withdrawal", ...base, approve: false }} label="Decline" done="Declined" variant="ghost" fields={[{ name: "note", label: "Why is it declined? (the applicant sees this)", type: "textarea", required: true }]} /></div>
        </section>
      )}

      <section className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-2 rounded-xl border border-border p-4 lg:col-span-2">
          <h2 className="font-semibold">Details</h2>
          <dl className="grid gap-x-4 gap-y-1 text-small sm:grid-cols-2">
            <dt className="text-muted">Institution</dt><dd>{s.institution?.officialName ?? (s.kind === "entry" ? s.student?.universityName ?? "—" : "—")}{s.institution && s.institution.status !== "VERIFIED" ? ` (${s.institution.status.toLowerCase().replace("_", " ")})` : ""}</dd>
            <dt className="text-muted">Submitted</dt><dd>{s.submittedAt ? formatIst(s.submittedAt) : "Not yet"}</dd>
            {s.kind === "entry" && s.student && <><dt className="text-muted">Athlete profile</dt><dd>{isGlobalAdmin(me) ? <Link className="underline underline-offset-4" href={`/admin/students/${s.studentId}`}>{s.student.status.toLowerCase()}</Link> : <span>{s.student.status.toLowerCase()}</span>}{s.student.sportsId ? ` · ${s.student.sportsId}` : ""}</dd>
              {can.details && <><dt className="text-muted">Gender · date of birth</dt><dd>{show(s.student.gender)} · {show(s.student.dob)}</dd><dt className="text-muted">Contact</dt><dd>{show(s.student.email)} · {show(s.student.mobile)}</dd></>}</>}
            {s.kind === "team" && <><dt className="text-muted">Players</dt><dd>{s.members.length} ({s.members.filter((m) => m.student.status === "APPROVED").length} verified)</dd><dt className="text-muted">Coach · contact</dt><dd>{show(s.coachName)} · {show(s.contactPhone)}</dd></>}
            {d.waitlistPosition && <><dt className="text-muted">Waitlist</dt><dd>#{d.waitlistPosition}{s.waitlistPriority ? ` (priority ${s.waitlistPriority})` : ""}{s.waitlistExpiresAt ? ` · expires ${formatIst(s.waitlistExpiresAt)}` : ""}</dd></>}
            <dt className="text-muted">Reviewer</dt><dd>{d.reviewers.find((r) => r.id === s.reviewerId)?.name ?? (s.reviewerId ? "Assigned" : "Not assigned")}</dd>
          </dl>
          {s.kind === "team" && <ul className="mt-2 divide-y divide-border rounded-lg border border-border text-small">{s.members.map((m) => <li key={m.id} className="flex justify-between p-2"><span>{m.student.fullName}{s.captainId === m.studentId ? " (captain)" : ""} {m.student.sportsId && <span className="text-muted">· {m.student.sportsId}</span>}</span><Badge tone={m.student.status === "APPROVED" ? "success" : "warning"}>{m.student.status === "APPROVED" ? "Verified" : m.student.status.toLowerCase()}</Badge></li>)}</ul>}
        </div>
        <div className="space-y-2 rounded-xl border border-border p-4">
          <h2 className="font-semibold">Review steps</h2>
          <ul className="space-y-1 text-small">{d.steps.steps.map((x) => <li key={x} className="flex items-center justify-between gap-2"><span>{STEP_LABEL[x] ?? x}</span><Badge tone={d.steps.passed.has(x) || s.status === "APPROVED" ? "success" : d.steps.notApplicable.has(x) ? "neutral" : "warning"}>{d.steps.passed.has(x) || s.status === "APPROVED" ? "Done" : d.steps.notApplicable.has(x) ? "Not needed" : x === "ORGANISER" ? "Approve below" : x === "ELIGIBILITY" ? "Desk verification" : "Waiting"}</Badge></li>)}</ul>
          {decidable && can.review && d.steps.steps.filter((x) => (x === "DOCUMENTS" || x === "INSTITUTION") && !d.steps.passed.has(x) && !d.steps.notApplicable.has(x)).map((x) => <InlineAction key={x} endpoint={ep} body={{ op: "pass-step", ...base, stage: x }} label={`Mark ${STEP_LABEL[x].toLowerCase()} done`} done="Step done" fields={[{ name: "notes", label: "Notes (optional)", type: "text" }]} />)}
          {d.blockers.length > 0 && <div className="text-small"><p className="font-semibold">Before approval:</p><ul className="ml-4 list-disc">{d.blockers.map((b) => <li key={b}>{b}</li>)}</ul></div>}
        </div>
      </section>

      {!closed && (
        <section className="space-y-2">
          <h2 className="text-xl font-semibold">Decision</h2>
          <div className="flex flex-wrap items-start gap-2">
            {can.approve && (decidable || s.status === "WAITLISTED") && <InlineAction endpoint={ep} body={{ op: "approve", ...base }} label="Approve" done="Approved" variant="primary" disabled={d.blockers.length > 0} fields={[{ name: "notes", label: "Note (optional)", type: "text" }]} />}
            {can.correct && (decidable || s.status === "PENDING_DOCUMENTS") && <InlineAction endpoint={ep} body={{ op: "correction", ...base }} label="Request correction" done="Correction requested" fields={[{ name: "message", label: "What is wrong and what to do (the applicant sees this)", type: "textarea", required: true }, ...(correctionOptions.length ? [{ name: "fields", label: "Fields to correct", type: "multi" as const, options: correctionOptions }] : []), ...(docOptions.length ? [{ name: "documents", label: "Documents to upload again", type: "multi" as const, options: docOptions }] : []), { name: "deadline", label: "Deadline (optional)", type: "datetime" }]} />}
            {can.review && decidable && d.docs.length > 0 && <InlineAction endpoint={ep} body={{ op: "missing-documents", ...base }} label="Mark documents missing" done="Sent back for documents" fields={[{ name: "items", label: "Missing or invalid", type: "multi", options: d.docs.map((x) => ({ value: x.key, label: x.label })), required: true }, { name: "reason", label: "Explain (the applicant sees this)", type: "textarea", required: true }]} />}
            {can.waitlist && decidable && d.ctx.reg.waitlistEnabled && <InlineAction endpoint={ep} body={{ op: "waitlist", ...base }} label="Waitlist" done="Waitlisted" fields={[{ name: "reason", label: "Reason", type: "textarea", required: true }]} />}
            {can.waitlist && s.status === "WAITLISTED" && <><InlineAction endpoint={ep} body={{ op: "promote", ...base }} label="Promote to review" done="Promoted" /><InlineAction endpoint={ep} body={{ op: "waitlist-priority", ...base }} label="Set waitlist priority" done="Saved" fields={[{ name: "priority", label: "Priority (higher first, −100 to 100)", type: "number", required: true }]} /><InlineAction endpoint={ep} body={{ op: "remove-waitlist", ...base }} label="Remove from waitlist" done="Removed" variant="ghost" fields={[{ name: "reason", label: "Reason", type: "textarea", required: true }]} /></>}
            {can.reject && (inReview || s.status === "WAITLISTED") && <InlineAction endpoint={ep} body={{ op: "reject", ...base }} label="Reject" done="Rejected" variant="danger" fields={[{ name: "reason", label: "Reason (required; the applicant sees it)", type: "textarea", required: true }]} />}
            {can.correct && s.status === "CORRECTION_REQUESTED" && <InlineAction endpoint={ep} body={{ op: "extend-correction", ...base }} label="Extend correction deadline" done="Extended" fields={[{ name: "deadline", label: "New deadline", type: "datetime", required: true }]} />}
            {can.withdraw && !["DRAFT", "STARTED"].includes(s.status) && <InlineAction endpoint={ep} body={{ op: "withdraw", ...base }} label="Withdraw on the applicant's behalf" done="Withdrawn" variant="ghost" fields={[{ name: "reason", label: "Reason", type: "textarea", required: true }]} />}
            {can.reject && <InlineAction endpoint={ep} body={{ op: "cancel", ...base }} label="Cancel registration" done="Cancelled" variant="ghost" fields={[{ name: "reason", label: "Reason (kept in the history)", type: "textarea", required: true }]} />}
          </div>
        </section>
      )}
      {s.status === "REJECTED" && can.approve && <InlineAction endpoint={ep} body={{ op: "reopen", ...base }} label="Reopen for review" done="Reopened" fields={[{ name: "reason", label: "Why is it reopened?", type: "textarea", required: true }]} />}

      <section className="flex flex-wrap items-start gap-2">
        {can.assign && <InlineAction endpoint={ep} body={{ op: "assign", ...base }} label="Assign reviewer" done="Assigned" fields={[{ name: "reviewerId", label: "Reviewer", type: "select", options: d.reviewers.map((r) => ({ value: r.id, label: r.name })) }]} />}
        {can.review && <InlineAction endpoint={ep} body={{ op: "priority", ...base }} label="Set review priority" done="Saved" fields={[{ name: "priority", label: "Priority", type: "select", required: true, options: [{ value: "0", label: "Normal" }, { value: "1", label: "Raised" }, { value: "2", label: "High" }, { value: "3", label: "Urgent" }] }]} />}
        {can.review && <InlineAction endpoint={ep} body={{ op: "note", ...base }} label="Add review note" done="Note added" fields={[{ name: "note", label: "Note (staff only)", type: "textarea", required: true }]} />}
        {s.submittedAt && <a className="self-center text-small underline underline-offset-4" href={`/api/registrations/${kind}/${rid}/receipt`}>Receipt (PDF)</a>}
      </section>

      {openCorrection && <section className="rounded-xl border border-warning-fg/40 p-4 text-small"><p className="font-semibold">Open correction request ({openCorrection.status.toLowerCase()})</p><p>{openCorrection.message}</p><p>Fields: {(JSON.parse(openCorrection.fields) as string[]).join(", ") || "—"} · Documents: {(JSON.parse(openCorrection.documents) as string[]).join(", ") || "—"}{openCorrection.deadline ? ` · deadline ${formatIst(openCorrection.deadline)}` : ""}</p></section>}

      <section className="space-y-2">
        <h2 className="text-xl font-semibold">Answers</h2>
        {d.fields.length === 0 ? <p className="text-small text-muted">This tournament’s form has no extra questions.</p> : <dl className="grid gap-x-4 gap-y-1 rounded-xl border border-border p-4 text-small sm:grid-cols-2">{d.fields.map((f) => <Fragment key={f.key}><dt className="text-muted">{f.label}{f.visibility === "REVIEWERS" ? " (staff)" : ""}</dt><dd>{f.fieldType === "FILE" ? (d.answers[f.key] ? <a className="underline" href={`/api/registration-docs/${String(d.answers[f.key])}`} target="_blank" rel="noreferrer">Open file</a> : "—") : show(d.answers[f.key])}</dd></Fragment>)}</dl>}
      </section>

      <section className="space-y-2">
        <h2 className="text-xl font-semibold">Documents</h2>
        <ul className="divide-y divide-border rounded-xl border border-border">
          {d.docs.length === 0 && <li className="p-3 text-small text-muted">No documents required.</li>}
          {d.docs.map((x) => (
            <li key={x.key} className="flex flex-wrap items-center justify-between gap-2 p-3 text-small">
              <span><span className="font-semibold">{x.label}</span>{x.mandatory ? "" : " (optional)"} — {x.fromProfile ? "in the athlete profile (checked at the desk)" : x.doc ? <><a className="underline" href={`/api/registration-docs/${x.doc.id}`} target="_blank" rel="noreferrer">{x.doc.originalName}</a> · {x.doc.status.toLowerCase()}{x.doc.reviewNote ? ` (${x.doc.reviewNote})` : ""}{x.history > 1 ? ` · ${x.history - 1} earlier version(s)` : ""}</> : <span className="text-danger-fg">missing</span>}</span>
              {x.doc && x.doc.status === "PENDING" && can.documents && !closed && <span className="flex gap-1"><InlineAction endpoint={ep} body={{ op: "document", docId: x.doc.id, decision: "ACCEPTED" }} label="Accept" done="Accepted" /><InlineAction endpoint={ep} body={{ op: "document", docId: x.doc.id, decision: "REJECTED" }} label="Reject file" done="File rejected" variant="ghost" fields={[{ name: "reviewNote", label: "What is wrong with it?", type: "text", required: true }]} /></span>}
            </li>
          ))}
        </ul>
        {d.declarationsNeeded.length > 0 && <p className="text-small">Declarations: {d.declarationsNeeded.map((x) => `${x.name} — ${d.declarations.some((a) => a.requirementId === x.id) ? "accepted" : "not accepted"}`).join(" · ")}</p>}
      </section>

      <section className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-2"><h2 className="text-xl font-semibold">Status history</h2><ul className="divide-y divide-border rounded-xl border border-border text-small">{d.history.map((h) => <li key={h.id} className="p-2">{formatIst(h.createdAt)} · {h.actorName} · {h.fromStatus === "NONE" ? "started" : `${label(h.fromStatus)} → ${label(h.toStatus)}`}{h.reason ? ` — ${h.reason}` : ""}{h.notes ? ` (${h.notes})` : ""}</li>)}</ul></div>
        <div className="space-y-2"><h2 className="text-xl font-semibold">Review records</h2><ul className="divide-y divide-border rounded-xl border border-border text-small">{d.reviews.length === 0 && <li className="p-2 text-muted">None yet.</li>}{d.reviews.map((r) => <li key={r.id} className="p-2">{formatIst(r.createdAt)} · {r.actorName} · {(STEP_LABEL[r.stage] ?? r.stage.toLowerCase())}: {r.decision.toLowerCase().replace(/_/g, " ")}{r.notes ? ` — ${r.notes}` : ""}</li>)}</ul></div>
      </section>
      {d.submissions.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-xl font-semibold">Submitted versions</h2>
          {d.submissions.map((x) => <details key={x.id} className="rounded-xl border border-border p-3 text-small"><summary>Version {x.version} — {x.kind === "RESUBMITTED" ? "resubmitted" : "submitted"} {formatIst(x.createdAt)} by {x.submittedByName}</summary><pre className="mt-2 overflow-x-auto whitespace-pre-wrap text-xs">{JSON.stringify(JSON.parse(x.snapshot), null, 2)}</pre></details>)}
        </section>
      )}
    </div>
  );
}

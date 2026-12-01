import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireTournamentPage } from "@/lib/rbac";
import { isGlobalAdmin } from "@/lib/permissions";
import { ApiError } from "@/lib/api";
import { caseDetail } from "@/lib/verification-actions";
import { CASE_LABEL, ELIGIBILITY_LABEL, ELIGIBILITY_TONE, METHOD_LABEL, REQ_LABEL, REQ_TONE, type ReqStatus } from "@/lib/verification";
import { label as regLabel } from "@/lib/registration-workflow";
import { formatIst } from "@/lib/tournaments";
import { Badge } from "@/components/ui/badge";
import { PageHeader } from "@/components/ui/card";
import { InlineAction } from "@/components/registrations/panels";

export const metadata: Metadata = { title: "Verification case" };
export const dynamic = "force-dynamic";

export default async function VerificationCasePage({ params }: { params: Promise<{ id: string; caseId: string }> }) {
  const { id, caseId } = await params;
  const me = await requireTournamentPage("verification.view", id, `/admin/tournaments/${id}/verification/${caseId}`);
  const d = await caseDetail(caseId, { type: "STAFF", id: me.id, name: me.name, role: me.role }).catch((e) => { if (e instanceof ApiError && e.status === 404) return null; throw e; });
  if (!d || d.c.tournamentId !== id || d.role !== "STAFF") notFound();
  const { c, can } = d;
  const ep = "/api/verification";
  const decideFields = (r: (typeof d.requirements)[number]) => [
    { name: "decision", label: "Decision", type: "select" as const, required: true, options: [
      { value: "VERIFIED", label: "Verified" }, { value: "NEEDS_CORRECTION", label: "Needs correction" }, { value: "REJECTED", label: "Rejected" },
      ...(r.source !== "REQUIREMENT" ? [{ value: "INELIGIBLE", label: "Ineligible" }, { value: "UNDER_REVIEW", label: "Under review" }] : []),
      ...(can.override ? [{ value: "EXEMPT", label: "Exempt (override)" }, { value: "NOT_APPLICABLE", label: "Not applicable (override)" }] : []),
    ] },
    { name: "comments", label: "Comment (required unless verified; the participant sees it)", type: "textarea" as const },
    ...(r.source === "REQUIREMENT" && (r.kind === "DOCUMENT" || r.kind === "FORM") ? [{ name: "expiresAt", label: "Valid until (optional, when verifying)", type: "date" as const }] : []),
  ];
  const docsFor = (key: string) => d.docs.filter((x) => x.requirementId === key.slice(2));
  return (
    <div className="space-y-6">
      <p><Link href={`/admin/tournaments/${id}/verification`} className="text-small underline underline-offset-4">← Verification</Link></p>
      <PageHeader title={c.student.fullName ?? "Participant"} description={`${c.tournament.name} · ${c.student.sportsId ?? "no Sports ID yet"} · ${c.student.institution?.officialName ?? "no institution linked"} · rules ${c.configVersion ? `version ${c.configVersion}` : "draft (not yet published)"}`} actions={<Badge tone={ELIGIBILITY_TONE[c.eligibility] ?? "neutral"}>{ELIGIBILITY_LABEL[c.eligibility]}</Badge>} />
      {c.needsReverification && (
        <section className="space-y-2 rounded-xl border border-warning-fg/40 p-4 text-small"><p className="font-semibold">Reverification needed</p><p>{c.reverifyReason}</p><p className="text-muted">Earlier decisions are kept in the history below. Lines whose rule changed are back for review.</p>{can.review && <InlineAction endpoint={ep} body={{ op: "reverified", caseId }} label="Mark reverification reviewed" done="Recorded" />}</section>
      )}
      <section className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-2 rounded-xl border border-border p-4 lg:col-span-2">
          <h2 className="font-semibold">Result</h2>
          <p className="text-small">Verification: <strong>{CASE_LABEL[c.status]}</strong> · Eligibility: <strong>{ELIGIBILITY_LABEL[c.eligibility]}</strong>{c.evaluatedAt ? ` · evaluated ${formatIst(c.evaluatedAt)}` : ""}</p>
          <ul className="ml-4 list-disc text-small">{d.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
          {c.exemptReason && <p className="text-small">Exempted: {c.exemptReason}</p>}
        </div>
        <div className="space-y-2 rounded-xl border border-border p-4 text-small">
          <h2 className="font-semibold">Participant</h2>
          <p>Profile: {c.student.status.toLowerCase()} {c.student.institutionId && <>· institution {c.student.institution?.status.toLowerCase()}</>}</p>
          {can.details && <p>{c.student.gender ?? "—"} · born {c.student.dob ?? "—"} · {c.student.studentType}</p>}
          {isGlobalAdmin(me) && <p><Link className="underline underline-offset-4" href={`/admin/students/${c.studentId}`}>Athlete profile and desk checks →</Link></p>}
          <p className="font-semibold">Registrations</p>
          <ul className="space-y-1">{d.entries.map((e) => <li key={e.id}><Link className="underline underline-offset-4" href={`/admin/tournaments/${id}/registrations/entry/${e.id}`}>{e.event.sport.name} · {e.event.name}</Link> — {regLabel(e.status)}</li>)}{d.teams.map((t) => <li key={t.id}><Link className="underline underline-offset-4" href={`/admin/tournaments/${id}/registrations/team/${t.id}`}>Team {t.name}</Link> ({t.event.name}) — {regLabel(t.status)}</li>)}</ul>
        </div>
      </section>
      <section className="flex flex-wrap items-start gap-2">
        {can.assign && <InlineAction endpoint={ep} body={{ op: "assign", caseId }} label="Assign officer" done="Assigned" fields={[{ name: "staffId", label: "Officer", type: "select", options: d.reviewers.map((r) => ({ value: r.id, label: r.name })) }]} />}
        {can.review && <InlineAction endpoint={ep} body={{ op: "note", caseId }} label="Note / priority" done="Saved" fields={[{ name: "note", label: "Note (staff only)", type: "textarea" }, { name: "priority", label: "Priority", type: "select", options: [{ value: "0", label: "Normal" }, { value: "1", label: "Raised" }, { value: "2", label: "High" }, { value: "3", label: "Urgent" }] }]} />}
        {can.review && <InlineAction endpoint={ep} body={{ op: "reevaluate", caseId }} label="Re-evaluate now" done="Re-evaluated" />}
        {can.override && (c.exemptReason ? <InlineAction endpoint={ep} body={{ op: "lift-exemption", caseId }} label="Lift exemption" done="Exemption lifted" confirmText="Lift the exemption? Eligibility will be calculated from the requirements again." /> : <InlineAction endpoint={ep} body={{ op: "exempt", caseId }} label="Exempt participant" done="Exempted" variant="ghost" fields={[{ name: "reason", label: "Reason for the exemption (recorded and audited)", type: "textarea", required: true }]} />)}
      </section>
      <section className="space-y-2">
        <h2 className="text-xl font-semibold">Checklist</h2>
        <ul className="divide-y divide-border rounded-xl border border-border">
          {d.requirements.map((r) => (
            <li key={r.id} className={`space-y-1 p-3 ${r.active ? "" : "opacity-60"}`}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="font-semibold">{r.label} {!r.mandatory && <Badge tone="neutral">Optional</Badge>} {!r.active && <Badge tone="neutral">No longer required</Badge>}</p>
                  <p className="text-small text-muted">{METHOD_LABEL[r.method] ?? r.method}{r.ruleSource ? ` · ${r.ruleSource}` : ""}{r.decidedByName ? ` · decided by ${r.decidedByName}${r.decidedAt ? ` ${formatIst(r.decidedAt)}` : ""}` : ""}</p>
                  {r.detail && <p className="text-small">{r.detail}</p>}
                  {docsFor(r.key).length > 0 && <p className="text-small">Files: {docsFor(r.key).map((x, i) => <span key={x.id}>{i ? " · " : ""}<a className="underline" href={`/api/registration-docs/${x.id}`} target="_blank" rel="noreferrer">{x.originalName}</a> ({x.status.toLowerCase().replace("_", " ")}{x.expiresAt ? `, until ${x.expiresAt.toISOString().slice(0, 10)}` : ""})</span>)}</p>}
                </div>
                <Badge tone={REQ_TONE[r.status] ?? "neutral"}>{REQ_LABEL[r.status as ReqStatus] ?? r.status}</Badge>
              </div>
              {r.active && can.review && r.kind !== "REGISTRATION" && r.kind !== "PROFILE" && (r.kind === "INSTITUTION_CONFIRMATION"
                ? <InlineAction endpoint={ep} body={{ op: "confirm-institution", caseId }} label="Record institution decision" done="Recorded" fields={[{ name: "decision", label: "On behalf of the institution", type: "select", required: true, options: [{ value: "CONFIRMED", label: "Confirmed" }, { value: "NEEDS_CORRECTION", label: "Needs correction" }, { value: "REJECTED", label: "Refused" }] }, { name: "reason", label: "Reason / reference (required unless confirmed)", type: "textarea" }]} />
                : <InlineAction endpoint={ep} body={{ op: "decide", caseId, requirementId: r.id }} label="Review" done="Decision recorded" fields={decideFields(r)} />)}
            </li>
          ))}
        </ul>
      </section>
      {d.c.appeals.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-xl font-semibold">Appeals</h2>
          <ul className="divide-y divide-border rounded-xl border border-border text-small">{d.c.appeals.map((a) => <li key={a.id} className="space-y-1 p-3"><p><strong>{a.status.toLowerCase().replace("_", " ")}</strong> · {formatIst(a.createdAt)} · {a.raisedByName}{a.requirementId ? ` · ${d.requirements.find((r) => r.id === a.requirementId)?.label ?? ""}` : " · eligibility"}</p><p>{a.reason}</p>{a.decisionReason && <p>Decision ({a.decidedByName}): {a.decisionReason}</p>}{can.appeal && ["SUBMITTED", "UNDER_REVIEW"].includes(a.status) && <span className="flex gap-2"><InlineAction endpoint={ep} body={{ op: "decide-appeal", appealId: a.id, outcome: "UPHELD" }} label="Uphold" done="Upheld" fields={[{ name: "reason", label: "Reason", type: "textarea", required: true }]} /><InlineAction endpoint={ep} body={{ op: "decide-appeal", appealId: a.id, outcome: "DISMISSED" }} label="Dismiss" done="Dismissed" variant="ghost" fields={[{ name: "reason", label: "Reason", type: "textarea", required: true }]} /></span>}</li>)}</ul>
        </section>
      )}
      <section className="space-y-2">
        <h2 className="text-xl font-semibold">History</h2>
        <ul className="divide-y divide-border rounded-xl border border-border text-small">{d.reviews.map((h) => <li key={h.id} className="p-2">{formatIst(h.createdAt)} · {h.actorName} · {h.action.toLowerCase().replace(/_/g, " ")}{h.requirementId ? ` · ${d.requirements.find((r) => r.id === h.requirementId)?.label ?? ""}` : ""}{h.fromStatus || h.toStatus ? ` (${h.fromStatus ? REQ_LABEL[h.fromStatus as ReqStatus] ?? ELIGIBILITY_LABEL[h.fromStatus] ?? h.fromStatus : "—"} → ${h.toStatus ? REQ_LABEL[h.toStatus as ReqStatus] ?? ELIGIBILITY_LABEL[h.toStatus] ?? h.toStatus : "—"})` : ""}{h.comments ? ` — ${h.comments}` : ""}{h.configVersion ? ` [rules v${h.configVersion}]` : ""}</li>)}</ul>
      </section>
    </div>
  );
}

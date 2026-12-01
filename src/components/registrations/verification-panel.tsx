import { Badge } from "@/components/ui/badge";
import { ELIGIBILITY_LABEL, ELIGIBILITY_TONE, METHOD_LABEL, REQ_LABEL, REQ_TONE, type ReqStatus } from "@/lib/verification";
import type { caseForParticipant } from "@/lib/verification-actions";
import { InlineAction } from "./panels";

type Case = NonNullable<Awaited<ReturnType<typeof caseForParticipant>>>;

/** The participant's view of their verification for this tournament: result with reasons, each requirement's status
 *  and the reviewer's comment, and the actions open to them (answer a correction, appeal where allowed). */
export function VerificationPanel({ c, appealsEnabled, canAct }: { c: Case; appealsEnabled: boolean; canAct: boolean }) {
  const reasons = JSON.parse(c.reasons) as string[];
  const openAppeal = (rid: string | null) => c.appeals.find((a) => a.requirementId === rid && ["SUBMITTED", "UNDER_REVIEW"].includes(a.status));
  return (
    <section className="space-y-3">
      <h2 className="text-xl font-semibold">Verification & eligibility</h2>
      <div className="rounded-xl border border-border p-4">
        <p>Eligibility for this tournament: <Badge tone={ELIGIBILITY_TONE[c.eligibility] ?? "neutral"}>{ELIGIBILITY_LABEL[c.eligibility] ?? c.eligibility}</Badge></p>
        <ul className="mt-2 ml-4 list-disc text-small">{reasons.map((r) => <li key={r}>{r}</li>)}</ul>
        <p className="mt-2 text-small text-muted">Registration, verification and eligibility are separate: a submitted registration still needs every requirement checked.</p>
        {c.needsReverification && <p className="mt-2 text-small text-warning-fg">The tournament changed its requirements; some items are being checked again.</p>}
      </div>
      <ul className="divide-y divide-border rounded-xl border border-border">
        {c.requirements.map((r) => (
          <li key={r.id} className="space-y-1 p-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div><p className="font-semibold">{r.label}{!r.mandatory && " (optional)"}</p><p className="text-small text-muted">{METHOD_LABEL[r.method] ?? r.method}</p>{r.detail && <p className="text-small">{r.detail}</p>}</div>
              <Badge tone={REQ_TONE[r.status] ?? "neutral"}>{REQ_LABEL[r.status as ReqStatus] ?? r.status}</Badge>
            </div>
            {canAct && (["NEEDS_CORRECTION", "EXPIRED"].includes(r.status) || (r.status === "NOT_STARTED" && r.kind === "PROFILE_FIELD")) && (
              <InlineAction endpoint="/api/verification" body={{ op: "respond", caseId: c.id, requirementId: r.id }} label="I’ve corrected this" done="Sent for review"
                fields={[...(r.kind === "PROFILE_FIELD" ? [{ name: "value", label: "The ID", type: "text" as const, required: true }] : []), { name: "response", label: r.source === "REQUIREMENT" && r.kind !== "DECLARATION" ? "Upload the new file under Documents first, then say what changed" : "What did you correct?", type: "textarea" as const, required: true }]} />
            )}
            {canAct && appealsEnabled && ["REJECTED", "INELIGIBLE"].includes(r.status) && !openAppeal(r.id) && (
              <InlineAction endpoint="/api/verification" body={{ op: "appeal", caseId: c.id, requirementId: r.id }} label="Ask for reconsideration" done="Appeal submitted" variant="ghost" fields={[{ name: "reason", label: "Why should this be reconsidered?", type: "textarea", required: true }]} />
            )}
            {openAppeal(r.id) && <p className="text-small text-muted">Appeal submitted; an organiser will decide.</p>}
          </li>
        ))}
      </ul>
      {c.appeals.some((a) => a.decisionReason) && <ul className="text-small">{c.appeals.filter((a) => a.decisionReason).map((a) => <li key={a.id}>Appeal {a.status.toLowerCase()}: {a.decisionReason}</li>)}</ul>}
    </section>
  );
}

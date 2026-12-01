import type { Metadata } from "next";
import Link from "next/link";
import { requireStaffPage } from "@/lib/rbac";
import { institutionQueue } from "@/lib/verification-actions";
import { REQ_LABEL, REQ_TONE, type ReqStatus } from "@/lib/verification";
import { formatIst } from "@/lib/tournaments";
import { Badge } from "@/components/ui/badge";
import { PageHeader } from "@/components/ui/card";
import { InlineAction } from "@/components/registrations/panels";

export const metadata: Metadata = { title: "Confirm athletes" };
export const dynamic = "force-dynamic";

/** Institution confirmation: only athletes linked to the institutions this representative is approved for. */
export default async function PortalVerification() {
  const me = await requireStaffPage(["REPRESENTATIVE"], "/portal/verification");
  const rows = await institutionQueue({ type: "STAFF", id: me.id, name: me.name, role: me.role });
  const waiting = rows.filter((r) => ["PENDING", "NOT_STARTED", "UNDER_REVIEW", "NEEDS_CORRECTION"].includes(r.status));
  const done = rows.filter((r) => !waiting.includes(r));
  return (
    <div className="space-y-6">
      <p><Link href="/portal" className="text-small underline underline-offset-4">← Portal</Link></p>
      <PageHeader title="Confirm athletes" description="Tournaments that ask for institution confirmation list your institution's athletes here. Confirm only athletes who genuinely represent your institution." />
      <section className="space-y-2">
        <h2 className="text-xl font-semibold">Waiting for your institution ({waiting.length})</h2>
        <ul className="divide-y divide-border rounded-xl border border-border">
          {waiting.length === 0 && <li className="p-3 text-small text-muted">Nothing is waiting.</li>}
          {waiting.map((r) => (
            <li key={r.id} className="space-y-2 p-3">
              <p><span className="font-semibold">{r.case.student.fullName}</span> <span className="text-small text-muted">· {r.case.student.sportsId ?? "no Sports ID yet"}{r.case.student.prn ? ` · PRN ${r.case.student.prn}` : ""} · {r.case.tournament.name}</span> <Badge tone={REQ_TONE[r.status] ?? "neutral"}>{REQ_LABEL[r.status as ReqStatus]}</Badge></p>
              <div className="flex flex-wrap gap-2">
                <InlineAction endpoint="/api/verification" body={{ op: "confirm-institution", caseId: r.caseId, decision: "CONFIRMED" }} label="Confirm" done="Confirmed" variant="primary" confirmText={`Confirm that ${r.case.student.fullName} represents your institution?`} />
                <InlineAction endpoint="/api/verification" body={{ op: "confirm-institution", caseId: r.caseId, decision: "NEEDS_CORRECTION" }} label="Needs correction" done="Sent back" fields={[{ name: "reason", label: "What needs correcting (the athlete sees it)", type: "textarea", required: true }]} />
                <InlineAction endpoint="/api/verification" body={{ op: "confirm-institution", caseId: r.caseId, decision: "REJECTED" }} label="Not our athlete" done="Recorded" variant="danger" fields={[{ name: "reason", label: "Reason (the athlete and organisers see it)", type: "textarea", required: true }]} />
              </div>
            </li>
          ))}
        </ul>
      </section>
      <section className="space-y-2">
        <h2 className="text-xl font-semibold">History</h2>
        <ul className="divide-y divide-border rounded-xl border border-border text-small">
          {done.length === 0 && <li className="p-3 text-muted">No decisions yet.</li>}
          {done.map((r) => <li key={r.id} className="p-3">{r.case.student.fullName} · {r.case.tournament.name} · <Badge tone={REQ_TONE[r.status] ?? "neutral"}>{REQ_LABEL[r.status as ReqStatus]}</Badge>{r.decidedByName ? ` by ${r.decidedByName}` : ""}{r.decidedAt ? ` · ${formatIst(r.decidedAt)}` : ""}{r.detail ? ` — ${r.detail}` : ""}</li>)}
        </ul>
      </section>
    </div>
  );
}

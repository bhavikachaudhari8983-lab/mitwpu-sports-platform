import type { Metadata } from "next";
import Link from "next/link";
import { requireStaffPage } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { formatIst } from "@/lib/tournaments";
import { INSTITUTION_TYPES, INSTITUTION_TYPE_LABEL } from "@/lib/institutions";
import { REPRESENTATIVE_TYPES, REPRESENTATIVE_TYPE_LABEL, REP_STATUS_LABEL, REP_STATUS_TONE, type RepStatus } from "@/lib/representatives";
import { INSTITUTION_DOC_LABEL } from "@/lib/institution-documents";
import { myInstitutionIds } from "@/lib/permissions";
import { PageHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { DocumentUpload, PostButton, RepresentativeRequestForm } from "@/components/institutions/panels";
import { DocList } from "@/components/institutions/doc-list";

export const metadata: Metadata = { title: "My institution" };
export const dynamic = "force-dynamic";

/** Institution portal home: the institutions you represent, and your requests to represent one. */
export default async function PortalHome() {
  const me = await requireStaffPage(["REPRESENTATIVE"], "/portal");
  const [mine, requests] = await Promise.all([
    myInstitutionIds(me),
    prisma.institutionRepresentative.findMany({ where: { staffId: me.id }, include: { institution: { select: { id: true, officialName: true, status: true } }, documents: { orderBy: { createdAt: "desc" } } }, orderBy: { createdAt: "desc" } }),
  ]);
  const insts = await prisma.institution.findMany({ where: { id: { in: mine } }, select: { id: true, officialName: true, status: true, city: true } });
  const pendingInvites = await prisma.tournamentInvitation.count({ where: { institutionId: { in: mine }, status: "INVITED" } });
  const repTypes = REPRESENTATIVE_TYPES.map((t) => ({ value: t, label: REPRESENTATIVE_TYPE_LABEL[t] }));
  const open = requests.filter((r) => ["DRAFT", "SUBMITTED", "PENDING_REVIEW", "INFO_REQUESTED"].includes(r.status));
  return (
    <div className="space-y-6">
      <PageHeader title="My institution" description="Act for your institution in MIT-WPU Sports & Gymkhana tournaments: invitations, delegations and documents. Access is given only after the sports office approves your request." />
      {insts.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-xl font-semibold">Institutions you represent</h2>
          {pendingInvites > 0 && <p className="rounded-lg border border-border p-3 text-small">You have {pendingInvites} invitation(s) waiting for a response.</p>}
          <p><Link href="/portal/verification" className="font-semibold underline underline-offset-4">Confirm athletes for tournaments that ask for institution confirmation →</Link></p>
          <p><Link href="/portal/teams" className="font-semibold underline underline-offset-4">Your institution’s teams and squads →</Link></p>
          <ul className="grid gap-3 sm:grid-cols-2">
            {insts.map((i) => <li key={i.id}><Link href={`/portal/institutions/${i.id}`} className="block rounded-xl border border-border bg-surface p-4 shadow-card hover:border-border-strong"><span className="font-semibold">{i.officialName}</span><span className="block text-small text-muted">{i.city ?? ""} · {i.status === "VERIFIED" ? "verified" : `${i.status.toLowerCase()} — view only`}</span></Link></li>)}
          </ul>
        </section>
      )}
      {open.map((r) => (
        <section key={r.id} className="space-y-3 rounded-xl border border-border bg-surface p-4">
          <p><span className="font-semibold">Request to represent {r.institution.officialName}</span> <Badge tone={REP_STATUS_TONE[r.status] ?? "neutral"}>{REP_STATUS_LABEL[r.status as RepStatus] ?? r.status}</Badge></p>
          {r.institution.status === "PENDING_VERIFICATION" && <p className="text-small text-muted">The sports office is also checking the institution itself.</p>}
          {r.status === "INFO_REQUESTED" && r.requestNote && <p className="rounded-lg border border-border p-3 text-small"><span className="font-semibold">The sports office asks:</span> {r.requestNote}</p>}
          {(r.status === "DRAFT" || r.status === "INFO_REQUESTED") && <RepresentativeRequestForm repTypes={repTypes} instTypes={[]} existing={r} />}
          <div className="space-y-2">
            <p className="font-semibold">Evidence of your authority</p>
            <p className="text-small text-muted">For example an authorisation letter from your Registrar or Director of Sports. Only you and the sports office can open it.</p>
            <DocList docs={r.documents} names={new Map([[me.id, "you"]])} />
            <DocumentUpload target={{ representativeId: r.id }} types={[{ value: "REPRESENTATIVE_AUTHORIZATION", label: INSTITUTION_DOC_LABEL.REPRESENTATIVE_AUTHORIZATION }, { value: "AUTHORIZATION_LETTER", label: INSTITUTION_DOC_LABEL.AUTHORIZATION_LETTER }]} />
          </div>
          <div className="flex flex-wrap gap-2">
            {(r.status === "DRAFT" || r.status === "INFO_REQUESTED") && <PostButton endpoint="/api/portal" body={{ op: "submit-request", id: r.id }} label={r.status === "INFO_REQUESTED" ? "Send again for review" : "Submit for review"} success="Submitted" variant="primary" />}
            <PostButton endpoint="/api/portal" body={{ op: "withdraw-request", id: r.id }} label="Withdraw request" success="Withdrawn" variant="ghost" promptReason="Why are you withdrawing? (optional reason, at least 3 letters)" />
          </div>
        </section>
      ))}
      <section className="space-y-3 rounded-xl border border-border bg-surface p-4">
        <h2 className="text-xl font-semibold">{insts.length || open.length ? "Represent another institution" : "Ask to represent your institution"}</h2>
        <RepresentativeRequestForm repTypes={repTypes} instTypes={INSTITUTION_TYPES.map((t) => ({ value: t, label: INSTITUTION_TYPE_LABEL[t] }))} />
      </section>
      {requests.some((r) => !open.includes(r)) && (
        <section className="space-y-2">
          <h2 className="text-xl font-semibold">Earlier requests</h2>
          <ul className="divide-y divide-border rounded-xl border border-border text-small">
            {requests.filter((r) => !open.includes(r)).map((r) => <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 p-3"><span>{r.institution.officialName} · <Badge tone={REP_STATUS_TONE[r.status] ?? "neutral"}>{REP_STATUS_LABEL[r.status as RepStatus] ?? r.status}</Badge> {r.decisionReason || r.revokeReason ? `— ${r.decisionReason ?? r.revokeReason}` : ""} <span className="text-muted">{formatIst(r.createdAt)}</span></span>{r.status === "APPROVED" && <PostButton endpoint="/api/portal" body={{ op: "withdraw-request", id: r.id }} label="Step down" success="You no longer represent this institution" variant="ghost" promptReason="Why are you stepping down?" />}</li>)}
          </ul>
        </section>
      )}
    </div>
  );
}

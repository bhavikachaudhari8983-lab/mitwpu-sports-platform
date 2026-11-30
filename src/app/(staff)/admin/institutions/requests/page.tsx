import type { Metadata } from "next";
import Link from "next/link";
import { requireStaffPage } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { formatIst } from "@/lib/tournaments";
import { INSTITUTION_STATUS_LABEL, type InstitutionStatus } from "@/lib/institutions";
import { REP_STATUSES, REP_STATUS_LABEL, REP_STATUS_TONE, REPRESENTATIVE_TYPE_LABEL, type RepStatus } from "@/lib/representatives";
import { PageHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/feedback";
import { ActionBar, type ActionSpec } from "@/components/institutions/panels";
import { DocList } from "@/components/institutions/doc-list";

export const metadata: Metadata = { title: "Representative requests" };
export const dynamic = "force-dynamic";

/** People asking to act for an institution. Nothing is granted until a platform administrator approves. */
export default async function RequestsPage({ searchParams }: { searchParams: Promise<{ status?: string; open?: string }> }) {
  const me = await requireStaffPage(["ADMIN"], "/admin/institutions/requests");
  const { status = "WAITING", open } = await searchParams;
  const where = status === "WAITING" ? { status: { in: ["SUBMITTED", "PENDING_REVIEW", "INFO_REQUESTED"] } } : status ? { status } : {};
  const reqs = await prisma.institutionRepresentative.findMany({ where, include: { institution: { select: { id: true, officialName: true, status: true, website: true, officialEmail: true } }, documents: { orderBy: { createdAt: "desc" } } }, orderBy: { submittedAt: "asc" }, take: 100 });
  const accounts = new Map((await prisma.staffUser.findMany({ where: { id: { in: reqs.map((r) => r.staffId) } }, select: { id: true, email: true, emailVerifiedAt: true, status: true } })).map((u) => [u.id, u]));
  const uploaders = new Map((await prisma.staffUser.findMany({ where: { id: { in: reqs.flatMap((r) => r.documents.map((d) => d.uploadedById)) } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  const history = await prisma.institutionEvent.findMany({ where: { entityType: "REPRESENTATIVE", entityId: { in: reqs.map((r) => r.id) } }, orderBy: { createdAt: "asc" } });
  return (
    <div className="space-y-6">
      <p><Link href="/admin/institutions" className="text-small underline underline-offset-4">← Registry</Link></p>
      <PageHeader title="Representative requests" description="Check the person and their authority before approving. Approval gives them their institution's portal (profile, invitations, delegations, documents) and nothing else." />
      <form className="flex items-end gap-2"><label className="text-small">Show<select name="status" defaultValue={status} className="mt-1 block min-h-11 rounded-lg border border-border-strong bg-surface px-3"><option value="WAITING">Waiting (submitted, under review, info requested)</option>{REP_STATUSES.map((s) => <option key={s} value={s}>{REP_STATUS_LABEL[s]}</option>)}<option value="">All</option></select></label><button className="min-h-11 rounded-lg border border-border-strong px-4 font-medium hover:bg-surface-2">Show</button></form>
      {reqs.length === 0 ? <EmptyState title="No requests here" description="Requests appear when institution users ask to represent their institution." /> : (
        <ul className="space-y-3">
          {reqs.map((r) => {
            const acct = accounts.get(r.staffId);
            const own = r.staffId === me.id;
            const acts: ActionSpec[] = own ? [] : [
              ...(r.status === "SUBMITTED" ? [{ value: "START_REVIEW", label: "Take for review" }] : []),
              ...(["SUBMITTED", "PENDING_REVIEW"].includes(r.status) ? [{ value: "APPROVE", label: "Approve", tone: "primary" as const }, { value: "REQUEST_INFO", label: "Ask for more information", needsReason: true }] : []),
              ...(["SUBMITTED", "PENDING_REVIEW", "INFO_REQUESTED"].includes(r.status) ? [{ value: "REJECT", label: "Reject", needsReason: true, tone: "danger" as const }] : []),
              ...(r.status === "APPROVED" ? [{ value: "REVOKE", label: "Revoke", needsReason: true, tone: "danger" as const }] : []),
            ];
            return (
              <li key={r.id}>
                <details className="rounded-xl border border-border bg-surface p-4" open={open === r.id || reqs.length <= 3}>
                  <summary className="cursor-pointer"><span className="font-semibold">{r.fullName}</span> for <span className="font-semibold">{r.institution.officialName}</span> <Badge tone={REP_STATUS_TONE[r.status] ?? "neutral"}>{REP_STATUS_LABEL[r.status as RepStatus] ?? r.status}</Badge> <span className="text-small text-muted">{r.submittedAt ? `submitted ${formatIst(r.submittedAt)}` : "draft"}</span></summary>
                  <div className="mt-3 space-y-3 text-small">
                    <p>{REPRESENTATIVE_TYPE_LABEL[r.repType as keyof typeof REPRESENTATIVE_TYPE_LABEL] ?? r.repType} · {r.designation} · {r.officialEmail}{r.phone ? ` · ${r.phone}` : ""}</p>
                    <p>Account: {acct?.email ?? "—"} · {acct?.emailVerifiedAt ? "email confirmed" : "email not confirmed"} · {acct?.status.toLowerCase().replace("_", " ")}</p>
                    {r.authorizationInfo && <p>Authorised by: {r.authorizationInfo}</p>}
                    <p>Institution: <Link className="underline" href={`/admin/institutions/${r.institution.id}`}>{r.institution.officialName}</Link> — {INSTITUTION_STATUS_LABEL[r.institution.status as InstitutionStatus] ?? r.institution.status}{r.institution.status !== "VERIFIED" ? " (verify it before approving)" : ""}{r.institution.website ? ` · ${r.institution.website}` : ""}</p>
                    {r.officialEmail.split("@")[1] && r.institution.website && !r.institution.website.includes(r.officialEmail.split("@")[1]) && <p className="text-warning-fg">The email domain doesn&apos;t match the institution&apos;s website. Check before approving.</p>}
                    {r.requestNote && <p>Last question to them: {r.requestNote}</p>}
                    {r.decisionReason && <p>Decision note: {r.decisionReason}</p>}
                    <div><p className="font-semibold">Evidence</p>{r.documents.length ? <DocList docs={r.documents} names={uploaders} reviewEndpoint="/api/admin/institutions" reviewBase={{ op: "doc-review" }} /> : <p className="text-muted">No documents uploaded.</p>}</div>
                    <div><p className="font-semibold">History</p><ul className="list-disc pl-5">{history.filter((h) => h.entityId === r.id).map((h) => <li key={h.id}>{formatIst(h.createdAt)} · {h.actorName} · {h.action.toLowerCase().replace(/_/g, " ")}{h.reason ? ` — ${h.reason}` : ""}</li>)}</ul></div>
                    {own ? <p className="text-muted">This is your own request; another administrator must decide it.</p> : <ActionBar endpoint="/api/admin/institutions" actions={acts} base={{ op: "rep", id: r.id }} reasonKey="note" reasonLabel="Reason / question (the requester sees it)" successLabel="Done" />}
                  </div>
                </details>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

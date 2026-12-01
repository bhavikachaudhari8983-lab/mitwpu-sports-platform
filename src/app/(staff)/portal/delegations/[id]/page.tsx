import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireStaffPage, staffActor } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { can } from "@/lib/permissions";
import { formatIst } from "@/lib/tournaments";
import { DELEGATION_STATUS_LABEL, DELEGATION_TONE, EDITABLE, delegationFor, type DelegationStatus } from "@/lib/delegations";
import { INSTITUTION_DOC_LABEL } from "@/lib/institution-documents";
import { PageHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { DelegationEditor, DocumentUpload, PostButton } from "@/components/institutions/panels";
import { DocList } from "@/components/institutions/doc-list";

export const metadata: Metadata = { title: "Delegation" };
export const dynamic = "force-dynamic";

export default async function PortalDelegation({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const me = await requireStaffPage(["REPRESENTATIVE"], `/portal/delegations/${id}`);
  const d = await delegationFor(id, { ...staffActor(me), type: "STAFF", id: me.id, name: me.name, role: me.role }).catch(() => null);
  if (!d) notFound();
  const [events, docs, history, canEdit] = await Promise.all([
    prisma.event.findMany({ where: { tournamentId: d.tournamentId, active: true }, include: { sport: true }, orderBy: [{ sport: { name: "asc" } }, { name: "asc" }] }),
    prisma.institutionDocument.findMany({ where: { delegationId: d.id }, orderBy: { createdAt: "desc" } }),
    prisma.institutionEvent.findMany({ where: { entityType: "DELEGATION", entityId: d.id }, orderBy: { createdAt: "desc" } }),
    can(me, "delegations.create", { institutionId: d.institutionId }),
  ]);
  const editable = canEdit && EDITABLE.includes(d.status as DelegationStatus);
  const names = new Map((await prisma.staffUser.findMany({ where: { id: { in: docs.map((x) => x.uploadedById) } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  return (
    <div className="space-y-6">
      <p><Link href={`/portal/institutions/${d.institutionId}`} className="text-small underline underline-offset-4">← {d.institution.officialName}</Link></p>
      <PageHeader title={`${d.tournament.name}`} description={`Delegation of ${d.institution.officialName} (details from the institution registry)`} actions={<Badge tone={DELEGATION_TONE[d.status] ?? "neutral"}>{DELEGATION_STATUS_LABEL[d.status as DelegationStatus] ?? d.status}</Badge>} />
      {d.reviewNote && ["CORRECTION_REQUESTED", "INCOMPLETE", "REJECTED", "SUSPENDED"].includes(d.status) && <p className="rounded-lg border border-border p-3"><span className="font-semibold">The organisers say:</span> {d.reviewNote}</p>}
      {d.status === "APPROVED" && <p className="rounded-lg border border-border p-3 text-small">Your delegation is approved. Each athlete is still verified individually.</p>}
      <p><Link href={`/portal/delegations/${d.id}/registrations`} className="font-semibold underline underline-offset-4">Registrations: enter your athletes and teams →</Link></p>
      {!editable && !["APPROVED"].includes(d.status) && <p className="text-small text-muted">{d.status === "SUBMITTED" || d.status === "PENDING_VERIFICATION" ? "Submitted: the organisers are reviewing it. You can change it again if they ask for corrections." : "This delegation can't be changed now."}</p>}
      <DelegationEditor id={d.id} editable={editable} events={events.map((e) => ({ value: e.id, label: `${e.sport.name} · ${e.name}` }))}
        initial={{ name: d.name ?? "", contactName: d.contactName ?? "", contactEmail: d.contactEmail ?? "", contactPhone: d.contactPhone ?? "", plannedParticipants: d.plannedParticipants ? String(d.plannedParticipants) : "", notes: d.notes ?? "", eventIds: d.events.map((e) => e.eventId), managers: d.managers.map((m) => ({ name: m.name, email: m.email, phone: m.phone ?? "" })) }} />
      <section className="space-y-2">
        <h2 className="text-xl font-semibold">Delegation documents</h2>
        <DocList docs={docs} names={names} />
        {editable && <DocumentUpload target={{ delegationId: d.id }} types={[{ value: "DELEGATION_DECLARATION", label: INSTITUTION_DOC_LABEL.DELEGATION_DECLARATION }, { value: "TOURNAMENT_DOCUMENT", label: INSTITUTION_DOC_LABEL.TOURNAMENT_DOCUMENT }, { value: "AUTHORIZATION_LETTER", label: INSTITUTION_DOC_LABEL.AUTHORIZATION_LETTER }, { value: "OTHER", label: INSTITUTION_DOC_LABEL.OTHER }]} />}
      </section>
      {canEdit && !["WITHDRAWN", "CANCELLED"].includes(d.status) && <PostButton endpoint="/api/portal" body={{ op: "withdraw-delegation", id: d.id }} label="Withdraw from this tournament" success="Delegation withdrawn" variant="danger" promptReason="Why is your institution withdrawing?" />}
      <section className="space-y-2"><h2 className="text-xl font-semibold">History</h2><ul className="divide-y divide-border rounded-xl border border-border text-small">{history.map((h) => <li key={h.id} className="p-3">{formatIst(h.createdAt)} · {h.actorName} · {h.action.toLowerCase().replace(/_/g, " ")}{h.reason ? ` — ${h.reason}` : ""}</li>)}</ul></section>
    </div>
  );
}

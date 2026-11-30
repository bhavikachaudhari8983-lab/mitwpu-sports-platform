import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireStaffPage } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { can } from "@/lib/permissions";
import { formatIst } from "@/lib/tournaments";
import { INSTITUTION_STATUS_LABEL, INSTITUTION_TYPE_LABEL, type InstitutionStatus, type InstitutionType } from "@/lib/institutions";
import { REPRESENTATIVE_TYPE_LABEL } from "@/lib/representatives";
import { DELEGATION_STATUS_LABEL, DELEGATION_TONE, INVITATION_STATUS_LABEL, INVITATION_TONE, expireInvitations, type DelegationStatus } from "@/lib/delegations";
import { INSTITUTION_DOC_LABEL, INSTITUTION_DOC_TYPES } from "@/lib/institution-documents";
import { PageHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { DocumentUpload, InstitutionForm, PostButton, RespondInvitation } from "@/components/institutions/panels";
import { DocList } from "@/components/institutions/doc-list";

export const metadata: Metadata = { title: "Institution" };
export const dynamic = "force-dynamic";

/** The representative's view of their own institution. Anyone else gets "not found". */
export default async function PortalInstitution({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const me = await requireStaffPage(["REPRESENTATIVE"], `/portal/institutions/${id}`);
  if (!(await can(me, "institutions.view", { institutionId: id }))) notFound();
  const i = await prisma.institution.findUnique({ where: { id } });
  if (!i) notFound();
  await expireInvitations({ institutionId: id });
  const [canEdit, canDelegate, canUpload, reps, invitations, delegations, docs, openTournaments] = await Promise.all([
    can(me, "institutions.update", { institutionId: id }), can(me, "delegations.create", { institutionId: id }), can(me, "institution_documents.upload", { institutionId: id }),
    prisma.institutionRepresentative.findMany({ where: { institutionId: id, status: "APPROVED" }, select: { id: true, fullName: true, designation: true, repType: true, officialEmail: true } }),
    prisma.tournamentInvitation.findMany({ where: { institutionId: id, status: { not: "WITHDRAWN" } }, include: { tournament: { select: { id: true, name: true, startDate: true, endDate: true } } }, orderBy: { invitedAt: "desc" } }),
    prisma.delegation.findMany({ where: { institutionId: id }, include: { tournament: { select: { name: true } } }, orderBy: { createdAt: "desc" } }),
    prisma.institutionDocument.findMany({ where: { institutionId: id, representativeId: null, delegationId: null }, orderBy: { createdAt: "desc" } }),
    prisma.tournament.findMany({ where: { status: { in: ["PUBLISHED", "REGISTRATION_OPEN"] }, scope: { not: "INTERNAL" }, delegations: { none: { institutionId: id } }, invitations: { none: { institutionId: id } } }, select: { id: true, name: true, startDate: true }, orderBy: { startDate: "asc" } }),
  ]);
  const names = new Map((await prisma.staffUser.findMany({ where: { id: { in: docs.map((d) => d.uploadedById) } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  const initial = Object.fromEntries(Object.entries(i).filter(([, v]) => typeof v === "string" || v === null).map(([k, v]) => [k, (v as string | null) ?? ""]));
  return (
    <div className="space-y-6">
      <p><Link href="/portal" className="text-small underline underline-offset-4">← My institution</Link></p>
      <PageHeader title={i.officialName} description={[i.shortName, INSTITUTION_TYPE_LABEL[i.type as InstitutionType], i.city].filter(Boolean).join(" · ")} actions={<Badge tone={i.status === "VERIFIED" ? "success" : "warning"}>{INSTITUTION_STATUS_LABEL[i.status as InstitutionStatus] ?? i.status}</Badge>} />
      {i.status !== "VERIFIED" && <p className="rounded-lg border border-border p-3 text-small">Your institution is {INSTITUTION_STATUS_LABEL[i.status as InstitutionStatus]?.toLowerCase() ?? i.status} in the registry, so you can view but not change anything. Contact the MIT-WPU sports office.</p>}
      <section className="space-y-2">
        <h2 className="text-xl font-semibold">Invitations</h2>
        {invitations.length === 0 ? <p className="text-small text-muted">No invitations yet.</p> : (
          <ul className="divide-y divide-border rounded-xl border border-border">
            {invitations.map((x) => (
              <li key={x.id} className="space-y-2 p-3">
                <p><span className="font-semibold">{x.tournament.name}</span> <Badge tone={INVITATION_TONE[x.status] ?? "neutral"}>{INVITATION_STATUS_LABEL[x.status] ?? x.status}</Badge> <span className="text-small text-muted">{x.tournament.startDate ? `${x.tournament.startDate} – ${x.tournament.endDate ?? ""}` : ""}{x.deadline ? ` · respond by ${formatIst(x.deadline)}` : ""}</span></p>
                {x.message && <p className="text-small">“{x.message}”</p>}
                {x.status === "INVITED" && canDelegate && <RespondInvitation invitationId={x.id} />}
                {x.status === "EXPIRED" && <p className="text-small text-muted">The deadline passed. Ask the organisers to resend the invitation.</p>}
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="space-y-2">
        <h2 className="text-xl font-semibold">Delegations</h2>
        {delegations.length === 0 ? <p className="text-small text-muted">No delegations yet. Accept an invitation, or register for an open tournament below.</p> : (
          <ul className="divide-y divide-border rounded-xl border border-border">
            {delegations.map((d) => <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 p-3"><Link className="font-semibold underline" href={`/portal/delegations/${d.id}`}>{d.tournament.name}</Link><span><Badge tone={DELEGATION_TONE[d.status] ?? "neutral"}>{DELEGATION_STATUS_LABEL[d.status as DelegationStatus] ?? d.status}</Badge>{d.reviewNote && ["CORRECTION_REQUESTED", "INCOMPLETE", "REJECTED"].includes(d.status) ? <span className="ml-2 text-small">Organisers: {d.reviewNote}</span> : null}</span></li>)}
          </ul>
        )}
        {canDelegate && openTournaments.length > 0 && (
          <div className="space-y-2 rounded-xl border border-border p-3">
            <p className="font-semibold">Open tournaments you can register for</p>
            <ul className="space-y-2">{openTournaments.map((t) => <li key={t.id} className="flex flex-wrap items-center justify-between gap-2"><span>{t.name}{t.startDate ? ` · from ${t.startDate}` : ""}</span><PostButton endpoint="/api/portal" body={{ op: "start-delegation", tournamentId: t.id, institutionId: id }} label="Start delegation" success="Delegation started" variant="primary" redirectTo={undefined} /></li>)}</ul>
          </div>
        )}
      </section>
      <section className="space-y-2">
        <h2 className="text-xl font-semibold">Representatives</h2>
        <ul className="list-disc pl-5">{reps.map((r) => <li key={r.id}>{r.fullName} · {r.designation} ({REPRESENTATIVE_TYPE_LABEL[r.repType as keyof typeof REPRESENTATIVE_TYPE_LABEL] ?? r.repType}) · {r.officialEmail}</li>)}</ul>
        <p className="text-small text-muted">Colleagues ask for access from their own account; the sports office approves them.</p>
      </section>
      <section className="space-y-2">
        <h2 className="text-xl font-semibold">Institution documents</h2>
        <DocList docs={docs} names={names} />
        {canUpload && <DocumentUpload target={{ institutionId: id }} types={INSTITUTION_DOC_TYPES.filter((t) => !["REPRESENTATIVE_AUTHORIZATION", "DELEGATION_DECLARATION"].includes(t)).map((t) => ({ value: t, label: INSTITUTION_DOC_LABEL[t] }))} />}
      </section>
      <section className="space-y-2">
        <h2 className="text-xl font-semibold">Contact and sports-department details</h2>
        <p className="text-small text-muted">The name, type and affiliation are kept by the sports office; ask them to correct those.</p>
        {canEdit ? <InstitutionForm mode="edit" id={id} initial={initial} types={[]} parents={[]} identityLocked endpoint="/api/portal" /> : <p className="text-small text-muted">View only.</p>}
      </section>
    </div>
  );
}

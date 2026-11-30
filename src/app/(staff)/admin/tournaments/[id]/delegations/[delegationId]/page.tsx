import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireTournamentPage, staffActor } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { can } from "@/lib/permissions";
import { formatIst } from "@/lib/tournaments";
import { INSTITUTION_STATUS_LABEL, INSTITUTION_TYPE_LABEL, type InstitutionStatus, type InstitutionType } from "@/lib/institutions";
import { DELEGATION_STATUS_LABEL, DELEGATION_TONE, REVIEW_ACTIONS, delegationCounts, delegationFor, type DelegationStatus, type ReviewAction } from "@/lib/delegations";
import { PageHeader, DefinitionList } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ActionBar } from "@/components/institutions/panels";
import { DocList } from "@/components/institutions/doc-list";

export const metadata: Metadata = { title: "Delegation" };
export const dynamic = "force-dynamic";

/** One delegation, as its tournament's organisers see it. Shows the institution's public identity, not its private records. */
export default async function DelegationReviewPage({ params }: { params: Promise<{ id: string; delegationId: string }> }) {
  const { id, delegationId } = await params;
  const me = await requireTournamentPage(["delegations.view"], id, `/admin/tournaments/${id}/delegations/${delegationId}`);
  const actor = { ...staffActor(me), type: "STAFF" as const, id: me.id, name: me.name, role: me.role };
  const d = await delegationFor(delegationId, actor).catch(() => null);
  if (!d || d.tournamentId !== id) notFound();
  const [counts, events, docs, history] = await Promise.all([
    delegationCounts(d),
    prisma.event.findMany({ where: { id: { in: d.events.map((e) => e.eventId) } }, include: { sport: true } }),
    prisma.institutionDocument.findMany({ where: { delegationId: d.id }, orderBy: { createdAt: "desc" } }),
    prisma.institutionEvent.findMany({ where: { entityType: "DELEGATION", entityId: d.id }, orderBy: { createdAt: "desc" } }),
  ]);
  const names = new Map((await prisma.staffUser.findMany({ where: { id: { in: [d.leadStaffId, d.reviewedById, d.submittedById, ...docs.map((x) => x.uploadedById)].filter((x): x is string => !!x) } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  const actions = [];
  for (const [k, spec] of Object.entries(REVIEW_ACTIONS) as Array<[ReviewAction, (typeof REVIEW_ACTIONS)[ReviewAction]]>) {
    if ((spec.from as readonly string[]).includes(d.status) && (await can(me, spec.perm, { tournamentId: id }))) actions.push({ value: k, label: spec.label, needsReason: spec.reason, tone: (k === "APPROVE" || k === "REINSTATE" ? "primary" : k === "REJECT" || k === "SUSPEND" || k === "WITHDRAW" ? "danger" : "outline") as "primary" | "danger" | "outline" });
  }
  const canReviewDocs = await can(me, "institution_documents.review", { tournamentId: id });
  return (
    <div className="space-y-6">
      <p><Link href={`/admin/tournaments/${id}/institutions`} className="text-small underline underline-offset-4">← Institutions & delegations</Link></p>
      <PageHeader title={d.institution.officialName} description={`${d.tournament.name} · delegation${d.name ? ` “${d.name}”` : ""}`} actions={<Badge tone={DELEGATION_TONE[d.status] ?? "neutral"}>{DELEGATION_STATUS_LABEL[d.status as DelegationStatus] ?? d.status}</Badge>} />
      <p className="text-small text-muted">Approving a delegation confirms the institution&apos;s participation only. Each athlete&apos;s eligibility is checked separately in verification.</p>
      <ActionBar endpoint={`/api/admin/tournaments/${id}/institutions`} actions={actions} base={{ op: "review", delegationId: d.id }} reasonLabel="Reason (the institution sees this)" successLabel="Delegation updated" />
      <DefinitionList items={[
        { label: "Institution", value: `${d.institution.officialName} — ${INSTITUTION_TYPE_LABEL[d.institution.type as InstitutionType] ?? d.institution.type}, ${[d.institution.city, d.institution.state].filter(Boolean).join(", ") || "—"}` },
        { label: "Registry status", value: INSTITUTION_STATUS_LABEL[d.institution.status as InstitutionStatus] ?? d.institution.status },
        { label: "Led by", value: names.get(d.leadStaffId) ?? "—" },
        { label: "Contact", value: [d.contactName, d.contactEmail, d.contactPhone].filter(Boolean).join(" · ") || "—" },
        { label: "Expected participants", value: d.plannedParticipants ?? "—" },
        { label: "Sports / events", value: `${counts.sports} sport(s), ${counts.events} event(s)` },
        { label: "Teams / athletes linked so far", value: `${counts.teams} team(s), ${counts.participants} entr${counts.participants === 1 ? "y" : "ies"}` },
        { label: "Submitted", value: d.submittedAt ? `${formatIst(d.submittedAt)} by ${names.get(d.submittedById ?? "") ?? "—"} (declaration accepted)` : "Not yet" },
        { label: "Last review", value: d.reviewedAt ? `${formatIst(d.reviewedAt)} by ${names.get(d.reviewedById ?? "") ?? "—"}${d.reviewNote ? ` — ${d.reviewNote}` : ""}` : "—" },
        { label: "Notes from the institution", value: d.notes ?? "—" },
      ]} />
      <section className="space-y-2"><h2 className="text-xl font-semibold">Events</h2>{events.length ? <ul className="list-disc pl-5">{events.map((e) => <li key={e.id}>{e.sport.name} · {e.name}</li>)}</ul> : <p className="text-small text-muted">None chosen.</p>}</section>
      <section className="space-y-2"><h2 className="text-xl font-semibold">Team managers</h2>{d.managers.length ? <ul className="list-disc pl-5">{d.managers.map((m) => <li key={m.id}>{m.name} · {m.email}{m.phone ? ` · ${m.phone}` : ""}</li>)}</ul> : <p className="text-small text-muted">None named.</p>}</section>
      <section className="space-y-2"><h2 className="text-xl font-semibold">Documents</h2><DocList docs={docs} names={names} {...(canReviewDocs ? { reviewEndpoint: `/api/admin/tournaments/${id}/institutions`, reviewBase: { op: "doc-review" }, reviewIdKey: "documentId" } : {})} /></section>
      <section className="space-y-2"><h2 className="text-xl font-semibold">History</h2><ul className="divide-y divide-border rounded-xl border border-border text-small">{history.map((h) => <li key={h.id} className="p-3">{formatIst(h.createdAt)} · {h.actorName} · {h.action.toLowerCase().replace(/_/g, " ")}{h.fromStatus || h.toStatus ? ` (${h.fromStatus ?? "—"} → ${h.toStatus ?? "—"})` : ""}{h.reason ? ` — ${h.reason}` : ""}</li>)}</ul></section>
    </div>
  );
}

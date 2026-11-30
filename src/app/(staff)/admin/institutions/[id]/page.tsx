import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireStaffPage } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { formatIst } from "@/lib/tournaments";
import { INSTITUTION_STATUS_LABEL, INSTITUTION_STATUS_TONE, INSTITUTION_TYPES, INSTITUTION_TYPE_LABEL, VERIFICATION_METHODS, VERIFICATION_METHOD_LABEL, allowedMoves, type InstitutionStatus, type InstitutionType } from "@/lib/institutions";
import { REP_STATUS_LABEL, REP_STATUS_TONE, REPRESENTATIVE_TYPE_LABEL, type RepStatus } from "@/lib/representatives";
import { DELEGATION_STATUS_LABEL, DELEGATION_TONE, INVITATION_STATUS_LABEL, INVITATION_TONE, type DelegationStatus } from "@/lib/delegations";
import { INSTITUTION_DOC_LABEL, INSTITUTION_DOC_TYPES } from "@/lib/institution-documents";
import { PageHeader, DefinitionList } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ActionBar, DocumentUpload, InlineForm, InstitutionForm, MergeForm, type ActionSpec } from "@/components/institutions/panels";
import { DocList } from "@/components/institutions/doc-list";

export const metadata: Metadata = { title: "Institution" };
export const dynamic = "force-dynamic";

const TABS = [["overview", "Overview"], ["edit", "Edit"], ["representatives", "Representatives"], ["documents", "Documents"], ["delegations", "Delegations"], ["tournaments", "Tournaments"], ["participants", "Teams & participants"], ["history", "History"], ["merge", "Merge"]] as const;
const MOVE_LABEL = (from: string, to: InstitutionStatus): ActionSpec => {
  if (to === "VERIFIED") return from === "SUSPENDED" ? { value: to, label: "Reactivate", needsReason: true, tone: "primary" } : from === "ARCHIVED" ? { value: to, label: "Restore as verified", needsReason: true } : { value: to, label: "Verify", extra: "method", tone: "primary" };
  if (to === "REJECTED") return { value: to, label: "Reject", needsReason: true, tone: "danger" };
  if (to === "SUSPENDED") return { value: to, label: "Suspend", needsReason: true, tone: "danger" };
  if (to === "ARCHIVED") return { value: to, label: "Archive", needsReason: true };
  return { value: to, label: from === "ARCHIVED" ? "Restore (pending verification)" : from === "DRAFT" ? "Mark ready for verification" : "Send back to pending verification", needsReason: true };
};

export default async function InstitutionPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }> }) {
  const { id } = await params;
  const { tab = "overview" } = await searchParams;
  await requireStaffPage(["ADMIN"], `/admin/institutions/${id}`);
  const i = await prisma.institution.findUnique({ where: { id }, include: { parent: true, affiliates: { select: { id: true, officialName: true, status: true } }, aliases: { orderBy: { createdAt: "asc" } } } });
  if (!i) notFound();
  const merged = i.status === "MERGED" && i.mergedIntoId ? await prisma.institution.findUnique({ where: { id: i.mergedIntoId }, select: { id: true, officialName: true } }) : null;
  const ep = "/api/admin/institutions";
  const people = async (idsIn: Array<string | null | undefined>) => new Map((await prisma.staffUser.findMany({ where: { id: { in: idsIn.filter((x): x is string => !!x) } }, select: { id: true, name: true } })).map((p) => [p.id, p.name]));
  return (
    <div className="space-y-6">
      <p><Link href="/admin/institutions" className="text-small underline underline-offset-4">← Registry</Link></p>
      <PageHeader title={i.officialName} description={[i.shortName, INSTITUTION_TYPE_LABEL[i.type as InstitutionType], [i.city, i.state, i.country].filter(Boolean).join(", ")].filter(Boolean).join(" · ")} actions={<Badge tone={INSTITUTION_STATUS_TONE[i.status] ?? "neutral"}>{INSTITUTION_STATUS_LABEL[i.status as InstitutionStatus] ?? i.status}</Badge>} />
      {merged && <p className="rounded-lg border border-border p-3">This record was merged into <Link href={`/admin/institutions/${merged.id}`} className="font-semibold underline">{merged.officialName}</Link>. It is kept so older references still resolve.</p>}
      {i.statusReason && <p className="text-small text-muted">Status reason: {i.statusReason}</p>}
      {i.status !== "MERGED" && (
        <ActionBar endpoint={ep} actions={allowedMoves(i.status).map((to) => MOVE_LABEL(i.status, to))} methods={VERIFICATION_METHODS.map((m) => ({ value: m, label: VERIFICATION_METHOD_LABEL[m] }))}
          base={{ op: "status", id }} actionKey="to" successLabel="Status changed" />
      )}
      <nav aria-label="Institution sections" className="flex flex-wrap gap-2 border-b border-border pb-2">
        {TABS.map(([k, label]) => <Link key={k} href={`?tab=${k}`} aria-current={tab === k ? "page" : undefined} className={`rounded-full px-4 py-2 text-small font-medium ${tab === k ? "bg-tint text-tint-fg" : "hover:bg-surface-2"}`}>{label}</Link>)}
      </nav>
      {tab === "overview" && <Overview i={i} />}
      {tab === "edit" && <EditTab i={i} />}
      {tab === "representatives" && <Reps id={id} people={people} />}
      {tab === "documents" && <Docs id={id} people={people} />}
      {tab === "delegations" && <Dels id={id} />}
      {tab === "tournaments" && <Tours id={id} />}
      {tab === "participants" && <Participants id={id} />}
      {tab === "history" && <History id={id} />}
      {tab === "merge" && <MergeTab i={i} />}
    </div>
  );
}

type Inst = NonNullable<Awaited<ReturnType<typeof prisma.institution.findUnique>>> & { parent: { id: string; officialName: string } | null; affiliates: Array<{ id: string; officialName: string; status: string }>; aliases: Array<{ id: string; name: string; source: string }> };

function Overview({ i }: { i: Inst }) {
  const v = (x: string | null) => x || "—";
  return (
    <div className="space-y-6">
      <DefinitionList items={[
        { label: "Official name", value: i.officialName }, { label: "Short name", value: v(i.shortName) }, { label: "Type", value: INSTITUTION_TYPE_LABEL[i.type as InstitutionType] ?? i.type },
        { label: "Affiliated with", value: i.parent ? <Link className="underline" href={`/admin/institutions/${i.parent.id}`}>{i.parent.officialName}</Link> : "No affiliation" },
        { label: "Official codes", value: v(i.externalCodes) }, { label: "Website", value: i.website ? <a className="underline" href={i.website} target="_blank" rel="noreferrer noopener">{i.website}</a> : "—" },
        { label: "Official email", value: v(i.officialEmail) }, { label: "Official phone", value: v(i.officialPhone) },
        { label: "Address", value: [i.address, i.city, i.state, i.postalCode, i.country].filter(Boolean).join(", ") || "—" },
        { label: "Sports department", value: [i.sportsDeptName, i.sportsDeptEmail, i.sportsDeptPhone].filter(Boolean).join(" · ") || "—" },
        { label: "Head of sports", value: v(i.sportsHeadName) }, { label: "Sports coordinator", value: v(i.sportsCoordinatorName) },
        { label: "Official contact", value: [i.contactPersonName, i.contactPersonEmail, i.contactPersonPhone].filter(Boolean).join(" · ") || "—" },
        { label: "Verification", value: i.verifiedAt ? `${formatIst(i.verifiedAt)} — ${VERIFICATION_METHOD_LABEL[i.verificationMethod as keyof typeof VERIFICATION_METHOD_LABEL] ?? i.verificationMethod}${i.verificationNotes ? ` (${i.verificationNotes})` : ""}` : "Not verified" },
        { label: "Added", value: formatIst(i.createdAt) },
      ]} />
      <section className="space-y-2">
        <h2 className="text-xl font-semibold">Also known as</h2>
        {i.aliases.length ? <ul className="flex flex-wrap gap-2">{i.aliases.map((a) => <li key={a.id} className="rounded-full border border-border px-3 py-1 text-small">{a.name} <span className="text-muted">({a.source.toLowerCase().replace("_", " ")})</span></li>)}</ul> : <p className="text-small text-muted">No other names recorded.</p>}
        {i.status !== "MERGED" && <InlineForm endpoint="/api/admin/institutions" base={{ op: "alias", id: i.id }} label="Add another name" button="Add" field="alias" success="Name added" />}
      </section>
      {i.affiliates.length > 0 && (
        <section className="space-y-2"><h2 className="text-xl font-semibold">Affiliated institutions</h2>
          <ul className="list-disc pl-5">{i.affiliates.map((a) => <li key={a.id}><Link className="underline" href={`/admin/institutions/${a.id}`}>{a.officialName}</Link> <span className="text-small text-muted">({a.status.toLowerCase().replace("_", " ")})</span></li>)}</ul>
        </section>
      )}
    </div>
  );
}

async function EditTab({ i }: { i: Inst }) {
  if (i.status === "MERGED") return <p className="text-muted">Merged records can&apos;t be edited.</p>;
  const parents = await prisma.institution.findMany({ where: { status: { notIn: ["MERGED", "ARCHIVED", "REJECTED"] }, id: { not: i.id } }, select: { id: true, officialName: true }, orderBy: { officialName: "asc" } });
  const initial = Object.fromEntries(Object.entries(i).filter(([, v]) => typeof v === "string" || v === null).map(([k, v]) => [k, (v as string | null) ?? ""]));
  return <InstitutionForm mode="edit" id={i.id} initial={initial} types={INSTITUTION_TYPES.map((t) => ({ value: t, label: INSTITUTION_TYPE_LABEL[t] }))} parents={parents.map((p) => ({ value: p.id, label: p.officialName }))} />;
}

async function Reps({ id, people }: { id: string; people: (x: Array<string | null>) => Promise<Map<string, string>> }) {
  const reps = await prisma.institutionRepresentative.findMany({ where: { institutionId: id }, orderBy: [{ status: "asc" }, { createdAt: "desc" }] });
  const names = await people(reps.flatMap((r) => [r.decidedById, r.revokedById]));
  if (!reps.length) return <p className="text-muted">This institution has no representatives or requests yet.</p>;
  return (
    <ul className="divide-y divide-border rounded-xl border border-border">
      {reps.map((r) => (
        <li key={r.id} className="space-y-2 p-4">
          <p><span className="font-semibold">{r.fullName}</span> · {r.designation} · {REPRESENTATIVE_TYPE_LABEL[r.repType as keyof typeof REPRESENTATIVE_TYPE_LABEL] ?? r.repType} <Badge tone={REP_STATUS_TONE[r.status] ?? "neutral"}>{REP_STATUS_LABEL[r.status as RepStatus] ?? r.status}</Badge></p>
          <p className="text-small text-muted">{r.officialEmail}{r.phone ? ` · ${r.phone}` : ""} · requested {formatIst(r.createdAt)}{r.decidedAt ? ` · decided ${formatIst(r.decidedAt)} by ${names.get(r.decidedById ?? "") ?? "—"}` : ""}{r.revokedAt ? ` · revoked ${formatIst(r.revokedAt)} by ${names.get(r.revokedById ?? "") ?? "—"}: ${r.revokeReason}` : ""}</p>
          {r.status === "APPROVED" && <ActionBar endpoint="/api/admin/institutions" actions={[{ value: "REVOKE", label: "Revoke", needsReason: true, tone: "danger" }]} base={{ op: "rep", id: r.id }} reasonKey="note" successLabel="Revoked" />}
          {["SUBMITTED", "PENDING_REVIEW"].includes(r.status) && <Link href={`/admin/institutions/requests?open=${r.id}`} className="text-small underline">Review this request →</Link>}
        </li>
      ))}
    </ul>
  );
}

async function Docs({ id, people }: { id: string; people: (x: Array<string | null>) => Promise<Map<string, string>> }) {
  const docs = await prisma.institutionDocument.findMany({ where: { institutionId: id }, orderBy: { createdAt: "desc" } });
  const names = await people(docs.flatMap((d) => [d.uploadedById, d.reviewedById]));
  return (
    <div className="space-y-4">
      <DocumentUpload target={{ institutionId: id }} types={INSTITUTION_DOC_TYPES.filter((t) => t !== "REPRESENTATIVE_AUTHORIZATION" && t !== "DELEGATION_DECLARATION").map((t) => ({ value: t, label: INSTITUTION_DOC_LABEL[t] }))} />
      <DocList docs={docs} names={names} reviewEndpoint="/api/admin/institutions" reviewBase={{ op: "doc-review" }} />
    </div>
  );
}

async function Dels({ id }: { id: string }) {
  const ds = await prisma.delegation.findMany({ where: { institutionId: id }, include: { tournament: { select: { id: true, name: true, status: true } } }, orderBy: { createdAt: "desc" } });
  if (!ds.length) return <p className="text-muted">No delegations yet.</p>;
  const active = ds.filter((d) => !["WITHDRAWN", "CANCELLED", "REJECTED"].includes(d.status) && !["COMPLETED", "ARCHIVED", "CANCELLED"].includes(d.tournament.status));
  const past = ds.filter((d) => !active.includes(d));
  const row = (d: (typeof ds)[number]) => <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 p-3"><Link className="font-semibold underline" href={`/admin/tournaments/${d.tournament.id}/delegations/${d.id}`}>{d.tournament.name}</Link><span><Badge tone={DELEGATION_TONE[d.status] ?? "neutral"}>{DELEGATION_STATUS_LABEL[d.status as DelegationStatus] ?? d.status}</Badge> <span className="text-small text-muted">{d.submittedAt ? `submitted ${formatIst(d.submittedAt)}` : "not submitted"}</span></span></li>;
  return (
    <div className="space-y-4">
      <section><h2 className="mb-2 text-xl font-semibold">Active</h2>{active.length ? <ul className="divide-y divide-border rounded-xl border border-border">{active.map(row)}</ul> : <p className="text-small text-muted">None.</p>}</section>
      <section><h2 className="mb-2 text-xl font-semibold">Past</h2>{past.length ? <ul className="divide-y divide-border rounded-xl border border-border">{past.map(row)}</ul> : <p className="text-small text-muted">None.</p>}</section>
    </div>
  );
}

async function Tours({ id }: { id: string }) {
  const [inv, hosted] = await Promise.all([
    prisma.tournamentInvitation.findMany({ where: { institutionId: id }, include: { tournament: { select: { id: true, name: true } } }, orderBy: { invitedAt: "desc" } }),
    prisma.tournament.findMany({ where: { hostInstitutionId: id }, select: { id: true, name: true, season: true } }),
  ]);
  return (
    <div className="space-y-4">
      <section><h2 className="mb-2 text-xl font-semibold">Invitations</h2>
        {inv.length ? <ul className="divide-y divide-border rounded-xl border border-border">{inv.map((x) => <li key={x.id} className="flex flex-wrap justify-between gap-2 p-3"><Link className="underline" href={`/admin/tournaments/${x.tournament.id}/institutions`}>{x.tournament.name}</Link><span><Badge tone={INVITATION_TONE[x.status] ?? "neutral"}>{INVITATION_STATUS_LABEL[x.status] ?? x.status}</Badge> <span className="text-small text-muted">invited {formatIst(x.invitedAt)}{x.deadline ? ` · respond by ${formatIst(x.deadline)}` : ""}</span></span></li>)}</ul> : <p className="text-small text-muted">Not invited to any tournament.</p>}
      </section>
      <section><h2 className="mb-2 text-xl font-semibold">Hosted</h2>{hosted.length ? <ul className="list-disc pl-5">{hosted.map((t) => <li key={t.id}><Link className="underline" href={`/admin/tournaments/${t.id}`}>{t.name}</Link> ({t.season})</li>)}</ul> : <p className="text-small text-muted">None.</p>}</section>
    </div>
  );
}

async function Participants({ id }: { id: string }) {
  const [teams, athletes, total] = await Promise.all([
    prisma.team.findMany({ where: { institutionId: id }, include: { event: { include: { sport: true, tournament: { select: { name: true } } } } }, take: 50, orderBy: { createdAt: "desc" } }),
    prisma.student.findMany({ where: { institutionId: id }, select: { id: true, fullName: true, sportsId: true, status: true }, take: 50, orderBy: { updatedAt: "desc" } }),
    prisma.student.count({ where: { institutionId: id } }),
  ]);
  return (
    <div className="space-y-4">
      <p className="text-small text-muted">Records linked to this institution. Athlete documents stay on each athlete&apos;s own page, under its own access rules.</p>
      <section><h2 className="mb-2 text-xl font-semibold">Teams ({teams.length})</h2>{teams.length ? <ul className="list-disc pl-5">{teams.map((t) => <li key={t.id}>{t.name} — {t.event.sport.name} · {t.event.name}{t.event.tournament ? ` (${t.event.tournament.name})` : ""}</li>)}</ul> : <p className="text-small text-muted">None linked.</p>}</section>
      <section><h2 className="mb-2 text-xl font-semibold">Athletes ({total})</h2>{athletes.length ? <ul className="list-disc pl-5">{athletes.map((s) => <li key={s.id}><Link className="underline" href={`/admin/students/${s.id}`}>{s.fullName ?? "Unnamed applicant"}</Link>{s.sportsId ? ` · ${s.sportsId}` : ""} · {s.status.toLowerCase()}</li>)}</ul> : <p className="text-small text-muted">None linked. Link names from older records under “Names in older records”.</p>}{total > 50 && <p className="text-small text-muted">Showing the latest 50.</p>}</section>
    </div>
  );
}

async function History({ id }: { id: string }) {
  const ev = await prisma.institutionEvent.findMany({ where: { institutionId: id }, orderBy: { createdAt: "desc" }, take: 200 });
  if (!ev.length) return <p className="text-muted">No history yet.</p>;
  return (
    <ul className="divide-y divide-border rounded-xl border border-border text-small">
      {ev.map((e) => <li key={e.id} className="p-3">{formatIst(e.createdAt)} · {e.actorName} · {e.entityType.toLowerCase()} {e.action.toLowerCase().replace(/_/g, " ")}{e.fromStatus || e.toStatus ? ` (${e.fromStatus ?? "—"} → ${e.toStatus ?? "—"})` : ""}{e.reason ? ` — ${e.reason}` : ""}</li>)}
    </ul>
  );
}

async function MergeTab({ i }: { i: Inst }) {
  if (i.status === "MERGED") return <p className="text-muted">Already merged.</p>;
  const merges = await prisma.institutionMerge.findMany({ where: { OR: [{ sourceId: i.id }, { targetId: i.id }] }, orderBy: { createdAt: "desc" } });
  const others = await prisma.institution.findMany({ where: { status: { not: "MERGED" }, id: { not: i.id } }, select: { id: true, officialName: true, city: true }, orderBy: { officialName: "asc" } });
  return (
    <div className="space-y-4">
      <p className="text-small text-muted">Use this only after checking both records. Merging is refused if both institutions take part in the same tournament.</p>
      <MergeForm sourceId={i.id} options={others.map((o) => ({ value: o.id, label: `${o.officialName}${o.city ? `, ${o.city}` : ""}` }))} />
      {merges.length > 0 && <ul className="list-disc pl-5 text-small">{merges.map((m) => <li key={m.id}>{formatIst(m.createdAt)} · {m.actorName}: {m.sourceId === i.id ? "this record merged into another" : "another record merged into this one"} — {m.reason}</li>)}</ul>}
    </div>
  );
}

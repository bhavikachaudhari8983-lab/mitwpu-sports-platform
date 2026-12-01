import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireStaffPage } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { can } from "@/lib/permissions";
import { ApiError } from "@/lib/api";
import { delegationRegistrations, institutionAthletes } from "@/lib/registration-service";
import { REG_TONE, label, type RegStatus, type Viewer } from "@/lib/registration-workflow";
import { formatIst } from "@/lib/tournaments";
import { Badge } from "@/components/ui/badge";
import { PageHeader } from "@/components/ui/card";
import { InlineAction, InstitutionStart } from "@/components/registrations/panels";

export const metadata: Metadata = { title: "Registrations" };
export const dynamic = "force-dynamic";

export default async function DelegationRegistrations({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const me = await requireStaffPage(["REPRESENTATIVE"], `/portal/delegations/${id}/registrations`);
  const v: Viewer = { type: "STAFF", id: me.id, name: me.name, role: me.role };
  const data = await delegationRegistrations(id, v).catch((e) => { if (e instanceof ApiError) return null; throw e; });
  if (!data) notFound();
  const { d, entries, teams } = data;
  const [canCreate, canExport, canConfirm, athletes, events] = await Promise.all([
    can(me, "registrations.create", { institutionId: d.institutionId }), can(me, "registrations.export", { institutionId: d.institutionId }), can(me, "registrations.confirm_institution", { institutionId: d.institutionId }),
    institutionAthletes(id, v), prisma.event.findMany({ where: { tournamentId: d.tournamentId, active: true }, include: { sport: true }, orderBy: [{ sport: { name: "asc" } }, { name: "asc" }] }),
  ]);
  const listed = (e: { id: string }) => !d.events.length || d.events.some((x) => x.eventId === e.id);
  const opt = (e: (typeof events)[number]) => ({ id: e.id, label: `${e.sport.name} · ${e.name} (${e.gender.toLowerCase()})` });
  const selfRegistered = entries.filter((r) => r.type === "INDIVIDUAL" && ["SUBMITTED", "PENDING_REVIEW", "RESUBMITTED"].includes(r.status));
  return (
    <div className="space-y-6">
      <p><Link href={`/portal/delegations/${d.id}`} className="text-small underline underline-offset-4">← Delegation</Link></p>
      <PageHeader title="Registrations" description={`${d.institution.officialName} — only your institution's athletes and teams are shown and can be entered.`} actions={canExport ? <a className="text-small underline underline-offset-4" href={`/api/portal/registrations?delegation=${d.id}`}>Download CSV</a> : undefined} />
      {canCreate ? <InstitutionStart delegationId={d.id} athletes={athletes.map((a) => ({ id: a.id, label: `${a.fullName ?? "Athlete"}${a.sportsId ? ` · ${a.sportsId}` : ""}${a.status === "APPROVED" ? "" : " (not verified yet)"}` }))} events={events.filter((e) => !e.sport.isTeam && listed(e)).map(opt)} teamEvents={events.filter((e) => e.sport.isTeam && listed(e)).map(opt)} />
        : <p className="rounded-lg border border-border p-3 text-small">You can see your institution’s registrations but not add new ones: the institution must be verified and you must be an approved representative.</p>}
      {canConfirm && selfRegistered.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-xl font-semibold">Athletes who registered themselves</h2>
          <p className="text-small text-muted">Where the tournament asks for institution confirmation, confirm that each athlete represents your institution.</p>
          <ul className="divide-y divide-border rounded-xl border border-border">{selfRegistered.map((r) => <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 p-3"><span>{r.student.fullName} · {r.event.sport.name} · {r.event.name} <Badge tone={REG_TONE[r.status as RegStatus] ?? "neutral"}>{label(r.status)}</Badge></span><InlineAction endpoint="/api/registrations" body={{ op: "confirm-institution", kind: "entry", id: r.id }} label="Confirm athlete" done="Confirmed" confirmText={`Confirm that ${r.student.fullName} represents ${d.institution.officialName}?`} /></li>)}</ul>
        </section>
      )}
      <section className="space-y-2">
        <h2 className="text-xl font-semibold">Individual entries</h2>
        <ul className="divide-y divide-border rounded-xl border border-border">
          {entries.length === 0 && <li className="p-3 text-small text-muted">None yet.</li>}
          {entries.map((r) => <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 p-3"><span>{r.type === "DELEGATION" ? <Link className="font-semibold underline-offset-4 hover:underline" href={`/portal/registrations/entry/${r.id}`}>{r.student.fullName}</Link> : <span className="font-semibold">{r.student.fullName}</span>} · {r.event.sport.name} · {r.event.name}<span className="text-small text-muted">{r.regNumber ? ` · ${r.regNumber}` : ""}{r.submittedAt ? ` · ${formatIst(r.submittedAt)}` : ""}{r.type === "INDIVIDUAL" ? " · registered by the athlete" : ""}</span></span><Badge tone={REG_TONE[r.status as RegStatus] ?? "neutral"}>{label(r.status)}</Badge></li>)}
        </ul>
      </section>
      <section className="space-y-2">
        <h2 className="text-xl font-semibold">Teams</h2>
        <ul className="divide-y divide-border rounded-xl border border-border">
          {teams.length === 0 && <li className="p-3 text-small text-muted">None yet.</li>}
          {teams.map((t) => <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 p-3"><span><Link className="font-semibold underline-offset-4 hover:underline" href={`/portal/teams/${t.id}`}>{t.name}</Link> <Link className="text-small underline underline-offset-4" href={`/portal/registrations/team/${t.id}`}>(registration)</Link> · {t.event.sport.name} · {t.event.name} <span className="text-small text-muted">· {t._count.members} player(s){t.regNumber ? ` · ${t.regNumber}` : ""}</span></span><Badge tone={REG_TONE[t.status as RegStatus] ?? "neutral"}>{label(t.status)}</Badge></li>)}
        </ul>
      </section>
    </div>
  );
}

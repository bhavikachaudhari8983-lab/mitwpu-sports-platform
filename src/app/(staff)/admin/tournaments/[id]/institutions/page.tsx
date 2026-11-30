import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireTournamentPage } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { can } from "@/lib/permissions";
import { formatIst } from "@/lib/tournaments";
import { DELEGATION_STATUSES, DELEGATION_STATUS_LABEL, DELEGATION_TONE, INVITATION_STATUS_LABEL, INVITATION_TONE, expireInvitations, type DelegationStatus } from "@/lib/delegations";
import { PageHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { InviteInstitutions, PostButton } from "@/components/institutions/panels";

export const metadata: Metadata = { title: "Institutions & delegations" };
export const dynamic = "force-dynamic";

/** One tournament's invitations and delegations (its organisers and platform administrators). */
export default async function TournamentInstitutionsPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ q?: string; status?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  const me = await requireTournamentPage(["delegations.view", "invitations.view"], id, `/admin/tournaments/${id}/institutions`);
  const t = await prisma.tournament.findUnique({ where: { id } });
  if (!t) notFound();
  await expireInvitations({ tournamentId: id });
  const [canInvite, canManage, invitations, delegations] = await Promise.all([
    can(me, "invitations.create", { tournamentId: id }), can(me, "invitations.manage", { tournamentId: id }),
    prisma.tournamentInvitation.findMany({ where: { tournamentId: id }, include: { institution: { select: { officialName: true, city: true } } }, orderBy: { invitedAt: "desc" } }),
    prisma.delegation.findMany({ where: { tournamentId: id, ...(sp.status ? { status: sp.status } : {}), ...(sp.q ? { institution: { officialName: { contains: sp.q.slice(0, 80) } } } : {}) }, include: { institution: { select: { officialName: true, city: true } }, _count: { select: { events: true, managers: true, documents: true } } }, orderBy: [{ submittedAt: "desc" }, { createdAt: "desc" }] }),
  ]);
  const ep = `/api/admin/tournaments/${id}/institutions`;
  const sel = "mt-1 block min-h-11 rounded-lg border border-border-strong bg-surface px-3";
  return (
    <div className="space-y-6">
      <p><Link href={`/admin/tournaments/${id}`} className="text-small underline underline-offset-4">← {t.name}</Link></p>
      <PageHeader title="Institutions & delegations" description={`${t.name}: who is invited and which institutions have registered. Institutions come from the shared registry; each takes part through one delegation.`} />
      {t.scope === "INTERNAL" && <p className="rounded-lg border border-border p-3 text-small">This tournament is for MIT-WPU only, so other institutions can&apos;t be invited. Change who can take part in the tournament settings first.</p>}
      {canInvite && t.scope !== "INTERNAL" && <InviteInstitutions tournamentId={id} />}
      <section className="space-y-2">
        <h2 className="text-xl font-semibold">Invitations ({invitations.length})</h2>
        {invitations.length === 0 ? <p className="text-small text-muted">No institutions invited yet.</p> : (
          <ul className="divide-y divide-border rounded-xl border border-border">
            {invitations.map((x) => (
              <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
                <span><span className="font-semibold">{x.institution.officialName}</span>{x.institution.city ? `, ${x.institution.city}` : ""} <Badge tone={INVITATION_TONE[x.status] ?? "neutral"}>{INVITATION_STATUS_LABEL[x.status] ?? x.status}</Badge>
                  <span className="block text-small text-muted">Invited {formatIst(x.invitedAt)}{x.sendCount > 1 ? ` · sent ${x.sendCount} times` : ""}{x.deadline ? ` · respond by ${formatIst(x.deadline)}` : ""} · {x.emailStatus === "NOT_CONFIGURED" ? "portal only (email not set up)" : `email: ${x.emailStatus.toLowerCase()}`}{x.responseNote ? ` · note: ${x.responseNote}` : ""}</span>
                </span>
                {canManage && (x.status === "INVITED" || x.status === "EXPIRED") && <PostButton endpoint={ep} body={{ op: "resend", invitationId: x.id }} label="Resend" success="Invitation resent" />}
                {canManage && (x.status === "INVITED" || x.status === "ACCEPTED") && <PostButton endpoint={ep} body={{ op: "withdraw-invitation", invitationId: x.id }} label="Withdraw" success="Invitation withdrawn" variant="ghost" promptReason="Why is this invitation withdrawn?" />}
              </li>
            ))}
          </ul>
        )}
        {canManage && <p className="text-small text-muted">To extend an expired deadline, resend from here after changing nothing, or invite again with a new date.</p>}
      </section>
      <section className="space-y-2">
        <h2 className="text-xl font-semibold">Delegations</h2>
        <form className="flex flex-wrap items-end gap-2" role="search">
          <label className="text-small">Institution<input name="q" defaultValue={sp.q} className={sel} /></label>
          <label className="text-small">Status<select name="status" defaultValue={sp.status} className={sel}><option value="">Any</option>{DELEGATION_STATUSES.map((s) => <option key={s} value={s}>{DELEGATION_STATUS_LABEL[s]}</option>)}</select></label>
          <button className="min-h-11 rounded-lg border border-border-strong px-4 font-medium hover:bg-surface-2">Filter</button>
        </form>
        {delegations.length === 0 ? <p className="text-small text-muted">No delegations{sp.q || sp.status ? " match" : " yet"}.</p> : (
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full text-left text-small">
              <thead className="bg-surface-2"><tr><th className="p-3">Institution</th><th className="p-3">Status</th><th className="p-3">Events</th><th className="p-3">Managers</th><th className="p-3">Documents</th><th className="p-3">Submitted</th><th className="p-3">Reviewed</th></tr></thead>
              <tbody className="divide-y divide-border">{delegations.map((d) => (
                <tr key={d.id}>
                  <td className="p-3"><Link className="font-semibold underline-offset-4 hover:underline" href={`/admin/tournaments/${id}/delegations/${d.id}`}>{d.institution.officialName}</Link>{d.institution.city ? <span className="block text-muted">{d.institution.city}</span> : null}</td>
                  <td className="p-3"><Badge tone={DELEGATION_TONE[d.status] ?? "neutral"}>{DELEGATION_STATUS_LABEL[d.status as DelegationStatus] ?? d.status}</Badge></td>
                  <td className="p-3">{d._count.events}</td><td className="p-3">{d._count.managers}</td><td className="p-3">{d._count.documents}</td>
                  <td className="p-3">{d.submittedAt ? formatIst(d.submittedAt) : "—"}</td><td className="p-3">{d.reviewedAt ? formatIst(d.reviewedAt) : "—"}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

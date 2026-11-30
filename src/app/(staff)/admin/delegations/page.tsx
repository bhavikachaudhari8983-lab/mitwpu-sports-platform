import type { Metadata } from "next";
import Link from "next/link";
import { requireStaffPage } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { formatIst } from "@/lib/tournaments";
import { DELEGATION_STATUSES, DELEGATION_STATUS_LABEL, DELEGATION_TONE, type DelegationStatus } from "@/lib/delegations";
import { PageHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/feedback";

export const metadata: Metadata = { title: "Delegations" };
export const dynamic = "force-dynamic";

/** Every delegation across tournaments (platform administrators). Organisers use each tournament's own page. */
export default async function DelegationsPage({ searchParams }: { searchParams: Promise<{ q?: string; status?: string; tournamentId?: string; page?: string }> }) {
  await requireStaffPage(["ADMIN"], "/admin/delegations");
  const sp = await searchParams;
  const page = Math.max(1, Number(sp.page) || 1);
  const where = { ...(sp.status ? { status: sp.status } : {}), ...(sp.tournamentId ? { tournamentId: sp.tournamentId } : {}), ...(sp.q ? { institution: { officialName: { contains: sp.q.slice(0, 80) } } } : {}) };
  const [total, rows, tournaments] = await Promise.all([
    prisma.delegation.count({ where }),
    prisma.delegation.findMany({ where, include: { institution: { select: { officialName: true } }, tournament: { select: { id: true, name: true } } }, orderBy: [{ submittedAt: "desc" }, { createdAt: "desc" }], skip: (page - 1) * 30, take: 30 }),
    prisma.tournament.findMany({ where: { delegations: { some: {} } }, select: { id: true, name: true }, orderBy: { startDate: "desc" } }),
  ]);
  const reviewers = new Map((await prisma.staffUser.findMany({ where: { id: { in: rows.map((r) => r.reviewedById).filter((x): x is string => !!x) } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  const sel = "mt-1 block min-h-11 rounded-lg border border-border-strong bg-surface px-3";
  return (
    <div className="space-y-6">
      <PageHeader title="Delegations" description="Institutions taking part in tournaments. Reviewing a delegation never approves athletes: eligibility is checked separately." />
      <form className="flex flex-wrap items-end gap-2" role="search">
        <label className="text-small">Institution<input name="q" defaultValue={sp.q} className={sel} /></label>
        <label className="text-small">Tournament<select name="tournamentId" defaultValue={sp.tournamentId} className={sel}><option value="">Any</option>{tournaments.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
        <label className="text-small">Status<select name="status" defaultValue={sp.status} className={sel}><option value="">Any</option>{DELEGATION_STATUSES.map((s) => <option key={s} value={s}>{DELEGATION_STATUS_LABEL[s]}</option>)}</select></label>
        <button className="min-h-11 rounded-lg border border-border-strong px-4 font-medium hover:bg-surface-2">Filter</button>
      </form>
      {rows.length === 0 ? <EmptyState title="No delegations" description="Delegations appear when institutions accept invitations or register for open tournaments." /> : (
        <div className="overflow-x-auto rounded-xl border border-border">
          <table className="w-full text-left text-small">
            <thead className="bg-surface-2"><tr><th className="p-3">Institution</th><th className="p-3">Tournament</th><th className="p-3">Status</th><th className="p-3">Submitted</th><th className="p-3">Reviewed</th></tr></thead>
            <tbody className="divide-y divide-border">{rows.map((d) => (
              <tr key={d.id}>
                <td className="p-3"><Link className="font-semibold underline-offset-4 hover:underline" href={`/admin/tournaments/${d.tournament.id}/delegations/${d.id}`}>{d.institution.officialName}</Link></td>
                <td className="p-3">{d.tournament.name}</td>
                <td className="p-3"><Badge tone={DELEGATION_TONE[d.status] ?? "neutral"}>{DELEGATION_STATUS_LABEL[d.status as DelegationStatus] ?? d.status}</Badge></td>
                <td className="p-3">{d.submittedAt ? formatIst(d.submittedAt) : "—"}</td>
                <td className="p-3">{d.reviewedAt ? `${formatIst(d.reviewedAt)} · ${reviewers.get(d.reviewedById ?? "") ?? ""}` : "—"}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      <p className="text-small text-muted">{total} delegation(s){total > 30 ? ` · page ${page}` : ""}</p>
      <nav className="flex gap-2">{page > 1 && <Link className="rounded-lg border border-border-strong px-4 py-2" href={`?${new URLSearchParams({ ...sp, page: String(page - 1) } as Record<string, string>)}`}>← Previous</Link>}{page * 30 < total && <Link className="rounded-lg border border-border-strong px-4 py-2" href={`?${new URLSearchParams({ ...sp, page: String(page + 1) } as Record<string, string>)}`}>Next →</Link>}</nav>
    </div>
  );
}

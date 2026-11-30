import type { Metadata } from "next";
import Link from "next/link";
import { requireStaffPage } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { INSTITUTION_STATUS_LABEL, INSTITUTION_STATUS_TONE, INSTITUTION_TYPES, INSTITUTION_TYPE_LABEL, listInstitutions, type InstitutionStatus, type InstitutionType } from "@/lib/institutions";
import { PageHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/feedback";
import { InstitutionForm } from "@/components/institutions/panels";

export const metadata: Metadata = { title: "Institutions" };
export const dynamic = "force-dynamic";

type SP = { q?: string; type?: string; status?: string; country?: string; state?: string; city?: string; parentId?: string; page?: string; add?: string };

/** Institution registry: every institution once, searchable and filterable, 25 per page. */
export default async function InstitutionsPage({ searchParams }: { searchParams: Promise<SP> }) {
  await requireStaffPage(["ADMIN"], "/admin/institutions");
  const sp = await searchParams;
  const list = await listInstitutions({ ...sp, page: Number(sp.page) || 1 });
  const [universities, places, pendingReps, unresolvedNames, pendingInst] = await Promise.all([
    prisma.institution.findMany({ where: { status: { notIn: ["MERGED", "ARCHIVED", "REJECTED"] } }, select: { id: true, officialName: true }, orderBy: { officialName: "asc" } }),
    prisma.institution.findMany({ where: { status: { not: "MERGED" } }, distinct: ["country", "state", "city"], select: { country: true, state: true, city: true } }),
    prisma.institutionRepresentative.count({ where: { status: { in: ["SUBMITTED", "PENDING_REVIEW"] } } }),
    prisma.institutionNameMapping.count({ where: { status: { in: ["UNRESOLVED", "SUGGESTED"] } } }),
    prisma.institution.count({ where: { status: "PENDING_VERIFICATION" } }),
  ]);
  const uniq = (xs: Array<string | null>) => [...new Set(xs.filter((x): x is string => !!x))].sort();
  const qs = (patch: Partial<SP>) => `?${new URLSearchParams(Object.entries({ ...sp, ...patch }).filter(([, v]) => v) as Array<[string, string]>).toString()}`;
  const sel = "mt-1 block min-h-11 rounded-lg border border-border-strong bg-surface px-3";
  return (
    <div className="space-y-6">
      <PageHeader title="Institutions" description="The registry of universities, colleges and institutes. Every athlete, team and delegation links to one record here, never to typed names." />
      <div className="flex flex-wrap gap-2 text-small">
        <Link href="/admin/institutions/requests" className="rounded-full border border-border-strong px-4 py-2 font-medium hover:bg-surface-2">Representative requests{pendingReps ? ` (${pendingReps} waiting)` : ""}</Link>
        <Link href={qs({ status: "PENDING_VERIFICATION", page: "" })} className="rounded-full border border-border-strong px-4 py-2 font-medium hover:bg-surface-2">Pending verification ({pendingInst})</Link>
        <Link href="/admin/institutions/names" className="rounded-full border border-border-strong px-4 py-2 font-medium hover:bg-surface-2">Names in older records{unresolvedNames ? ` (${unresolvedNames} to review)` : ""}</Link>
        <Link href="/admin/delegations" className="rounded-full border border-border-strong px-4 py-2 font-medium hover:bg-surface-2">All delegations</Link>
      </div>
      <details className="rounded-xl border border-border bg-surface p-4" open={sp.add === "1"}>
        <summary className="cursor-pointer font-semibold">Add an institution</summary>
        <p className="mt-2 text-small text-muted">Search first: similar names already in the registry are shown as you type. New records start as “pending verification”.</p>
        <div className="mt-3">
          <InstitutionForm mode="create" types={INSTITUTION_TYPES.map((t) => ({ value: t, label: INSTITUTION_TYPE_LABEL[t] }))} parents={universities.map((u) => ({ value: u.id, label: u.officialName }))} />
        </div>
      </details>
      <form className="flex flex-wrap items-end gap-2" role="search">
        <label className="text-small">Search<input name="q" defaultValue={sp.q} className={sel} placeholder="Name, short name, alias, city" /></label>
        <label className="text-small">Type<select name="type" defaultValue={sp.type} className={sel}><option value="">Any</option>{INSTITUTION_TYPES.map((t) => <option key={t} value={t}>{INSTITUTION_TYPE_LABEL[t]}</option>)}</select></label>
        <label className="text-small">Status<select name="status" defaultValue={sp.status} className={sel}><option value="">Any (not merged)</option>{Object.entries(INSTITUTION_STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label className="text-small">Country<select name="country" defaultValue={sp.country} className={sel}><option value="">Any</option>{uniq(places.map((p) => p.country)).map((c) => <option key={c}>{c}</option>)}</select></label>
        <label className="text-small">State<select name="state" defaultValue={sp.state} className={sel}><option value="">Any</option>{uniq(places.map((p) => p.state)).map((c) => <option key={c}>{c}</option>)}</select></label>
        <label className="text-small">City<select name="city" defaultValue={sp.city} className={sel}><option value="">Any</option>{uniq(places.map((p) => p.city)).map((c) => <option key={c}>{c}</option>)}</select></label>
        <label className="text-small">Affiliated with<select name="parentId" defaultValue={sp.parentId} className={sel}><option value="">Any</option>{universities.map((u) => <option key={u.id} value={u.id}>{u.officialName}</option>)}</select></label>
        <button className="min-h-11 rounded-lg border border-border-strong px-4 font-medium hover:bg-surface-2">Filter</button>
      </form>
      {list.rows.length === 0 ? (
        <EmptyState title={list.total === 0 && !sp.q && !sp.status ? "The registry is empty" : "No institutions match"} description={list.total === 0 && !sp.q && !sp.status ? "Add institutions above, or create them from names found in older records." : "Change the filters."} />
      ) : (
        <>
          <p className="text-small text-muted">{list.total} institution{list.total === 1 ? "" : "s"} · page {list.page} of {list.pages}</p>
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full text-left text-small">
              <thead className="bg-surface-2"><tr><th className="p-3">Institution</th><th className="p-3">Type</th><th className="p-3">Place</th><th className="p-3">Affiliated with</th><th className="p-3">Status</th><th className="p-3">Reps</th><th className="p-3">Delegations</th></tr></thead>
              <tbody className="divide-y divide-border">
                {list.rows.map((i) => (
                  <tr key={i.id}>
                    <td className="p-3"><Link href={`/admin/institutions/${i.id}`} className="font-semibold underline-offset-4 hover:underline">{i.officialName}</Link>{i.shortName ? <span className="block text-muted">{i.shortName}</span> : null}</td>
                    <td className="p-3">{INSTITUTION_TYPE_LABEL[i.type as InstitutionType] ?? i.type}</td>
                    <td className="p-3">{[i.city, i.state, i.country].filter(Boolean).join(", ")}</td>
                    <td className="p-3">{i.parent?.officialName ?? "—"}</td>
                    <td className="p-3"><Badge tone={INSTITUTION_STATUS_TONE[i.status] ?? "neutral"}>{INSTITUTION_STATUS_LABEL[i.status as InstitutionStatus] ?? i.status}</Badge></td>
                    <td className="p-3">{i._count.representatives}</td>
                    <td className="p-3">{i._count.delegations}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <nav aria-label="Pages" className="flex gap-2">
            {list.page > 1 && <Link href={qs({ page: String(list.page - 1) })} className="rounded-lg border border-border-strong px-4 py-2">← Previous</Link>}
            {list.page < list.pages && <Link href={qs({ page: String(list.page + 1) })} className="rounded-lg border border-border-strong px-4 py-2">Next →</Link>}
          </nav>
        </>
      )}
    </div>
  );
}

import type { Metadata } from "next";
import Link from "next/link";
import { FilterPanel } from "@/components/ui/filter-panel";
import { notFound } from "next/navigation";
import { requireTournamentPage } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { can } from "@/lib/permissions";
import { caseFiltersFrom, listCases } from "@/lib/verification-actions";
import { CASE_LABEL, CASE_STATUSES, ELIGIBILITY, ELIGIBILITY_LABEL, ELIGIBILITY_TONE, REQ_LABEL, type ReqStatus } from "@/lib/verification";
import { formatIst } from "@/lib/tournaments";
import { Badge } from "@/components/ui/badge";
import { PageHeader } from "@/components/ui/card";

export const metadata: Metadata = { title: "Verification" };
export const dynamic = "force-dynamic";

export default async function VerificationDashboard({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { id } = await params;
  const sp = await searchParams;
  const me = await requireTournamentPage("verification.view", id, `/admin/tournaments/${id}/verification`);
  const t = await prisma.tournament.findUnique({ where: { id }, select: { id: true, name: true } });
  if (!t) notFound();
  const qs = new URLSearchParams(Object.entries(sp).filter((e): e is [string, string] => !!e[1]));
  const f = caseFiltersFrom(qs);
  const [list, events, institutions, reviewers, canExport] = await Promise.all([
    listCases(id, f, { type: "STAFF", id: me.id, name: me.name, role: me.role }),
    prisma.event.findMany({ where: { tournamentId: id }, include: { sport: true }, orderBy: [{ sport: { name: "asc" } }, { name: "asc" }] }),
    prisma.institution.findMany({ where: { id: { in: (await prisma.verificationCase.findMany({ where: { tournamentId: id, institutionId: { not: null } }, distinct: ["institutionId"], select: { institutionId: true } })).map((x) => x.institutionId!) } }, select: { id: true, officialName: true }, orderBy: { officialName: "asc" } }),
    prisma.staffUser.findMany({ where: { id: { in: (await prisma.verificationCase.findMany({ where: { tournamentId: id, assignedToId: { not: null } }, distinct: ["assignedToId"], select: { assignedToId: true } })).map((x) => x.assignedToId!) } }, select: { id: true, name: true } }),
    can(me, "verification.export", { tournamentId: id }),
  ]);
  const total = Object.values(list.counts.status).reduce((a, b) => a + b, 0);
  const link = (over: Record<string, string>) => { const q = new URLSearchParams(qs); for (const [k, v] of Object.entries(over)) { if (v) q.set(k, v); else q.delete(k); } q.delete("page"); return `?${q.toString()}`; };
  const tile = (label: string, n: number, href: string) => <Link href={href} className="rounded-xl border border-border p-3 hover:bg-surface-2"><p className="text-small text-muted">{label}</p><p className="text-2xl font-semibold">{n}</p></Link>;
  const pages = Math.max(1, Math.ceil(list.total / list.pageSize));
  const sel = "rounded-md border border-border bg-transparent px-2 py-1";
  return (
    <div className="space-y-6">
      <PageHeader title="Verification & eligibility" description="One case per participant, built from this tournament's published rules. Registration, verification and eligibility are shown separately." actions={canExport ? <a className="text-small underline underline-offset-4" href={`/api/admin/tournaments/${id}/verification?${qs.toString()}&export=csv`}>Download report (CSV)</a> : undefined} />
      <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-5">
        {tile("All cases", total, "?")}
        {tile("Pending", list.counts.status.PENDING ?? 0, link({ status: "PENDING" }))}
        {tile("Under review", list.counts.status.UNDER_REVIEW ?? 0, link({ status: "UNDER_REVIEW" }))}
        {tile("Verified", list.counts.status.VERIFIED ?? 0, link({ status: "VERIFIED" }))}
        {tile("Needs correction", list.counts.status.NEEDS_CORRECTION ?? 0, link({ status: "NEEDS_CORRECTION" }))}
        {tile("Rejected", list.counts.status.REJECTED ?? 0, link({ status: "REJECTED" }))}
        {tile("Eligible", list.counts.eligibility.ELIGIBLE ?? 0, link({ eligibility: "ELIGIBLE" }))}
        {tile("Ineligible", list.counts.eligibility.INELIGIBLE ?? 0, link({ eligibility: "INELIGIBLE" }))}
        {tile("Expired documents", list.counts.expired, link({ doc: "EXPIRED" }))}
        {tile("Institution confirmation pending", list.counts.institutionPending, link({ instPending: "1" }))}
      </div>
      <FilterPanel active={Object.entries(sp).filter(([k, v]) => v && !["page", "sort", "view"].includes(k)).length}>
        <form className="grid gap-2 rounded-xl border border-border p-3 text-small sm:grid-cols-4" method="get">
        <label className="flex flex-col gap-1">Search<input name="q" defaultValue={sp.q ?? ""} placeholder="Name, Sports ID, reference, institution, team" className={sel} /></label>
        <label className="flex flex-col gap-1">Event<select name="event" defaultValue={sp.event ?? ""} className={sel}><option value="">All</option>{events.map((e) => <option key={e.id} value={e.id}>{e.sport.name} · {e.name}</option>)}</select></label>
        <label className="flex flex-col gap-1">Sport<select name="sport" defaultValue={sp.sport ?? ""} className={sel}><option value="">All</option>{[...new Map(events.map((e) => [e.sportId, e.sport.name])).entries()].map(([sid, n]) => <option key={sid} value={sid}>{n}</option>)}</select></label>
        <label className="flex flex-col gap-1">Institution<select name="institution" defaultValue={sp.institution ?? ""} className={sel}><option value="">All</option>{institutions.map((i) => <option key={i.id} value={i.id}>{i.officialName}</option>)}</select></label>
        <label className="flex flex-col gap-1">Verification<select name="status" defaultValue={sp.status ?? ""} className={sel}><option value="">All</option>{CASE_STATUSES.map((s) => <option key={s} value={s}>{CASE_LABEL[s]}</option>)}</select></label>
        <label className="flex flex-col gap-1">Eligibility<select name="eligibility" defaultValue={sp.eligibility ?? ""} className={sel}><option value="">All</option>{ELIGIBILITY.map((s) => <option key={s} value={s}>{ELIGIBILITY_LABEL[s]}</option>)}</select></label>
        <label className="flex flex-col gap-1">Documents<select name="doc" defaultValue={sp.doc ?? ""} className={sel}><option value="">Any</option><option value="MISSING">Missing</option><option value="PENDING">Pending review</option><option value="REJECTED">Rejected / needs correction</option><option value="EXPIRED">Expired</option></select></label>
        <label className="flex flex-col gap-1">Assigned<select name="assigned" defaultValue={sp.assigned ?? ""} className={sel}><option value="">Anyone</option><option value="me">Me</option><option value="none">Not assigned</option>{reviewers.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
        <label className="flex flex-col gap-1">Case opened from<input type="date" name="from" defaultValue={sp.from ?? ""} className={sel} /></label>
        <label className="flex flex-col gap-1">to<input type="date" name="to" defaultValue={sp.to ?? ""} className={sel} /></label>
        <label className="flex flex-col gap-1">Priority at least<select name="priority" defaultValue={sp.priority ?? ""} className={sel}><option value="">Any</option><option value="1">Raised</option><option value="2">High</option><option value="3">Urgent</option></select></label>
        <div className="flex flex-col justify-end gap-1"><label className="flex items-center gap-2"><input type="checkbox" name="reverify" value="1" defaultChecked={sp.reverify === "1"} /> Needs reverification</label><label className="flex items-center gap-2"><input type="checkbox" name="instPending" value="1" defaultChecked={sp.instPending === "1"} /> Institution pending</label></div>
        <div className="flex items-end gap-2"><button className="rounded-md bg-primary px-3 py-1.5 font-semibold text-primary-fg" type="submit">Apply</button><Link href="?" className="underline underline-offset-4">Clear</Link></div>
      </form>
      </FilterPanel>
      <p className="text-small text-muted">{list.total} case(s){list.total > list.pageSize ? ` · page ${list.page} of ${pages}` : ""}</p>
      <div className="overflow-x-auto rounded-xl border border-border">
        <table className="w-full text-small">
          <thead className="bg-surface-2 text-left"><tr><th className="p-2">Participant</th><th className="p-2">Institution</th><th className="p-2">Verification</th><th className="p-2">Eligibility</th><th className="p-2">Requirements</th><th className="p-2">Institution confirmation</th><th className="p-2">Opened</th></tr></thead>
          <tbody className="divide-y divide-border">
            {list.rows.length === 0 && <tr><td colSpan={7} className="p-3 text-muted">No cases match. Cases open when a participant submits a registration.</td></tr>}
            {list.rows.map((c) => (
              <tr key={c.id}>
                <td className="p-2"><Link href={`/admin/tournaments/${id}/verification/${c.id}`} className="font-semibold underline-offset-4 hover:underline">{c.student.fullName}</Link><div className="text-muted">{c.student.sportsId ?? "—"}{c.priority ? ` · priority ${c.priority}` : ""}{c.needsReverification ? " · reverify" : ""}</div></td>
                <td className="p-2">{c.student.institution?.officialName ?? "—"}</td>
                <td className="p-2">{CASE_LABEL[c.status] ?? c.status}</td>
                <td className="p-2"><Badge tone={ELIGIBILITY_TONE[c.eligibility] ?? "neutral"}>{ELIGIBILITY_LABEL[c.eligibility] ?? c.eligibility}</Badge></td>
                <td className="p-2">{c.done}/{c.totalReq} done{c.missing ? ` · ${c.missing} open` : ""}</td>
                <td className="p-2">{c.institution ? REQ_LABEL[c.institution as ReqStatus] ?? c.institution : "Not required"}</td>
                <td className="p-2">{formatIst(c.createdAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {pages > 1 && <p className="flex gap-3 text-small">{list.page > 1 && <Link className="underline" href={`?${new URLSearchParams({ ...Object.fromEntries(qs), page: String(list.page - 1) })}`}>← Previous</Link>}{list.page < pages && <Link className="underline" href={`?${new URLSearchParams({ ...Object.fromEntries(qs), page: String(list.page + 1) })}`}>Next →</Link>}</p>}
    </div>
  );
}

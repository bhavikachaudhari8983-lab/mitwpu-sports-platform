import type { Metadata } from "next";
import Link from "next/link";
import { FilterPanel } from "@/components/ui/filter-panel";
import { notFound } from "next/navigation";
import { requireTournamentPage } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { can } from "@/lib/permissions";
import { filtersFrom, listRegistrations } from "@/lib/registration-review";
import { REG_STATUSES, REG_TONE, label, type RegStatus } from "@/lib/registration-workflow";
import { formatIst } from "@/lib/tournaments";
import { Badge } from "@/components/ui/badge";
import { PageHeader } from "@/components/ui/card";

export const metadata: Metadata = { title: "Registrations" };
export const dynamic = "force-dynamic";

export default async function RegistrationReview({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { id } = await params;
  const sp = await searchParams;
  const me = await requireTournamentPage("registrations.view", id, `/admin/tournaments/${id}/registrations`);
  const t = await prisma.tournament.findUnique({ where: { id }, select: { id: true, name: true } });
  if (!t) notFound();
  const qs = new URLSearchParams(Object.entries(sp).filter((e): e is [string, string] => !!e[1]));
  const f = filtersFrom(qs);
  const [list, events, institutions, canExport, counts] = await Promise.all([
    listRegistrations(id, f, { type: "STAFF", id: me.id, name: me.name, role: me.role }),
    prisma.event.findMany({ where: { tournamentId: id }, include: { sport: true }, orderBy: [{ sport: { name: "asc" } }, { name: "asc" }] }),
    prisma.institution.findMany({ where: { OR: [{ entries: { some: { tournamentId: id } } }, { teams: { some: { tournamentId: id } } }] }, select: { id: true, officialName: true }, orderBy: { officialName: "asc" } }),
    can(me, "registrations.export", { tournamentId: id }),
    Promise.all([prisma.registration.groupBy({ by: ["status"], where: { tournamentId: id }, _count: { _all: true } }), prisma.team.groupBy({ by: ["status"], where: { tournamentId: id }, _count: { _all: true } })]),
  ]);
  const byStatus = new Map<string, number>();
  for (const g of [...counts[0], ...counts[1]]) { const k = g.status === "PENDING_VERIFICATION" ? "PENDING_REVIEW" : g.status === "INCOMPLETE" ? "PENDING_DOCUMENTS" : g.status; byStatus.set(k, (byStatus.get(k) ?? 0) + g._count._all); }
  const link = (over: Record<string, string>) => { const q = new URLSearchParams(qs); for (const [k, val] of Object.entries(over)) { if (val) q.set(k, val); else q.delete(k); } return `?${q.toString()}`; };
  const pages = Math.max(1, Math.ceil(list.total / list.pageSize));
  return (
    <div className="space-y-6">
      <PageHeader title="Registrations" description="Review entries and teams. Every decision is recorded in the registration's history." actions={canExport ? <a className="text-small underline underline-offset-4" href={`/api/admin/tournaments/${id}/registrations?${qs.toString()}&export=csv`}>Download CSV (current filters)</a> : undefined} />
      <ul className="flex flex-wrap gap-2 text-small">
        <li><Link href={link({ status: "OPEN", page: "" })} className="rounded-full border border-border px-3 py-1">Waiting for review: {["SUBMITTED", "PENDING_REVIEW", "PENDING_DOCUMENTS", "CORRECTION_REQUESTED", "RESUBMITTED"].reduce((a, k) => a + (byStatus.get(k) ?? 0), 0)}</Link></li>
        {REG_STATUSES.filter((s) => byStatus.get(s)).map((s) => <li key={s}><Link href={link({ status: s, page: "" })} className="rounded-full border border-border px-3 py-1">{label(s)}: {byStatus.get(s)}</Link></li>)}
      </ul>
      <FilterPanel active={Object.entries(sp).filter(([k, v]) => v && !["page", "sort", "view"].includes(k)).length}>
        <form className="grid gap-2 rounded-xl border border-border p-3 text-small sm:grid-cols-4" method="get">
        <label className="flex flex-col gap-1">Search<input name="q" defaultValue={sp.q ?? ""} placeholder="Name, reference or Sports ID" className="rounded-md border border-border bg-transparent px-2 py-1" /></label>
        <label className="flex flex-col gap-1">Status<select name="status" defaultValue={sp.status ?? ""} className="rounded-md border border-border bg-transparent px-2 py-1"><option value="">All submitted</option><option value="OPEN">Waiting for review</option><option value="EVERYTHING">Everything (drafts too)</option>{REG_STATUSES.map((s) => <option key={s} value={s}>{label(s)}</option>)}</select></label>
        <label className="flex flex-col gap-1">Event<select name="event" defaultValue={sp.event ?? ""} className="rounded-md border border-border bg-transparent px-2 py-1"><option value="">All</option>{events.map((e) => <option key={e.id} value={e.id}>{e.sport.name} · {e.name}</option>)}</select></label>
        <label className="flex flex-col gap-1">Institution<select name="institution" defaultValue={sp.institution ?? ""} className="rounded-md border border-border bg-transparent px-2 py-1"><option value="">All</option>{institutions.map((i) => <option key={i.id} value={i.id}>{i.officialName}</option>)}</select></label>
        <label className="flex flex-col gap-1">Type<select name="type" defaultValue={sp.type ?? ""} className="rounded-md border border-border bg-transparent px-2 py-1"><option value="">All</option><option value="INDIVIDUAL">Athlete registered</option><option value="DELEGATION">Entered by institution</option><option value="TEAM">Team</option></select></label>
        <label className="flex flex-col gap-1">Submitted from<input type="date" name="from" defaultValue={sp.from ?? ""} className="rounded-md border border-border bg-transparent px-2 py-1" /></label>
        <label className="flex flex-col gap-1">Submitted to<input type="date" name="to" defaultValue={sp.to ?? ""} className="rounded-md border border-border bg-transparent px-2 py-1" /></label>
        <label className="flex flex-col gap-1">Sort<select name="sort" defaultValue={sp.sort ?? "priority"} className="rounded-md border border-border bg-transparent px-2 py-1"><option value="priority">Review priority</option><option value="submitted">Submission date</option><option value="name">Name</option></select></label>
        <label className="flex items-center gap-2"><input type="checkbox" name="missing" value="1" defaultChecked={sp.missing === "1"} /> Missing documents only</label>
        <label className="flex items-center gap-2"><input type="checkbox" name="mine" value="1" defaultChecked={sp.mine === "1"} /> Assigned to me</label>
        <div className="flex items-end gap-2"><button className="rounded-md bg-primary px-3 py-1.5 font-semibold text-primary-fg" type="submit">Apply</button><Link href="?" className="underline underline-offset-4">Clear</Link></div>
      </form>
      </FilterPanel>
      <p className="text-small text-muted">{list.total} registration(s){list.total > list.pageSize ? ` · page ${list.page} of ${pages}` : ""}</p>
      <div className="overflow-x-auto rounded-xl border border-border">
        <table className="w-full text-small">
          <thead className="bg-surface-2 text-left"><tr><th className="p-2">Registration</th><th className="p-2">Event</th><th className="p-2">Institution</th><th className="p-2">Submitted</th><th className="p-2">Status</th><th className="p-2">Needs</th></tr></thead>
          <tbody className="divide-y divide-border">
            {list.rows.length === 0 && <tr><td className="p-3 text-muted" colSpan={6}>Nothing matches these filters.</td></tr>}
            {list.rows.map((r) => (
              <tr key={`${r.kind}${r.id}`}>
                <td className="p-2"><Link className="font-semibold underline-offset-4 hover:underline" href={`/admin/tournaments/${id}/registrations/${r.kind}/${r.id}`}>{r.name}</Link><div className="text-muted">{r.ref ?? "—"} · {r.kind === "team" ? "Team" : r.type === "DELEGATION" ? "By institution" : "By athlete"}{r.priority ? ` · priority ${r.priority}` : ""}</div></td>
                <td className="p-2">{r.sport} · {r.event}</td>
                <td className="p-2">{r.institution ?? "—"}</td>
                <td className="p-2">{r.submittedAt ? formatIst(r.submittedAt) : "—"}{r.late ? <Badge tone="warning" className="ml-1">Late</Badge> : null}</td>
                <td className="p-2"><Badge tone={REG_TONE[r.status as RegStatus] ?? "neutral"}>{label(r.status)}</Badge>{r.waitlistPosition ? <div className="text-muted">#{r.waitlistPosition} on waitlist</div> : null}</td>
                <td className="p-2">{r.withdrawalRequested && <div className="text-warning-fg">Withdrawal requested</div>}{r.missing.length ? <div>Missing: {r.missing.join(", ")}</div> : null}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {pages > 1 && <p className="flex gap-3 text-small">{list.page > 1 && <Link className="underline" href={link({ page: String(list.page - 1) })}>← Previous</Link>}{list.page < pages && <Link className="underline" href={link({ page: String(list.page + 1) })}>Next →</Link>}</p>}
    </div>
  );
}

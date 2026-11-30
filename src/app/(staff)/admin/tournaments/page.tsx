import type { Metadata } from "next";
import Link from "next/link";
import { Plus } from "lucide-react";
import { requireStaffPage } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { can, isGlobalAdmin } from "@/lib/permissions";
import { SCOPE_LABEL, TOURNAMENT_SCOPES, type TournamentScope } from "@/lib/tournaments";
import { PHASES, PHASE_LABEL, PHASE_TONE } from "@/lib/tournament-lifecycle";
import { LIST_VIEWS, listTournaments, type ListFilter } from "@/lib/tournament-list";
import { applyDeadlines } from "@/lib/tournament-workflows";
import { PageHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/feedback";
import { buttonClass } from "@/components/ui/button";

export const metadata: Metadata = { title: "Tournaments" };
export const dynamic = "force-dynamic";

type SP = Record<keyof ListFilter, string | undefined>;

/** All tournaments (platform administrators) or your own (tournament staff): views, search, filters, sort, pages. */
export default async function TournamentsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const me = await requireStaffPage(["ADMIN", "OFFICIAL", "MEDICAL", "COACH"], "/admin/tournaments");
  await applyDeadlines(); // registration deadlines that passed close registration (recorded as done by the system)
  const sp = await searchParams;
  const list = await listTournaments({ ...sp, page: Number(sp.page) || 1 }, me);
  const admin = isGlobalAdmin(me);
  const [sports, seasons, hosts, organisers] = await Promise.all([
    prisma.sport.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }),
    prisma.tournament.findMany({ distinct: ["season"], select: { season: true }, orderBy: { season: "desc" } }),
    prisma.institution.findMany({ where: { hostedTournaments: { some: {} } }, select: { id: true, officialName: true } }),
    admin ? prisma.staffUser.findMany({ where: { id: { in: (await prisma.roleAssignment.findMany({ where: { status: "ACTIVE", role: { in: ["TOURNAMENT_ADMIN", "ORGANIZER"] } }, select: { staffId: true } })).map((r) => r.staffId) } }, select: { id: true, name: true } }) : Promise.resolve([]),
  ]);
  const qs = (patch: Partial<SP>) => `?${new URLSearchParams(Object.entries({ ...sp, ...patch }).filter(([, v]) => v) as Array<[string, string]>).toString()}`;
  const sel = "mt-1 block min-h-11 rounded-lg border border-border-strong bg-surface px-3";
  const view = sp.view ?? "all";
  return (
    <div className="space-y-6">
      <PageHeader title="Tournaments" description={admin ? "Every tournament, from draft to archive." : "The tournaments you have a role in."} actions={(await can(me, "tournaments.create")) ? <Link href="/admin/tournaments/new" className={buttonClass("primary", "md")}><Plus className="size-4" aria-hidden /> New tournament</Link> : undefined} />
      <nav aria-label="Views" className="flex flex-wrap gap-2">
        {Object.entries(LIST_VIEWS).map(([k, v]) => <Link key={k} href={qs({ view: k, phase: undefined, page: undefined })} aria-current={view === k ? "page" : undefined} className={`rounded-full px-4 py-2 text-small font-medium ${view === k ? "bg-tint text-tint-fg" : "border border-border-strong hover:bg-surface-2"}`}>{v.label}</Link>)}
      </nav>
      <form className="flex flex-wrap items-end gap-2" role="search">
        <input type="hidden" name="view" value={view} />
        <label className="text-small">Name or code<input name="q" defaultValue={sp.q} className={sel} /></label>
        <label className="text-small">Status<select name="phase" defaultValue={sp.phase} className={sel}><option value="">Any</option>{PHASES.map((p) => <option key={p} value={p}>{PHASE_LABEL[p]}</option>)}</select></label>
        <label className="text-small">Sport<select name="sportId" defaultValue={sp.sportId} className={sel}><option value="">Any</option>{sports.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
        <label className="text-small">Season<select name="season" defaultValue={sp.season} className={sel}><option value="">Any</option>{seasons.map((s) => <option key={s.season}>{s.season}</option>)}</select></label>
        <label className="text-small">Participation<select name="scope" defaultValue={sp.scope} className={sel}><option value="">Any</option>{TOURNAMENT_SCOPES.map((s) => <option key={s} value={s}>{SCOPE_LABEL[s]}</option>)}</select></label>
        <label className="text-small">Host<select name="hostId" defaultValue={sp.hostId} className={sel}><option value="">Any</option>{hosts.map((h) => <option key={h.id} value={h.id}>{h.officialName}</option>)}</select></label>
        {admin && <label className="text-small">Organiser<select name="organizerId" defaultValue={sp.organizerId} className={sel}><option value="">Any</option>{organisers.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></label>}
        <label className="text-small">From<input type="date" name="from" defaultValue={sp.from} className={sel} /></label>
        <label className="text-small">To<input type="date" name="to" defaultValue={sp.to} className={sel} /></label>
        <label className="text-small">Sort<select name="sort" defaultValue={sp.sort} className={sel}><option value="">Newest start date</option><option value="start-asc">Oldest start date</option><option value="name">Name</option><option value="updated">Recently changed</option></select></label>
        <button className="min-h-11 rounded-lg border border-border-strong px-4 font-medium hover:bg-surface-2">Apply</button>
      </form>
      {list.rows.length === 0 ? <EmptyState title="No tournaments here" description={admin ? "Change the view or filters, or create a tournament." : "When you are given a role in a tournament, it appears here."} /> : (
        <>
          <p className="text-small text-muted">{list.total} tournament(s) · page {list.page} of {list.pages}</p>
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full text-left text-small">
              <thead className="bg-surface-2"><tr><th className="p-3">Tournament</th><th className="p-3">Status</th><th className="p-3">Sport(s)</th><th className="p-3">Dates</th><th className="p-3">Participation · host</th><th className="p-3">Venue</th><th className="p-3">Organiser(s)</th></tr></thead>
              <tbody className="divide-y divide-border">
                {list.rows.map((r) => (
                  <tr key={r.id}>
                    <td className="p-3"><Link href={`/admin/tournaments/${r.id}`} className="font-semibold underline-offset-4 hover:underline">{r.name}</Link><span className="block font-mono text-muted">{r.code} · {r.season}</span></td>
                    <td className="p-3"><Badge tone={PHASE_TONE[r.phase]}>{r.statusText}</Badge>{r.phase === "POSTPONED" && <span className="block text-muted">{r.postponementState === "NEW_DATE_CONFIRMED" ? "new dates confirmed" : "new date pending"}</span>}<span className="block text-muted">{r.visibility.toLowerCase().replace("_", "-")}</span></td>
                    <td className="p-3">{r.sports.join(", ") || "—"}</td>
                    <td className="p-3">{r.startDate ?? "?"} – {r.endDate ?? "?"}</td>
                    <td className="p-3">{SCOPE_LABEL[r.scope as TournamentScope] ?? r.scope}{r.host ? <span className="block text-muted">{r.host}</span> : null}</td>
                    <td className="p-3">{r.venue ?? "—"}</td>
                    <td className="p-3">{r.organisers.join(", ") || <span className="text-warning-fg">none assigned</span>}</td>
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

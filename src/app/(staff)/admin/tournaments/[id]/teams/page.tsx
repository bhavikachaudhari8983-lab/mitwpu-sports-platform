import type { Metadata } from "next";
import Link from "next/link";
import { FilterPanel } from "@/components/ui/filter-panel";
import { notFound } from "next/navigation";
import { requireTournamentPage } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { can } from "@/lib/permissions";
import { listTeams, organiserOverview, SQUAD_LABEL, SQUAD_STATUSES, SQUAD_TONE } from "@/lib/squad-management";
import { InlineAction } from "@/components/registrations/panels";
import { label as regLabel } from "@/lib/registration-workflow";
import { Badge } from "@/components/ui/badge";
import { PageHeader } from "@/components/ui/card";

export const metadata: Metadata = { title: "Teams" };
export const dynamic = "force-dynamic";
const ELIG: Record<string, string> = { ALL_ELIGIBLE: "All eligible", PENDING: "Verification pending", HAS_INELIGIBLE: "Has an ineligible player", NO_PLAYERS: "No players" };

export default async function TeamsPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { id } = await params;
  const sp = await searchParams;
  const me = await requireTournamentPage("teams.view", id, `/admin/tournaments/${id}/teams`);
  const t = await prisma.tournament.findUnique({ where: { id }, select: { name: true } });
  if (!t) notFound();
  const qs = new URLSearchParams(Object.entries(sp).filter((e): e is [string, string] => !!e[1]));
  const v = { type: "STAFF" as const, id: me.id, name: me.name, role: me.role };
  const grouped = sp.view === "institution";
  const [list, ov, canManage] = await Promise.all([
    listTeams(id, { q: sp.q, institutionId: sp.institution, sportId: sp.sport, eventId: sp.event, squad: sp.squad, eligibility: sp.eligibility, review: sp.review === "1", page: Number(sp.page ?? 1) || 1 }, v, { all: grouped }),
    organiserOverview(id, v), can(me, "teams.manage", { tournamentId: id }),
  ]);
  const [events, institutions, canExport] = await Promise.all([
    prisma.event.findMany({ where: { tournamentId: id, sport: { isTeam: true } }, include: { sport: true }, orderBy: [{ sport: { name: "asc" } }, { name: "asc" }] }),
    prisma.institution.findMany({ where: { teams: { some: { tournamentId: id } } }, select: { id: true, officialName: true }, orderBy: { officialName: "asc" } }),
    can(me, "teams.export", { tournamentId: id }),
  ]);
  const tile = (label: string, n: number, href: string) => <Link href={href} className="rounded-xl border border-border p-3 hover:bg-surface-2"><p className="text-small text-muted">{label}</p><p className="text-2xl font-semibold">{n}</p></Link>;
  const byInst = new Map<string, typeof list.rows>();
  for (const r of list.rows) { const k = r.institution?.officialName ?? "No institution"; byInst.set(k, [...(byInst.get(k) ?? []), r]); }
  const sel = "rounded-md border border-border bg-transparent px-2 py-1";
  const pages = Math.max(1, Math.ceil(list.total / list.pageSize));
  return (
    <div className="space-y-6">
      <PageHeader title="Teams & squads" description="Every team with its registration and squad status. Open a team to review its squad, players and replacements." actions={canExport ? <a className="text-small underline underline-offset-4" href={`/api/admin/tournaments/${id}/teams?${qs.toString()}&export=csv`}>Download rosters (CSV)</a> : undefined} />
      <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {tile("Total teams", ov.total, "?")}{tile("Registered", ov.registered, "?")}{tile("Squads submitted", ov.submitted, "?")}{tile("Pending approval", ov.pending, "?squad=PENDING_REVIEW")}
        {tile("Approved squads", ov.approved, "?squad=APPROVED")}{tile("Incomplete squads", ov.incomplete, "?squad=INCOMPLETE")}{tile("Need corrections", ov.corrections, "?squad=CORRECTION_REQUESTED")}{tile("Pending replacements", ov.replacements, "?")}
        {tile("Eligibility problems", ov.eligibilityProblems, "?eligibility=HAS_INELIGIBLE")}{tile("Locked squads", ov.locked, "?squad=LOCKED")}{tile("Need re-review", ov.review, "?review=1")}{tile("Withdrawn / out", ov.withdrawn, "?squad=WITHDRAWN")}
      </div>
      <details className="rounded-xl border border-border p-3 text-small"><summary className="font-semibold">By institution ({ov.institutions.length})</summary>
        <table className="mt-2 w-full"><thead className="text-left"><tr><th className="p-1">Institution</th><th className="p-1">Teams</th><th className="p-1">Approved</th><th className="p-1">Pending review</th><th className="p-1">With problems</th></tr></thead><tbody>{ov.institutions.map((i) => <tr key={i.name}><td className="p-1">{i.name}</td><td className="p-1">{i.teams}</td><td className="p-1">{i.approved}</td><td className="p-1">{i.pending}</td><td className="p-1">{i.problems}</td></tr>)}</tbody></table>
      </details>
      <ul className="flex flex-wrap gap-2 text-small">{SQUAD_STATUSES.filter((s) => list.counts[s]).map((s) => <li key={s}><Link href={`?squad=${s}`} className="rounded-full border border-border px-3 py-1">{SQUAD_LABEL[s]}: {list.counts[s]}</Link></li>)}<li><Link href={grouped ? "?" : "?view=institution"} className="rounded-full border border-border px-3 py-1 font-semibold">{grouped ? "Show as one list" : "Group by institution"}</Link></li></ul>
      {canManage && <InlineAction endpoint="/api/squads" body={{ op: "lock-scope", tournamentId: id }} label="Lock approved squads…" done="Squads locked" fields={[
        { name: "sportId", label: "Only this sport (optional)", type: "select", options: [...new Map(events.map((e) => [e.sportId, e.sport.name])).entries()].map(([value, label]) => ({ value, label })) },
        { name: "eventId", label: "Only this event / category (optional)", type: "select", options: events.map((e) => ({ value: e.id, label: `${e.sport.name} · ${e.name} (${e.gender.toLowerCase()})` })) },
        { name: "teamId", label: "Only this team (optional)", type: "select", options: list.rows.map((r) => ({ value: r.id, label: r.name })) },
      ]} />}
      {canManage && <p className="text-small text-muted">Locking applies only to the scope chosen (nothing chosen = the whole tournament). Squads not yet approved are listed and left as they are.</p>}
      <FilterPanel active={Object.entries(sp).filter(([k, v]) => v && !["page", "sort", "view"].includes(k)).length}>
        <form className="grid gap-2 rounded-xl border border-border p-3 text-small sm:grid-cols-4" method="get">
        <label className="flex flex-col gap-1">Search<input name="q" defaultValue={sp.q ?? ""} placeholder="Team, reference or player" className={sel} /></label>
        <label className="flex flex-col gap-1">Institution<select name="institution" defaultValue={sp.institution ?? ""} className={sel}><option value="">All</option>{institutions.map((i) => <option key={i.id} value={i.id}>{i.officialName}</option>)}</select></label>
        <label className="flex flex-col gap-1">Sport<select name="sport" defaultValue={sp.sport ?? ""} className={sel}><option value="">All</option>{[...new Map(events.map((e) => [e.sportId, e.sport.name])).entries()].map(([sid, n]) => <option key={sid} value={sid}>{n}</option>)}</select></label>
        <label className="flex flex-col gap-1">Event / category<select name="event" defaultValue={sp.event ?? ""} className={sel}><option value="">All</option>{events.map((e) => <option key={e.id} value={e.id}>{e.sport.name} · {e.name} ({e.gender.toLowerCase()})</option>)}</select></label>
        <label className="flex flex-col gap-1">Squad status<select name="squad" defaultValue={sp.squad ?? ""} className={sel}><option value="">All</option>{SQUAD_STATUSES.map((s) => <option key={s} value={s}>{SQUAD_LABEL[s]}</option>)}</select></label>
        <label className="flex flex-col gap-1">Eligibility<select name="eligibility" defaultValue={sp.eligibility ?? ""} className={sel}><option value="">All</option>{Object.entries(ELIG).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <label className="flex items-center gap-2"><input type="checkbox" name="review" value="1" defaultChecked={sp.review === "1"} /> Needs re-review</label>
        {grouped && <input type="hidden" name="view" value="institution" />}
        <div className="flex items-end gap-2"><button className="rounded-md bg-primary px-3 py-1.5 font-semibold text-primary-fg" type="submit">Apply</button><Link href="?" className="underline underline-offset-4">Clear</Link></div>
      </form>
      </FilterPanel>
      <div className="overflow-x-auto rounded-xl border border-border">
        <table className="w-full text-small">
          <thead className="bg-surface-2 text-left"><tr><th className="p-2">Team</th><th className="p-2">Institution</th><th className="p-2">Event</th><th className="p-2">Registration</th><th className="p-2">Squad</th><th className="p-2">Players</th><th className="p-2">Eligibility</th></tr></thead>
          <tbody className="divide-y divide-border">
            {list.rows.length === 0 && <tr><td colSpan={7} className="p-3 text-muted">No teams match.</td></tr>}
            {(grouped ? [...byInst.entries()] : [["", list.rows] as const]).flatMap(([inst, rows]) => [...(grouped ? [<tr key={`h${inst}`} className="bg-surface-2"><td colSpan={7} className="p-2 font-semibold">{inst} — {rows.length} team(s)</td></tr>] : []), ...rows.map((r) => (
              <tr key={r.id}>
                <td className="p-2"><Link className="font-semibold underline-offset-4 hover:underline" href={`/admin/tournaments/${id}/teams/${r.id}`}>{r.name}</Link><div className="text-muted">{r.regNumber ?? "—"}{r.openReplacements ? ` · ${r.openReplacements} replacement request(s)` : ""}</div></td>
                <td className="p-2">{r.institution?.officialName ?? "—"}</td>
                <td className="p-2">{r.event.sport.name} · {r.event.name}</td>
                <td className="p-2">{regLabel(r.status)}</td>
                <td className="p-2"><Badge tone={SQUAD_TONE[r.squadStatus] ?? "neutral"}>{SQUAD_LABEL[r.squadStatus]}</Badge></td>
                <td className="p-2">{r.players}</td>
                <td className="p-2">{ELIG[r.eligibility]} ({r.eligible}/{r.players}){r.squadReviewNeeded ? <div className="text-warning-fg">Needs re-review</div> : null}</td>
              </tr>
            ))])}
          </tbody>
        </table>
      </div>
      {pages > 1 && <p className="flex gap-3 text-small">{list.page > 1 && <Link className="underline" href={`?${new URLSearchParams({ ...Object.fromEntries(qs), page: String(list.page - 1) })}`}>← Previous</Link>}{list.page < pages && <Link className="underline" href={`?${new URLSearchParams({ ...Object.fromEntries(qs), page: String(list.page + 1) })}`}>Next →</Link>}</p>}
    </div>
  );
}

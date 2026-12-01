import type { Metadata } from "next";
import Link from "next/link";
import { FilterPanel } from "@/components/ui/filter-panel";
import { requireAnyStaffPage } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { myTournamentIds } from "@/lib/permissions";
import { matchDay } from "@/lib/match-views";
import { OP_LABEL, OP_STATUSES } from "@/lib/match-ops";
import { formatIst } from "@/lib/tournaments";
import { AutoRefresh } from "@/components/competition/auto-refresh";
import { Badge, type Tone } from "@/components/ui/badge";
import { PageHeader } from "@/components/ui/card";

export const metadata: Metadata = { title: "Match day" };
export const dynamic = "force-dynamic";
const TONE: Record<string, Tone> = { IN_PROGRESS: "danger", PERIOD_BREAK: "warning", PAUSED: "warning", SUSPENDED: "warning", READY: "success", RESULT_APPROVED: "success", RESULT_PENDING_REVIEW: "info", DISPUTED: "danger", COMPLETED: "info", POSTPONED: "warning" };

/** Operations dashboard for tournament staff running several matches at once. */
export default async function MatchDayPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const me = await requireAnyStaffPage("/admin/match-day");
  const mine = await myTournamentIds(me);
  const tournaments = await prisma.tournament.findMany({ where: mine === "ALL" ? {} : { id: { in: mine } }, select: { id: true, name: true }, orderBy: { startDate: "desc" }, take: 50 });
  const f = { tournamentId: sp.tournament, sportId: sp.sport, eventId: sp.event, venueId: sp.venue, courtId: sp.court, status: sp.status, officialId: sp.official, date: sp.date };
  const d = await matchDay(me, f);
  const [sports, venues, officials] = await Promise.all([
    prisma.sport.findMany({ where: { events: { some: { tournamentId: mine === "ALL" ? undefined : { in: mine } } } }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    prisma.venue.findMany({ select: { id: true, name: true, courts: { select: { id: true, name: true } } }, orderBy: { name: "asc" } }),
    prisma.staffUser.findMany({ where: { active: true, role: { in: ["OFFICIAL", "ADMIN", "SUPER_ADMIN"] } }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
  ]);
  const qs = (k: string, v: string) => `?${new URLSearchParams({ ...Object.fromEntries(Object.entries(sp).filter((e): e is [string, string] => !!e[1])), [k]: v })}`;
  const tile = (label: string, n: number, href: string, tone?: string) => <Link href={href} className={`rounded-xl border p-3 hover:bg-surface-2 ${n && tone ? tone : "border-border"}`}><p className="text-small text-muted">{label}</p><p className="text-2xl font-semibold">{n}</p></Link>;
  const sel = "rounded-md border border-border bg-transparent px-2 py-1";
  const c = d.counts;
  return (
    <div className="space-y-6">
      <AutoRefresh active={c.live > 0} />
      <PageHeader title="Match day" description="Today's and upcoming matches across your tournaments: check-in, officials, live play, results, protests and device synchronisation. Live matches refresh automatically." />
      <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-7">
        {tile("Today", c.today, `?date=${new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10)}`)}{tile("Upcoming", c.upcoming, qs("status", "SCHEDULED"))}{tile("In progress", c.live, qs("status", "IN_PROGRESS"), "border-danger/50")}
        {tile("Check-in open", c.awaitingCheckIn, qs("status", "CHECK_IN_OPEN"))}{tile("Awaiting team sheets", c.awaitingSheets, qs("status", "AWAITING_TEAM_SHEETS"), "border-warning/50")}{tile("Awaiting officials", c.awaitingOfficials, qs("status", "AWAITING_OFFICIALS"), "border-warning/50")}
        {tile("Awaiting result", c.awaitingResult, qs("status", "COMPLETED"), "border-warning/50")}{tile("Pending approval", c.pendingApproval, qs("status", "RESULT_PENDING_REVIEW"), "border-warning/50")}{tile("Postponed / suspended", c.postponed, qs("status", "POSTPONED"))}
        {tile("Disputed", c.disputed, qs("status", "DISPUTED"), "border-danger/50")}{tile("Sync conflicts", c.conflicts, "#sync", "border-danger/50")}{tile("Quiet live devices", c.quietDevices, "#sync", "border-warning/50")}{tile("Uploads with problems (24 h)", c.syncFailures, "#sync", "border-warning/50")}
      </div>
      <FilterPanel active={Object.entries(sp).filter(([k, v]) => v && !["page", "sort", "view"].includes(k)).length}>
        <form className="grid gap-2 rounded-xl border border-border p-3 text-small sm:grid-cols-4" method="get">
        <label className="flex flex-col gap-1">Tournament<select name="tournament" defaultValue={sp.tournament ?? ""} className={sel}><option value="">All</option>{tournaments.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
        <label className="flex flex-col gap-1">Sport<select name="sport" defaultValue={sp.sport ?? ""} className={sel}><option value="">All</option>{sports.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
        <label className="flex flex-col gap-1">Venue<select name="venue" defaultValue={sp.venue ?? ""} className={sel}><option value="">All</option>{venues.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</select></label>
        <label className="flex flex-col gap-1">Court / field<select name="court" defaultValue={sp.court ?? ""} className={sel}><option value="">All</option>{venues.flatMap((v) => v.courts.map((ct) => <option key={ct.id} value={ct.id}>{v.name} · {ct.name}</option>))}</select></label>
        <label className="flex flex-col gap-1">Status<select name="status" defaultValue={sp.status ?? ""} className={sel}><option value="">All</option>{OP_STATUSES.map((s) => <option key={s} value={s}>{OP_LABEL[s]}</option>)}</select></label>
        <label className="flex flex-col gap-1">Official<select name="official" defaultValue={sp.official ?? ""} className={sel}><option value="">All</option>{officials.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></label>
        <label className="flex flex-col gap-1">Date<input type="date" name="date" defaultValue={sp.date ?? ""} className={sel} /></label>
        <div className="flex items-end gap-2"><button className="rounded-md bg-primary px-3 py-1.5 font-semibold text-primary-fg" type="submit">Apply</button><Link href="?" className="underline underline-offset-4">Clear</Link></div>
      </form>
      </FilterPanel>
      <div className="overflow-x-auto rounded-xl border border-border">
        <table className="w-full text-small">
          <thead className="bg-surface-2 text-left"><tr><th className="p-2">When (IST)</th><th className="p-2">Match</th><th className="p-2">Where</th><th className="p-2">Status</th><th className="p-2">Score</th><th className="p-2">Officials</th></tr></thead>
          <tbody className="divide-y divide-border">
            {d.rows.length === 0 && <tr><td colSpan={6} className="p-3 text-muted">No matches match these filters.</td></tr>}
            {d.rows.map((r) => (
              <tr key={r.id}>
                <td className="p-2">{r.scheduledAt ? formatIst(r.scheduledAt) : "No time"}</td>
                <td className="p-2"><Link className="font-semibold underline-offset-4 hover:underline" href={`/admin/matches/${r.id}`}>{r.home} v {r.away}</Link><div className="text-muted">{r.event} · {r.round} · {r.tournament}</div></td>
                <td className="p-2">{r.venue ?? "—"}</td>
                <td className="p-2"><Badge tone={TONE[r.opStatus] ?? "neutral"}>{r.opLabel}</Badge>{r.conflicts > 0 && <div className="text-danger-fg">{r.conflicts} sync conflict(s)</div>}</td>
                <td className="p-2 font-mono">{r.score ?? "—"}</td>
                <td className="p-2">{r.officials.join(", ") || <span className="text-warning-fg">None</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <section id="sync" className="space-y-2 text-small">
        <h2 className="text-lg font-semibold">Devices and synchronisation</h2>
        <p className="text-muted">A device that is offline can&apos;t report itself: the server only knows when each device last uploaded. “Quiet” = a device that scored a live match but hasn&apos;t uploaded for 5 minutes (it may be offline; its actions are kept on it).</p>
        {d.quietDevices.length > 0 && <ul>{d.quietDevices.map((q) => <li key={`${q.deviceId}${q.matchId}`}>Device {q.deviceId.slice(0, 12)} · last upload {q.lastSync ? formatIst(q.lastSync) : "—"} · <Link className="underline" href={`/admin/matches/${q.matchId}`}>match</Link></li>)}</ul>}
        {d.failedBatches.length > 0 && <ul>{d.failedBatches.map((b) => <li key={b.id}>{formatIst(b.createdAt)} · device {b.deviceId.slice(0, 12)}: {b.conflicts} action(s) held for review · <Link className="underline" href={`/admin/matches/${b.matchId}`}>review</Link></li>)}</ul>}
        {d.devices.length > 0 && <details><summary className="cursor-pointer">All devices ({d.devices.length})</summary><ul>{d.devices.map((x) => <li key={x.id}>{x.id.slice(0, 16)} · last upload {x.lastSyncAt ? formatIst(x.lastSyncAt) : "never"}</li>)}</ul></details>}
      </section>
    </div>
  );
}

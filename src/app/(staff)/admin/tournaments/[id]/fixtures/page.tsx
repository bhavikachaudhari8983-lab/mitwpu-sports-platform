import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireTournamentPage } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { FIXTURE_STATUSES, FIXTURE_STATUS_HELP, FIXTURE_STATUS_LABEL, FS_TONE, fixtureOverview, fixtureRows, type FixtureRow, type FixtureStatus } from "@/lib/fixture-views";
import { DRAW_STATUS_LABEL } from "@/lib/draws";
import { FORMAT_LABEL, type Format } from "@/lib/constants";
import { Alert, Badge } from "@/components/ui/badge";
import { PageHeader } from "@/components/ui/card";
import { PrintButton } from "@/components/admin/print-button";
import { SectionForm } from "@/components/tournaments/settings-panels";
import { DUTY_LABELS, OFFICIAL_DUTIES, configForTournament, dutiesFor } from "@/lib/match-config";
import { rulesFor } from "@/lib/sport-rules";
import { can, isGlobalAdmin } from "@/lib/permissions";

export const metadata: Metadata = { title: "Fixtures" };
export const dynamic = "force-dynamic";

const VIEWS = { list: "List", calendar: "Calendar", venue: "By venue", team: "By team / athlete" } as const;
const dayOf = (d: Date | null) => (d ? d.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", weekday: "long", day: "numeric", month: "long", year: "numeric" }) : "No date yet");
const timeOf = (d: Date | null) => (d ? d.toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" }) : "—");

function Table({ rows, tid, compact }: { rows: FixtureRow[]; tid: string; compact?: boolean }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-border">
      <table className="w-full text-small">
        <thead className="bg-surface-2 text-left"><tr><th className="p-2">#</th>{!compact && <th className="p-2">Event</th>}<th className="p-2">Round</th><th className="p-2">Fixture</th><th className="p-2">When (IST)</th><th className="p-2">Where</th><th className="p-2">Status</th><th className="p-2">Officials</th></tr></thead>
        <tbody className="divide-y divide-border">
          {rows.length === 0 && <tr><td colSpan={8} className="p-3 text-muted">No fixtures match.</td></tr>}
          {rows.map((r) => (
            <tr key={r.id}>
              <td className="p-2 font-mono"><Link className="underline" href={`/admin/matches/${r.id}`}>{r.number ?? "—"}</Link></td>
              {!compact && <td className="p-2"><Link className="underline-offset-4 hover:underline" href={`/admin/tournaments/${tid}/fixtures/${r.eventId}`}>{r.event}</Link></td>}
              <td className="p-2">{r.round}{r.group ? <div className="text-muted">Group {r.group}</div> : null}{r.division ? <div className="text-muted">{r.division}</div> : null}</td>
              <td className="p-2"><span className={r.homeKnown ? "font-semibold" : "italic text-muted"}>{r.home}</span> <span className="text-muted">v</span> <span className={r.awayKnown ? "font-semibold" : "italic text-muted"}>{r.away}</span>{r.score && <div className="font-mono">{r.score}</div>}{r.notes && <div className="text-muted">Note: {r.notes}</div>}</td>
              <td className="p-2">{r.scheduledAt ? r.when : <span className="text-muted">Not scheduled</span>}</td>
              <td className="p-2">{r.venue ? `${r.venue}${r.court ? ` · ${r.court}` : ""}` : <span className="text-muted">—</span>}</td>
              <td className="p-2"><Badge tone={FS_TONE[r.fixtureStatus]}>{r.fixtureLabel}</Badge>{r.statusReason && !r.bye && <div className="text-muted">{r.statusReason}</div>}</td>
              <td className="p-2">{r.officials.join(", ") || <span className="text-muted">—</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default async function FixturesPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { id } = await params;
  const sp = await searchParams;
  const me = await requireTournamentPage("fixtures.view", id, `/admin/tournaments/${id}/fixtures`);
  const t = await prisma.tournament.findUnique({ where: { id }, select: { name: true } });
  if (!t) notFound();
  const view = (sp.view && sp.view in VIEWS ? sp.view : "list") as keyof typeof VIEWS;
  const filters = { eventId: sp.event, status: sp.status, date: sp.date, venueId: sp.venue, entrant: sp.entrant, round: sp.round, group: sp.group, q: sp.q, published: sp.published as "yes" | "no" | undefined };
  const [ov, all, venues] = await Promise.all([
    fixtureOverview(id),
    fixtureRows(id, filters, { kind: "STAFF_ALL" }),
    prisma.venue.findMany({ where: { courts: { some: { matches: { some: { event: { tournamentId: id } } } } } }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
  ]);
  const rows = all.filter((r) => !r.bye);
  const canRules = await can(me, "tournament_settings.update", { tournamentId: id });
  const cfg = await configForTournament(id);
  const tSports = await prisma.sport.findMany({ where: { events: { some: { tournamentId: id } } }, select: { id: true, name: true, slug: true }, orderBy: { name: "asc" } });
  const qs = new URLSearchParams(Object.entries(sp).filter((e): e is [string, string] => !!e[1] && e[0] !== "view" && e[0] !== "print"));
  const entrants = new Map<string, string>();
  for (const r of rows) { if (r.homeKey) entrants.set(r.homeKey, r.home); if (r.awayKey) entrants.set(r.awayKey, r.away); }
  const sel = "rounded-md border border-border bg-transparent px-2 py-1";

  if (sp.print === "1") {
    return (
      <div className="space-y-4">
        <div className="flex items-center justify-between print:hidden"><Link href={`?${qs}`} className="text-small underline">← Back</Link><PrintButton /></div>
        <h1>{t.name}: fixtures</h1>
        <p className="text-small text-muted">Printed list ({rows.length} fixtures{Object.values(filters).some(Boolean) ? ", filtered" : ""}). Use “Save as PDF” in the print dialog for a PDF. Draft and unpublished fixtures are marked.</p>
        <Table rows={rows} tid={id} />
      </div>
    );
  }

  const groups = new Map<string, FixtureRow[]>();
  if (view === "calendar") for (const r of rows) { const k = dayOf(r.scheduledAt); groups.set(k, [...(groups.get(k) ?? []), r]); }
  if (view === "venue") for (const r of rows) { const k = r.venue ? `${r.venue}${r.court ? ` · ${r.court}` : ""}` : "No court yet"; groups.set(k, [...(groups.get(k) ?? []), r]); }
  if (view === "team") for (const r of rows) for (const [k, n] of [[r.homeKey, r.home], [r.awayKey, r.away]] as const) if (k && (!sp.entrant || sp.entrant === k)) groups.set(n, [...(groups.get(n) ?? []), r]);
  if (view === "venue" || view === "team") for (const [k, v] of groups) groups.set(k, [...v].sort((a, b) => (a.scheduledAt?.getTime() ?? 9e15) - (b.scheduledAt?.getTime() ?? 9e15)));
  const sortedGroups = [...groups.entries()].sort((a, b) => view === "calendar" ? (a[1][0].scheduledAt?.getTime() ?? 9e15) - (b[1][0].scheduledAt?.getTime() ?? 9e15) : a[0].localeCompare(b[0]));

  return (
    <div className="space-y-6">
      <PageHeader title="Fixtures & draws" description="Every event's draw and fixtures. Only published fixtures are visible to the public, teams and athletes. Open an event to set its format, check readiness, make and publish the draw, and schedule." actions={
        <span className="flex flex-wrap gap-3 text-small">
          <a className="underline underline-offset-4" href={`/api/admin/tournaments/${id}/fixtures?${qs}&export=csv`}>Download CSV (opens in Excel)</a>
          <Link className="underline underline-offset-4" href={`?${qs}&print=1`}>Printable list / PDF</Link>
          {isGlobalAdmin(me) && <Link className="underline underline-offset-4" href={`/admin/venues`}>Venues & courts</Link>}
        </span>
      } />

      {canRules && (
        <details className="rounded-xl border border-border p-3">
          <summary className="cursor-pointer font-semibold">Match-day rules (approval, scoring devices, team sheets, officials, protests)</summary>
          <div className="mt-3">
            <SectionForm endpoint={`/api/admin/tournaments/${id}/fixtures`} body={{ op: "match-ops" }} submitLabel="Save match-day rules"
              fields={[
                { name: "config.independentApproval", label: "Results must be approved by someone other than the submitter", type: "checkbox" },
                { name: "config.provisionalProgression", label: "Advance winners on submission, before approval (provisional)", type: "checkbox" },
                { name: "config.scoringMode", label: "Scoring devices", type: "select", required: true, options: [{ value: "PRIMARY_DEVICE", label: "One primary device per match (others held for review)" }, { value: "MULTI_DEVICE", label: "Several assigned scorers' devices (possible duplicates held)" }] },
                { name: "config.requireTeamSheets", label: "Team sports need both approved team sheets before Ready", type: "checkbox" },
                { name: "config.requireOfficialConfirmation", label: "Officials must confirm their assignment before Ready", type: "checkbox" },
                { name: "config.lineupChangesBeforeStart", label: "Lineups may change (re-approval needed) until the start", type: "checkbox" },
                { name: "config.publicLiveScores", label: "Show live scores publicly (published fixtures only)", type: "checkbox" },
                { name: "config.disputesEnabled", label: "Protests may be lodged", type: "checkbox" },
                { name: "config.checkInOpensMinutes", label: "Check-in opens / reminder goes out (minutes before the start)", type: "number" },
                { name: "config.disputeWindowMinutes", label: "Protest window after the result is submitted (minutes)", type: "number" },
                ...tSports.map((sp) => ({ name: `config.roles_${sp.id}`, label: `Official duties for ${sp.name}`, type: "multi" as const, options: OFFICIAL_DUTIES.map((d) => ({ value: d, label: DUTY_LABELS[d] })) })),
              ]}
              initial={{
                "config.independentApproval": cfg.independentApproval, "config.provisionalProgression": cfg.provisionalProgression, "config.scoringMode": cfg.scoringMode,
                "config.requireTeamSheets": cfg.requireTeamSheets, "config.requireOfficialConfirmation": cfg.requireOfficialConfirmation, "config.lineupChangesBeforeStart": cfg.lineupChangesBeforeStart,
                "config.publicLiveScores": cfg.publicLiveScores, "config.disputesEnabled": cfg.disputesEnabled, "config.checkInOpensMinutes": String(cfg.checkInOpensMinutes), "config.disputeWindowMinutes": String(cfg.disputeWindowMinutes),
                ...Object.fromEntries(tSports.map((sp) => [`config.roles_${sp.id}`, dutiesFor(cfg, sp.id, rulesFor(sp.slug).model)])),
              }} />
          </div>
        </details>
      )}

      <section aria-labelledby="events-h" className="space-y-2">
        <h2 id="events-h" className="text-lg font-semibold">Events</h2>
        <div className="overflow-x-auto rounded-xl border border-border">
          <table className="w-full text-small">
            <thead className="bg-surface-2 text-left"><tr><th className="p-2">Event</th><th className="p-2">Format</th><th className="p-2">Draw</th><th className="p-2">Fixtures</th><th className="p-2">Not scheduled</th><th className="p-2">Not published</th><th className="p-2">By status</th></tr></thead>
            <tbody className="divide-y divide-border">
              {ov.perEvent.map((e) => (
                <tr key={e.id}>
                  <td className="p-2"><Link className="font-semibold underline-offset-4 hover:underline" href={`/admin/tournaments/${id}/fixtures/${e.id}`}>{e.name}</Link></td>
                  <td className="p-2">{e.format ? FORMAT_LABEL[e.format as Format] ?? e.format : <span className="text-warning-fg">Not set</span>}</td>
                  <td className="p-2">{e.draw ? <Badge tone={e.draw.status === "PUBLISHED" ? "success" : e.draw.status === "DRAFT" ? "neutral" : "info"}>v{e.draw.version} · {DRAW_STATUS_LABEL[e.draw.status]}</Badge> : <span className="text-muted">No draw</span>}</td>
                  <td className="p-2">{e.total}{e.heats ? ` (+${e.heats} heats)` : ""}</td>
                  <td className="p-2">{e.unscheduled || "—"}</td>
                  <td className="p-2">{e.unpublished || "—"}</td>
                  <td className="p-2 text-muted">{Object.entries(e.counts).map(([k, n]) => `${FIXTURE_STATUS_LABEL[k as FixtureStatus]} ${n}`).join(" · ") || "—"}</td>
                </tr>
              ))}
              {ov.perEvent.length === 0 && <tr><td colSpan={7} className="p-3 text-muted">This tournament has no events yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>

      {ov.conflicts.length > 0 && <Alert tone="warning" title={`${ov.conflicts.length} schedule conflict${ov.conflicts.length === 1 ? "" : "s"}`}><ul className="list-disc pl-5">{ov.conflicts.slice(0, 10).map((c, i) => <li key={i}>{c.text}</li>)}</ul></Alert>}

      <ul className="flex flex-wrap gap-2 text-small" aria-label="Fixtures by status">
        {FIXTURE_STATUSES.filter((s) => ov.totals[s]).map((s) => <li key={s}><Link title={FIXTURE_STATUS_HELP[s]} href={`?${new URLSearchParams({ ...Object.fromEntries(qs), status: s, view })}`} className="rounded-full border border-border px-3 py-1">{FIXTURE_STATUS_LABEL[s]}: {ov.totals[s]}</Link></li>)}
        <li className="text-muted">Total {ov.total}</li>
      </ul>

      <form className="grid gap-2 rounded-xl border border-border p-3 text-small sm:grid-cols-4" method="get">
        <input type="hidden" name="view" value={view} />
        <label className="flex flex-col gap-1">Search<input name="q" defaultValue={sp.q ?? ""} placeholder="Team, athlete, round" className={sel} /></label>
        <label className="flex flex-col gap-1">Event<select name="event" defaultValue={sp.event ?? ""} className={sel}><option value="">All</option>{ov.perEvent.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select></label>
        <label className="flex flex-col gap-1">Status<select name="status" defaultValue={sp.status ?? ""} className={sel}><option value="">All</option>{FIXTURE_STATUSES.map((s) => <option key={s} value={s}>{FIXTURE_STATUS_LABEL[s]}</option>)}</select></label>
        <label className="flex flex-col gap-1">Date<input type="date" name="date" defaultValue={sp.date ?? ""} className={sel} /></label>
        <label className="flex flex-col gap-1">Venue<select name="venue" defaultValue={sp.venue ?? ""} className={sel}><option value="">All</option>{venues.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</select></label>
        <label className="flex flex-col gap-1">Team / athlete<select name="entrant" defaultValue={sp.entrant ?? ""} className={sel}><option value="">All</option>{[...entrants.entries()].sort((a, b) => a[1].localeCompare(b[1])).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></label>
        <label className="flex flex-col gap-1">Published<select name="published" defaultValue={sp.published ?? ""} className={sel}><option value="">All</option><option value="yes">Published</option><option value="no">Not published</option></select></label>
        <div className="flex items-end gap-2"><button className="rounded-md bg-primary px-3 py-1.5 font-semibold text-primary-fg" type="submit">Apply</button><Link href={`?view=${view}`} className="underline underline-offset-4">Clear</Link></div>
      </form>

      <nav aria-label="Views" className="flex flex-wrap gap-2 text-small">
        {Object.entries(VIEWS).map(([k, l]) => <Link key={k} href={`?${new URLSearchParams({ ...Object.fromEntries(qs), view: k })}`} aria-current={view === k ? "page" : undefined} className={`rounded-full border px-3 py-1 ${view === k ? "border-fg font-semibold" : "border-border"}`}>{l}</Link>)}
        <span className="text-muted">Brackets and group tables are on each event&apos;s page.</span>
      </nav>

      {view === "list" ? <Table rows={rows} tid={id} /> : (
        <div className="space-y-6">
          {sortedGroups.length === 0 && <p className="text-muted">No fixtures match.</p>}
          {sortedGroups.map(([k, rs]) => (
            <section key={k} className="space-y-2">
              <h3 className="font-semibold">{k} <span className="font-normal text-muted">· {rs.length} fixture{rs.length === 1 ? "" : "s"}</span></h3>
              {view === "calendar" ? (
                <ul className="divide-y divide-border rounded-xl border border-border text-small">
                  {rs.map((r) => <li key={r.id} className="flex flex-wrap items-center gap-3 p-2"><span className="w-14 font-mono">{timeOf(r.scheduledAt)}</span><span className="min-w-40 flex-1"><strong>{r.home}</strong> v <strong>{r.away}</strong> <span className="text-muted">· {r.event} · {r.round}</span></span><span className="text-muted">{r.venue ? `${r.venue}${r.court ? ` · ${r.court}` : ""}` : "No court"}</span><Badge tone={FS_TONE[r.fixtureStatus]}>{r.fixtureLabel}</Badge></li>)}
                </ul>
              ) : <Table rows={rs} tid={id} />}
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

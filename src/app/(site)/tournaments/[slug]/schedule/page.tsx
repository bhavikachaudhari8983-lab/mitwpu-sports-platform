import type { Metadata } from "next";
import Link from "next/link";
import { loadPortal, portalMetadata } from "@/lib/portal-page";
import { publicMatches, type PublicMatchRow } from "@/lib/public-portal";
import { PortalShell } from "@/components/portal/portal-shell";
import { PublicMatchList } from "@/components/portal/match-list";
import { AutoRefresh } from "@/components/competition/auto-refresh";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";
type P = { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | undefined>> };
export async function generateMetadata({ params, searchParams }: P): Promise<Metadata> {
  return portalMetadata((await params).slug, await searchParams, { title: "Schedule", path: "/schedule" });
}
const istDay = (d: Date) => new Date(d.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);
const label = (d: string) => new Date(`${d}T00:00:00+05:30`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
const VIEWS = { day: "By day", venue: "By venue / court", all: "Full list" } as const;

/** Public schedule: day by day (with day navigation), by venue and court, or the full list; filters; changes flagged. */
export default async function SchedulePage({ params, searchParams }: P) {
  const sp = await searchParams;
  const ctx = await loadPortal((await params).slug, sp, "/schedule");
  const all = await publicMatches(ctx.t.id, { eventId: sp.event, venueId: sp.venue, round: sp.round, group: sp.group, teamId: sp.team, status: sp.changed === "1" ? "changed" : undefined });
  const days = [...new Set(all.filter((m) => m.scheduledAt).map((m) => istDay(m.scheduledAt!)))].sort();
  const today = istDay(new Date());
  const view = (sp.view && sp.view in VIEWS ? sp.view : "day") as keyof typeof VIEWS;
  const day = sp.date && days.includes(sp.date) ? sp.date : days.find((d) => d >= today) ?? days[days.length - 1];
  const shown = view === "day" ? all.filter((m) => m.scheduledAt && istDay(m.scheduledAt) === day) : all;
  const unscheduled = all.filter((m) => !m.scheduledAt);
  const keep = (extra: Record<string, string | undefined>) => {
    const q = new URLSearchParams(Object.entries({ ...sp, ...extra }).filter((e): e is [string, string] => !!e[1]));
    return `?${q}`;
  };
  const opt = (rows: PublicMatchRow[], key: "eventId" | "venueId" | "round" | "group", labelOf: (m: PublicMatchRow) => string | null) => [...new Map(rows.filter((m) => m[key]).map((m) => [m[key] as string, labelOf(m) ?? ""])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  const base = await publicMatches(ctx.t.id); // options come from every published fixture
  const sel = "rounded-lg border border-border bg-surface px-2 py-1.5";
  const byVenue = new Map<string, PublicMatchRow[]>();
  if (view === "venue") for (const m of shown) { const k = m.venue ? `${m.venue}${m.court ? ` · ${m.court}` : ""}` : "Venue to be announced"; byVenue.set(k, [...(byVenue.get(k) ?? []), m]); }
  const changedCount = base.filter((m) => m.changed).length;
  return (
    <PortalShell ctx={ctx} active="/schedule">
      <AutoRefresh active={all.some((m) => m.live)} seconds={30} />
      <div className="space-y-5">
        <details open={!!(sp.event || sp.venue || sp.round || sp.group || sp.changed)} className="rounded-xl border border-border p-3 [&[open]>summary]:mb-2">
        <summary className="cursor-pointer text-small font-semibold">Filter the schedule{changedCount ? ` · ${changedCount} changed` : ""}</summary>
        <form method="get" className="flex flex-wrap items-end gap-2 text-small" aria-label="Filter the schedule">
          {ctx.preview && <input type="hidden" name="preview" value="1" />}
          <input type="hidden" name="view" value={view} />
          <label className="flex flex-col gap-1">Event<select name="event" defaultValue={sp.event ?? ""} className={sel}><option value="">All events</option>{opt(base, "eventId", (m) => m.event).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
          <label className="flex flex-col gap-1">Venue<select name="venue" defaultValue={sp.venue ?? ""} className={sel}><option value="">All venues</option>{opt(base, "venueId", (m) => m.venue).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
          <label className="flex flex-col gap-1">Round<select name="round" defaultValue={sp.round ?? ""} className={sel}><option value="">All rounds</option>{opt(base, "round", (m) => m.round).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
          {base.some((m) => m.group) && <label className="flex flex-col gap-1">Group<select name="group" defaultValue={sp.group ?? ""} className={sel}><option value="">All groups</option>{opt(base, "group", (m) => `Group ${m.group}`).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>}
          <label className="flex items-center gap-2 pb-1.5"><input type="checkbox" name="changed" value="1" defaultChecked={sp.changed === "1"} /> Changed only{changedCount ? ` (${changedCount})` : ""}</label>
          <button className="rounded-lg bg-primary px-3 py-1.5 font-semibold text-primary-fg" type="submit">Apply</button>
          <Link href={`${ctx.base}/schedule${ctx.q}`} className="pb-1.5 underline underline-offset-4">Clear</Link>
        </form>
        </details>
        <nav aria-label="Schedule views" className="flex flex-wrap gap-2 text-small">
          {Object.entries(VIEWS).map(([k, l]) => <Link key={k} href={keep({ view: k, date: undefined })} aria-current={view === k ? "page" : undefined} className={cn("rounded-full border px-3 py-1", view === k ? "border-fg font-semibold" : "border-border")}>{l}</Link>)}
        </nav>
        {view === "day" && days.length > 0 && (
          <nav aria-label="Days" className="-mx-1 flex gap-1 overflow-x-auto pb-1">
            {days.map((d) => <Link key={d} href={keep({ date: d, view: "day" })} aria-current={d === day ? "date" : undefined} className={cn("shrink-0 rounded-lg border px-3 py-2 text-center text-small", d === day ? "border-primary bg-primary text-primary-fg" : "border-border hover:bg-surface-2", d === today && d !== day && "border-volt")}>{label(d)}{d === today ? <span className="block text-xs">Today</span> : null}</Link>)}
          </nav>
        )}
        {view === "day" && (
          <section aria-label={day ? `Matches on ${label(day)}` : "Matches"}>
            {day && <h2 className="mb-2 text-xl font-bold">{label(day)}</h2>}
            <PublicMatchList matches={shown} empty={days.length ? "No matches on this day for these filters." : "No published fixtures have a time yet."} />
          </section>
        )}
        {view === "venue" && (byVenue.size === 0 ? <PublicMatchList matches={[]} empty="No published fixtures match." /> : [...byVenue.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([v, ms]) => (
          <section key={v} className="space-y-1"><h2 className="text-lg font-bold">{v} <span className="text-small font-normal text-muted">· {ms.length} match{ms.length === 1 ? "" : "es"}</span></h2><PublicMatchList matches={ms} showDay empty="" /></section>
        )))}
        {view === "all" && <PublicMatchList matches={all.filter((m) => m.scheduledAt)} showDay empty="No published fixtures match." />}
        {unscheduled.length > 0 && view !== "venue" && (
          <section className="space-y-1"><h2 className="text-lg font-bold">Time to be announced</h2><PublicMatchList matches={unscheduled} empty="" /></section>
        )}
      </div>
    </PortalShell>
  );
}

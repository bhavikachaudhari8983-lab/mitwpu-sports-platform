import type { Metadata } from "next";
import Link from "next/link";
import { Medal } from "lucide-react";
import { loadPortal, portalMetadata } from "@/lib/portal-page";
import { publicMatches, publicPodiums } from "@/lib/public-portal";
import { PortalShell } from "@/components/portal/portal-shell";
import { PublicMatchList } from "@/components/portal/match-list";

export const dynamic = "force-dynamic";
type P = { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | undefined>> };
export async function generateMetadata({ params, searchParams }: P): Promise<Metadata> {
  return portalMetadata((await params).slug, await searchParams, { title: "Results", path: "/results" });
}
const PLACE = ["", "Gold", "Silver", "Bronze"];

/** Results: event winners (once final), the medal table, and every finished match (approved results only, unless the
 *  tournament shows provisional ones). Disputed results show no score. */
export default async function ResultsPage({ params, searchParams }: P) {
  const sp = await searchParams;
  const ctx = await loadPortal((await params).slug, sp, "/results");
  const [{ podiums, medals }, results] = await Promise.all([publicPodiums(ctx.t.id), publicMatches(ctx.t.id, { status: "results", eventId: sp.event })]);
  const events = [...new Map((await publicMatches(ctx.t.id, { status: "results" })).map((m) => [m.eventId, m.event])).entries()];
  return (
    <PortalShell ctx={ctx} active="/results">
      <div className="space-y-10">
        {podiums.length > 0 && (
          <section className="space-y-4">
            <h2 className="text-xl font-bold">Event winners</h2>
            <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {podiums.map((p) => (
                <li key={p.eventId} className="rounded-2xl border border-border p-4">
                  <p className="font-semibold">{p.event}</p>
                  <ol className="mt-2 space-y-1 text-small">{p.places.map((pl, i) => <li key={i} className="flex items-start gap-2"><Medal className={`mt-0.5 size-4 ${pl.position === 1 ? "text-[#C9A227]" : pl.position === 2 ? "text-[#9AA3AE]" : "text-[#B0703A]"}`} aria-label={PLACE[pl.position]} /><span><span className="font-semibold">{pl.name}</span>{pl.division ? ` (${pl.division})` : ""}{pl.mark ? ` · ${pl.mark}` : ""}<span className="block text-muted">{pl.institution}</span></span></li>)}</ol>
                </li>
              ))}
            </ul>
          </section>
        )}
        {medals.length > 0 && (
          <section className="space-y-2">
            <h2 className="text-xl font-bold">Medal table</h2>
            <div className="overflow-x-auto rounded-xl border border-border">
              <table className="w-full min-w-[420px] text-small">
                <caption className="sr-only">Medals by institution</caption>
                <thead className="bg-surface-2 text-left"><tr><th scope="col" className="p-2">#</th><th scope="col" className="p-2">Institution</th><th scope="col" className="p-2 text-right">Gold</th><th scope="col" className="p-2 text-right">Silver</th><th scope="col" className="p-2 text-right">Bronze</th><th scope="col" className="p-2 text-right">Total</th></tr></thead>
                <tbody className="divide-y divide-border">{medals.map((m, i) => <tr key={m.institution}><td className="p-2 font-mono">{i + 1}</td><td className="p-2 font-semibold">{m.institution}</td><td className="p-2 text-right tabular-nums">{m.gold}</td><td className="p-2 text-right tabular-nums">{m.silver}</td><td className="p-2 text-right tabular-nums">{m.bronze}</td><td className="p-2 text-right font-bold tabular-nums">{m.total}</td></tr>)}</tbody>
              </table>
            </div>
            <p className="text-small text-muted">From events whose results the organisers have made final.</p>
          </section>
        )}
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-xl font-bold">Match results</h2>
            {events.length > 1 && <form method="get" className="flex items-center gap-2 text-small">{ctx.preview && <input type="hidden" name="preview" value="1" />}<select name="event" defaultValue={sp.event ?? ""} className="rounded-lg border border-border bg-surface px-2 py-1.5" aria-label="Event"><option value="">All events</option>{events.map(([id, n]) => <option key={id} value={id}>{n}</option>)}</select><button className="rounded-lg border border-border px-3 py-1.5" type="submit">Show</button></form>}
          </div>
          <PublicMatchList matches={[...results].reverse()} showDay empty="No results yet." />
          <p className="text-small text-muted">{ctx.cfg.resultsVisibility === "PROVISIONAL" ? "Results waiting for the organisers' approval are marked provisional." : "Only approved results are shown."} A result under protest shows no score until it is resolved. <Link className="underline underline-offset-4" href={`${ctx.base}/standings${ctx.q}`}>Standings</Link></p>
        </section>
      </div>
    </PortalShell>
  );
}

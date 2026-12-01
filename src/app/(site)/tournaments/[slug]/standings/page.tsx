import type { Metadata } from "next";
import { loadPortal, portalMetadata } from "@/lib/portal-page";
import { publicStandings } from "@/lib/public-portal";
import { PortalShell } from "@/components/portal/portal-shell";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";
type P = { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | undefined>> };
export async function generateMetadata({ params, searchParams }: P): Promise<Metadata> {
  return portalMetadata((await params).slug, await searchParams, { title: "Standings", path: "/standings" });
}
const TB: Record<string, string> = { POINTS: "points", HEAD_TO_HEAD: "head-to-head", DIFF: "score difference", SCORED: "scored", WINS: "wins" };

/** Group and league tables from approved results, using each event's own points and tie-breakers. */
export default async function StandingsPage({ params, searchParams }: P) {
  const sp = await searchParams;
  const ctx = await loadPortal((await params).slug, sp, "/standings");
  const events = await publicStandings(ctx.t.id);
  return (
    <PortalShell ctx={ctx} active="/standings">
      {events.length === 0 ? <p className="rounded-lg border border-dashed border-border-strong p-8 text-center text-muted">There are no league or group tables yet. They appear once group or league results are approved.</p> : (
        <div className="space-y-10">
          {events.map((e) => (
            <section key={e.eventId} className="space-y-4">
              <div><h2 className="text-xl font-bold">{e.event}</h2><p className="text-small text-muted">Win {e.pointsWin} · draw {e.pointsDraw} points. Ties broken by {e.tieBreakers.split(",").map((t) => TB[t] ?? t.toLowerCase()).join(", then ")}. Only approved results count.</p></div>
              {e.tables.map((t) => (
                <div key={`${t.division}${t.group}`} className="space-y-1">
                  <h3 className="font-semibold">{[t.division, t.group ? `Group ${t.group}` : null].filter(Boolean).join(" · ") || "Table"} <span className="text-small font-normal text-muted">· {t.played} of {t.total} matches counted{t.complete ? " · complete" : ""}</span></h3>
                  <div className="overflow-x-auto rounded-xl border border-border">
                    <table className="w-full min-w-[520px] text-small">
                      <caption className="sr-only">{e.event} {t.group ? `group ${t.group}` : ""} standings</caption>
                      <thead className="bg-surface-2 text-left"><tr><th scope="col" className="p-2">#</th><th scope="col" className="p-2">Team / athlete</th><th scope="col" className="p-2 text-right">P</th><th scope="col" className="p-2 text-right">W</th><th scope="col" className="p-2 text-right">D</th><th scope="col" className="p-2 text-right">L</th><th scope="col" className="p-2 text-right">For</th><th scope="col" className="p-2 text-right">Ag</th><th scope="col" className="p-2 text-right">Pts</th></tr></thead>
                      <tbody className="divide-y divide-border">
                        {t.rows.map((r, i) => (
                          <tr key={`${r.name}${i}`} className={cn(t.qualifiers > 0 && i < t.qualifiers && "bg-success-bg")}>
                            <td className="p-2 font-mono">{i + 1}</td>
                            <td className="p-2"><span className="font-semibold">{r.name}</span><span className="block text-muted">{r.institution}</span></td>
                            <td className="p-2 text-right tabular-nums">{r.p}</td><td className="p-2 text-right tabular-nums">{r.w}</td><td className="p-2 text-right tabular-nums">{r.d}</td><td className="p-2 text-right tabular-nums">{r.l}</td><td className="p-2 text-right tabular-nums">{r.f}</td><td className="p-2 text-right tabular-nums">{r.a}</td><td className="p-2 text-right font-bold tabular-nums">{r.pts}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {t.qualifiers > 0 && <p className="text-small text-muted">Shaded: qualification places (top {t.qualifiers}){t.complete ? "" : " — not final until every group match is approved"}.</p>}
                </div>
              ))}
            </section>
          ))}
        </div>
      )}
    </PortalShell>
  );
}

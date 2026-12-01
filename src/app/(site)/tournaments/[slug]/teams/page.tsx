import type { Metadata } from "next";
import Link from "next/link";
import { loadPortal, portalMetadata } from "@/lib/portal-page";
import { publicParticipants, publicTeams } from "@/lib/public-portal";
import { PortalShell } from "@/components/portal/portal-shell";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";
type P = { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | undefined>> };
export async function generateMetadata({ params, searchParams }: P): Promise<Metadata> {
  return portalMetadata((await params).slug, await searchParams, { title: "Teams & participants", path: "/teams" });
}

/** Approved teams (by event or by institution) and individual entrants — only what the tournament makes public. */
export default async function TeamsPage({ params, searchParams }: P) {
  const sp = await searchParams;
  const ctx = await loadPortal((await params).slug, sp, "/teams");
  const [teams, participants] = await Promise.all([publicTeams(ctx.t.id, ctx.cfg), publicParticipants(ctx.t.id, ctx.cfg)]);
  const byInst = sp.by === "institution";
  const groups = new Map<string, typeof teams>();
  for (const t of teams) { const k = byInst ? t.institution || "Other" : t.event; groups.set(k, [...(groups.get(k) ?? []), t]); }
  const link = (by: string) => `?${new URLSearchParams({ ...(ctx.preview ? { preview: "1" } : {}), ...(by ? { by } : {}) })}`;
  return (
    <PortalShell ctx={ctx} active="/teams">
      <div className="space-y-10">
        {!ctx.cfg.showTeams && !ctx.cfg.showParticipants && <p className="rounded-lg border border-dashed border-border-strong p-8 text-center text-muted">The organisers haven&apos;t made team or participant lists public for this tournament.</p>}
        {ctx.cfg.showTeams && (
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-xl font-bold">Teams</h2>
              <nav aria-label="Group teams" className="flex gap-2 text-small">{[["", "By event"], ["institution", "By institution"]].map(([k, l]) => <Link key={k} href={link(k)} aria-current={(sp.by ?? "") === k ? "page" : undefined} className={cn("rounded-full border px-3 py-1", (sp.by ?? "") === k ? "border-fg font-semibold" : "border-border")}>{l}</Link>)}</nav>
            </div>
            {teams.length === 0 ? <p className="text-muted">No approved teams yet.</p> : [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([k, ts]) => (
              <div key={k} className="space-y-2">
                <h3 className="font-semibold">{k} <span className="text-small font-normal text-muted">· {ts.length}</span></h3>
                <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {ts.map((t) => (
                    <li key={t.id}><Link href={`${ctx.base}/teams/${t.id}${ctx.q}`} className="flex items-center gap-3 rounded-xl border border-border p-3 hover:bg-surface-2">
                      {t.logo ? (
                        // eslint-disable-next-line @next/next/no-img-element -- permission-checked image route
                        <img src={t.logo} alt="" className="size-10 shrink-0 rounded-lg border border-border bg-white object-contain" />
                      ) : <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-lg bg-stage font-black text-stage-fg">{(t.shortName ?? t.name).slice(0, 3)}</span>}
                      <span className="min-w-0"><span className="block font-semibold">{t.name}</span><span className="block text-small text-muted">{byInst ? t.event : t.institution}{t.group ? ` · Group ${t.group}` : ""}</span></span>
                    </Link></li>
                  ))}
                </ul>
              </div>
            ))}
            {!ctx.cfg.showRosters && teams.length > 0 && <p className="text-small text-muted">Squad lists aren&apos;t public for this tournament.</p>}
          </section>
        )}
        {ctx.cfg.showParticipants && participants.length > 0 && (
          <section className="space-y-4">
            <h2 className="text-xl font-bold">Individual events</h2>
            {participants.map((g) => (
              <details key={g.event} className="rounded-xl border border-border p-3"><summary className="cursor-pointer font-semibold">{g.event} <span className="font-normal text-muted">· {g.entrants.length} entrants</span></summary>
                <ul className="mt-2 grid gap-1 text-small sm:grid-cols-2">{g.entrants.map((e, i) => <li key={i}><span className="font-semibold">{e.name}</span>{e.category ? ` (${e.category})` : ""} <span className="text-muted">· {e.institution}</span></li>)}</ul>
              </details>
            ))}
          </section>
        )}
      </div>
    </PortalShell>
  );
}

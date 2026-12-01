import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { loadPortal, portalMetadata } from "@/lib/portal-page";
import { publicMatches, publicTeams } from "@/lib/public-portal";
import { PortalShell } from "@/components/portal/portal-shell";
import { PublicMatchList } from "@/components/portal/match-list";

export const dynamic = "force-dynamic";
type P = { params: Promise<{ slug: string; teamId: string }>; searchParams: Promise<Record<string, string | undefined>> };
export async function generateMetadata({ params, searchParams }: P): Promise<Metadata> {
  const { slug, teamId } = await params;
  return portalMetadata(slug, await searchParams, { title: "Team", path: `/teams/${teamId}` });
}

/** One approved team: institution, event, squad (only if rosters are public), fixtures and results. */
export default async function TeamPage({ params, searchParams }: P) {
  const { slug, teamId } = await params;
  const sp = await searchParams;
  const ctx = await loadPortal(slug, sp, `/teams/${teamId}`);
  const team = (await publicTeams(ctx.t.id, ctx.cfg)).find((t) => t.id === teamId);
  if (!team) notFound();
  const matches = await publicMatches(ctx.t.id, { teamId });
  const done = matches.filter((m) => m.score && !m.live);
  const won = done.filter((m) => (m.winner === "HOME" && m.homeTeamId === teamId) || (m.winner === "AWAY" && m.awayTeamId === teamId)).length;
  const drawn = done.filter((m) => m.winner === "DRAW").length;
  return (
    <PortalShell ctx={ctx} active="/teams">
      <div className="space-y-8">
        <p className="text-small"><Link href={`${ctx.base}/teams${ctx.q}`} className="underline underline-offset-4">← All teams</Link></p>
        <div className="flex flex-wrap items-center gap-4">
          {team.logo ? (
            // eslint-disable-next-line @next/next/no-img-element -- permission-checked image route
            <img src={team.logo} alt={`${team.name} logo`} className="size-20 rounded-xl border border-border bg-white object-contain" />
          ) : null}
          <div><h2 className="text-2xl font-bold">{team.name}</h2><p className="text-muted">{team.institution} · {team.event}{team.group ? ` · Group ${team.group}` : ""}</p>{team.captain && <p className="text-small">Captain: {team.captain}</p>}</div>
        </div>
        {done.length > 0 && <p className="text-small"><span className="font-semibold">Record:</span> {done.length} played · {won} won · {drawn} drawn · {done.length - won - drawn} lost <span className="text-muted">(approved results)</span></p>}
        {team.members && (
          <section className="space-y-2"><h3 className="text-lg font-bold">Squad</h3>
            <ul className="grid gap-1 text-small sm:grid-cols-2 lg:grid-cols-3">{team.members.map((m, i) => <li key={i}>{m.shirt != null ? <span className="mr-1 font-mono">#{m.shirt}</span> : null}<span className="font-semibold">{m.name}</span>{m.position ? <span className="text-muted"> · {m.position}</span> : null}</li>)}</ul>
          </section>
        )}
        <section className="space-y-2"><h3 className="text-lg font-bold">Matches</h3><PublicMatchList matches={matches} showDay empty="No published fixtures yet." /></section>
      </div>
    </PortalShell>
  );
}

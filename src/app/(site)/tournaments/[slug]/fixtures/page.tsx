import type { Metadata } from "next";
import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { loadPortal, portalMetadata } from "@/lib/portal-page";
import { publicMatches, type PublicMatchRow } from "@/lib/public-portal";
import { FORMAT_LABEL, type Format } from "@/lib/constants";
import { PortalShell } from "@/components/portal/portal-shell";
import { PublicMatchList } from "@/components/portal/match-list";
import { BracketView, type BracketMatch } from "@/components/competition/bracket-view";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";
type P = { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | undefined>> };
export async function generateMetadata({ params, searchParams }: P): Promise<Metadata> {
  return portalMetadata((await params).slug, await searchParams, { title: "Fixtures & brackets", path: "/fixtures" });
}

/** Fixtures by event: knockout brackets (with "Winner of Match N" placeholders), group fixtures, and rounds. */
export default async function FixturesPage({ params, searchParams }: P) {
  const sp = await searchParams;
  const ctx = await loadPortal((await params).slug, sp, "/fixtures");
  const events = await prisma.event.findMany({ where: { tournamentId: ctx.t.id, active: true, matches: { some: { publishedAt: { not: null } } } }, include: { sport: true }, orderBy: [{ sport: { name: "asc" } }, { name: "asc" }] });
  const ev = events.find((e) => e.id === sp.event) ?? events[0];
  // Byes are part of a bracket's shape, so the bracket reads them separately (they're never listed as matches).
  const rows = ev ? await publicMatches(ctx.t.id, { eventId: ev.id }) : [];
  const byes = ev ? await prisma.match.findMany({ where: { eventId: ev.id, publishedAt: { not: null }, bye: true }, include: { homeTeam: { select: { name: true } }, awayTeam: { select: { name: true } }, homeStudent: { select: { fullName: true } }, awayStudent: { select: { fullName: true } } } }) : [];
  const knockout = (r: PublicMatchRow) => !r.group && r.stage !== "LEAGUE" && r.stage !== "SWISS";
  const bracket = (pred: (r: PublicMatchRow) => boolean): BracketMatch[] => [
    ...rows.filter((r) => knockout(r) && pred(r)).map((r) => ({ id: r.id, round: r.roundNo, roundLabel: r.round, slot: (r.number ?? 0) + (r.bracket === "THIRD_PLACE" ? 1000 : 0), bracket: r.bracket, home: r.home, away: r.away, homeScore: r.score ? Number(r.score.split("–")[0]) : null, awayScore: r.score ? Number(r.score.split("–")[1]) : null, winner: r.winner, bye: false, status: r.live ? "LIVE" : r.score ? "COMPLETED" : "SCHEDULED", publishable: !r.underReview })),
    ...byes.filter((b) => !b.group && pred({ bracket: b.bracket } as PublicMatchRow)).map((b) => ({ id: b.id, round: b.round, roundLabel: b.roundLabel, slot: b.matchNumber ?? 0, bracket: b.bracket, home: b.homeTeam?.name ?? b.homeStudent?.fullName ?? null, away: b.awayTeam?.name ?? b.awayStudent?.fullName ?? null, homeScore: null, awayScore: null, winner: null, bye: true, status: "WALKOVER", publishable: true })),
  ];
  const groups = [...new Set(rows.filter((r) => r.group).map((r) => r.group as string))].sort();
  const rounds = [...new Set(rows.filter((r) => !knockout(r) && !r.group).map((r) => r.round))];
  const hasBracket = rows.some(knockout);
  return (
    <PortalShell ctx={ctx} active="/fixtures">
      {events.length === 0 ? <p className="rounded-lg border border-dashed border-border-strong p-8 text-center text-muted">Fixtures will appear here once the organisers publish the draw.</p> : (
        <div className="space-y-6">
          <nav aria-label="Events" className="-mx-1 flex gap-1 overflow-x-auto pb-1">
            {events.map((e) => <Link key={e.id} href={`?${new URLSearchParams({ ...(ctx.preview ? { preview: "1" } : {}), event: e.id })}`} aria-current={e.id === ev?.id ? "page" : undefined} className={cn("shrink-0 rounded-full border px-3 py-1.5 text-small", e.id === ev?.id ? "border-primary bg-primary font-semibold text-primary-fg" : "border-border hover:bg-surface-2")}>{e.sport.name} · {e.name}</Link>)}
          </nav>
          {ev && <p className="text-small text-muted">{ev.format ? FORMAT_LABEL[ev.format as Format] : "Format to be announced"}</p>}
          {hasBracket && (
            <section className="space-y-4" aria-label="Bracket">
              <h2 className="text-xl font-bold">{ev?.format === "DOUBLE_ELIMINATION" ? "Brackets" : "Knockout bracket"}</h2>
              <p className="text-small text-muted">Scroll sideways on a phone. Names in italics wait for an earlier match.</p>
              <BracketView title={ev?.format === "DOUBLE_ELIMINATION" ? "Winners' bracket" : undefined} matches={bracket((r) => !r.bracket || r.bracket === "MAIN" || r.bracket === "WINNERS" || r.bracket === "THIRD_PLACE")} />
              {ev?.format === "DOUBLE_ELIMINATION" && <BracketView title="Losers' bracket and grand final" matches={bracket((r) => r.bracket === "LOSERS" || r.bracket === "FINAL")} />}
              <details className="rounded-xl border border-border p-3"><summary className="cursor-pointer font-semibold">Knockout matches as a list</summary><PublicMatchList matches={rows.filter(knockout)} showDay showEvent={false} empty="" /></details>
            </section>
          )}
          {groups.map((g) => (
            <section key={g} className="space-y-1"><h2 className="text-xl font-bold">Group {g}</h2><PublicMatchList matches={rows.filter((r) => r.group === g)} showDay showEvent={false} empty="" /></section>
          ))}
          {rounds.map((rd) => (
            <section key={rd} className="space-y-1"><h2 className="text-xl font-bold">{rd}</h2><PublicMatchList matches={rows.filter((r) => !knockout(r) && !r.group && r.round === rd)} showDay showEvent={false} empty="" /></section>
          ))}
          {groups.length > 0 && <p className="text-small"><Link className="font-semibold underline underline-offset-4" href={`${ctx.base}/standings${ctx.q}`}>Group tables →</Link></p>}
        </div>
      )}
    </PortalShell>
  );
}

import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { MonitorPlay } from "lucide-react";
import { publicViewer } from "@/lib/public-viewer";
import { publicTournament } from "@/lib/public-tournament";
import { formatIst } from "@/lib/tournaments";
import { PageHero } from "@/components/layout/page-hero";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { AutoRefresh } from "@/components/competition/auto-refresh";
import { buttonClass } from "@/components/ui/button";

export const dynamic = "force-dynamic";
export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const d = await publicTournament((await params).slug, await publicViewer());
  return { title: d?.t.name ?? "Tournament" };
}

type M = NonNullable<Awaited<ReturnType<typeof publicTournament>>>["live"][number];
function MatchLine({ m }: { m: M }) {
  return (
    <li className="py-3">
      <p className="text-small text-muted">
        {m.number ? `#${m.number} · ` : ""}{m.sport} · {m.event} · {m.round}{m.when ? ` · ${formatIst(m.when)}` : ""}{m.court ? ` · ${m.court}` : ""}
      </p>
      <p className="mt-1 flex items-center gap-3">
        <span className={`min-w-0 flex-1 break-words ${m.winner === "HOME" ? "font-black" : "font-semibold"}`}>{m.home}<span className="block text-small font-normal text-muted">{m.homeInst}</span></span>
        <span className="shrink-0 rounded bg-surface-2 px-2 py-0.5 font-mono font-bold tabular">{m.score ?? (m.result === "DISPUTED" || m.result === "UNDER_REVIEW" ? "under review" : "vs")}</span>
        <span className={`min-w-0 flex-1 break-words text-right ${m.winner === "AWAY" ? "font-black" : "font-semibold"}`}>{m.away}<span className="block text-small font-normal text-muted">{m.awayInst}</span></span>
      </p>
      {m.detail && <p className="mt-1 text-center text-small text-muted">{m.detail}</p>}
      {m.result === "PENDING_CONFIRMATION" && <p className="text-center text-small text-muted">Awaiting the referee&apos;s confirmation</p>}
      {m.statusReason && (m.status === "POSTPONED" || m.status === "CANCELLED") && <p className="text-small text-warning-fg">{m.status === "POSTPONED" ? "Postponed" : "Cancelled"}: {m.statusReason}</p>}
    </li>
  );
}

/** Public tournament page: information, live, upcoming, schedule changes, results. No private data. */
export default async function TournamentPage({ params }: { params: Promise<{ slug: string }> }) {
  const d = await publicTournament((await params).slug, await publicViewer());
  if (!d) notFound();
  const { t } = d;
  const info: Array<[string, string | null]> = [["Venues", t.venueText], ["Rules", t.rulesText], ["Terms", t.termsText], ["Withdrawal policy", t.withdrawalPolicy], ["Disqualification", t.disqualificationRules], ["Organising committee", t.organisingCommittee], ["Sponsors", t.sponsorsText], ["Emergency / medical", t.emergencyInfo]];
  return (
    <>
      <AutoRefresh active={d.live.length > 0} seconds={15} />
      <PageHero eyebrow={`${d.stageLabel} · Season ${t.season}${t.hostInstitution ? ` · ${t.hostInstitution}` : ""}`} title={t.name} lead={t.description ?? undefined} mark="LIVE">
        <Link href={`/tournaments/${t.slug}/scoreboard`} className={buttonClass("volt", "md")}><MonitorPlay className="size-4" aria-hidden /> Venue scoreboard</Link>
      </PageHero>
      {(t.bannerKey || t.logoKey) && (
        <div className="mx-auto flex max-w-6xl items-center gap-4 px-4 pt-6">
          {/* eslint-disable-next-line @next/next/no-img-element -- permission-checked image route; the optimiser would fetch without the viewer's session */}
          {t.logoKey && <img src={`/api/tournament-image/${t.id}?kind=logo`} alt={`${t.name} logo`} className="size-20 shrink-0 rounded-lg border border-border bg-white object-contain" />}
          {/* eslint-disable-next-line @next/next/no-img-element -- permission-checked image route; the optimiser would fetch without the viewer's session */}
          {t.bannerKey && <img src={`/api/tournament-image/${t.id}?kind=banner`} alt="" className="h-24 min-w-0 flex-1 rounded-lg border border-border object-cover" />}
        </div>
      )}
      {d.notice && (
        <div className="mx-auto max-w-6xl px-4 pt-6">
          <p role="status" className={`rounded-xl border p-4 font-semibold ${d.notice.kind === "CANCELLED" ? "border-[#b91c1c] text-[#b91c1c]" : "border-[#b45309] text-[#b45309]"}`}>{d.notice.text}</p>
        </div>
      )}
      {t.visibility === "INVITATION_ONLY" && <p className="mx-auto max-w-6xl px-4 pt-4 text-small text-muted">Participation is by invitation only.</p>}
      <div className="mx-auto grid max-w-6xl gap-6 px-4 py-8 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          {d.live.length > 0 && <Card><CardHeader title="Live now" /><CardBody><ul className="divide-y divide-border">{d.live.map((m) => <MatchLine key={m.id} m={m} />)}</ul></CardBody></Card>}
          {d.postponed.length > 0 && <Card><CardHeader title="Postponed or cancelled" /><CardBody><ul className="divide-y divide-border">{d.postponed.map((m) => <MatchLine key={m.id} m={m} />)}</ul></CardBody></Card>}
          <Card><CardHeader title="Upcoming" /><CardBody>{d.upcoming.length ? <ul className="divide-y divide-border">{d.upcoming.map((m) => <MatchLine key={m.id} m={m} />)}</ul> : <p className="text-muted">No upcoming matches scheduled.</p>}</CardBody></Card>
          <Card><CardHeader title="Results" /><CardBody>{d.results.length ? <ul className="divide-y divide-border">{d.results.map((m) => <MatchLine key={m.id} m={m} />)}</ul> : <p className="text-muted">No results yet.</p>}</CardBody></Card>
        </div>
        <div className="space-y-6">
          <Card><CardHeader title="Events" /><CardBody><ul className="space-y-1">{d.events.map((e) => <li key={e.id}><Link href={`/events/${e.id}`} className="underline-offset-4 hover:underline">{e.name}</Link></li>)}</ul></CardBody></Card>
          {d.announcements.length > 0 && <Card><CardHeader title="Announcements" /><CardBody><ul className="space-y-3">{d.announcements.map((a) => <li key={a.id}><p className="font-semibold">{a.title}</p><p className="text-small text-muted">{a.body}</p></li>)}</ul></CardBody></Card>}
          <Card><CardHeader title="Schedule updates" /><CardBody>{d.changes.length ? <ul className="space-y-2 text-small">{d.changes.map((c) => <li key={c.id}><span className="text-muted">{formatIst(c.at)}</span> · {c.event} {c.round}: {c.kind.toLowerCase().replace("_", " ")}{c.reason ? ` — ${c.reason}` : ""}</li>)}</ul> : <p className="text-small text-muted">No changes so far.</p>}</CardBody></Card>
          <Card>
            <CardHeader title="Information" />
            <CardBody className="space-y-3 text-small">
              {info.filter(([, v]) => v).map(([k, v]) => <div key={k}><p className="font-semibold">{k}</p><p className="whitespace-pre-line text-muted">{v}</p></div>)}
              {(t.contactName || t.contactEmail || t.contactPhone) && <div><p className="font-semibold">Contact</p><p className="text-muted">{[t.contactName, t.contactEmail, t.contactPhone].filter(Boolean).join(" · ")}</p></div>}
              {!info.some(([, v]) => v) && !t.contactEmail && <p className="text-muted">Details will be published by the organisers.</p>}
            </CardBody>
          </Card>
        </div>
      </div>
    </>
  );
}

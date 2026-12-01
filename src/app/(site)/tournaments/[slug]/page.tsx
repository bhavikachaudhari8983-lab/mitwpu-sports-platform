import type { Metadata } from "next";
import Link from "next/link";
import { CalendarDays, Download, ExternalLink, MapPin, MonitorPlay, Trophy } from "lucide-react";
import { loadPortal, portalMetadata, siteUrl } from "@/lib/portal-page";
import { prisma } from "@/lib/prisma";
import { publicAnnouncements, publicMatches, publicVenues, registrationAction } from "@/lib/public-portal";
import { lifecycleNotice } from "@/lib/public-tournament";
import { latestPublished, type ConfigSnapshot } from "@/lib/tournament-config-versions";
import { FORMAT_LABEL, type Format } from "@/lib/constants";
import { formatIst } from "@/lib/tournaments";
import { PortalShell } from "@/components/portal/portal-shell";
import { PublicMatchList } from "@/components/portal/match-list";
import { Alert, Badge } from "@/components/ui/badge";
import { buttonClass } from "@/components/ui/button";
import { AutoRefresh } from "@/components/competition/auto-refresh";

export const dynamic = "force-dynamic";
type P = { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | undefined>> };
export async function generateMetadata({ params, searchParams }: P): Promise<Metadata> {
  return portalMetadata((await params).slug, await searchParams, { title: "", path: "" });
}

const Section = ({ title, children, action }: { title: string; children: React.ReactNode; action?: React.ReactNode }) => (
  <section className="space-y-3">
    <div className="flex items-baseline justify-between gap-3"><h2 className="text-xl font-bold">{title}</h2>{action}</div>
    {children}
  </section>
);

/** Public tournament overview: status, registration, what's on now, and the published information. */
export default async function TournamentOverview({ params, searchParams }: P) {
  const ctx = await loadPortal((await params).slug, await searchParams);
  const { t, cfg } = ctx;
  const [reg, notice, live, upcoming, results, announcements, venues, published, events, governing, glance] = await Promise.all([
    registrationAction(t), lifecycleNotice(t.id, ctx.stage),
    publicMatches(t.id, { status: "live" }), publicMatches(t.id, { status: "upcoming" }), publicMatches(t.id, { status: "results" }),
    publicAnnouncements(t.id, 3), publicVenues(t.id), latestPublished(t.id),
    prisma.event.findMany({ where: { tournamentId: t.id, active: true }, include: { sport: true, ageCategory: true }, orderBy: [{ sport: { name: "asc" } }, { name: "asc" }] }),
    prisma.tournamentGoverningBody.findMany({ where: { tournamentId: t.id }, include: { governingBody: { select: { name: true, shortName: true } } } }),
    // "At a glance": counts only (no names), from approved entries and published fixtures.
    Promise.all([
      prisma.team.count({ where: { tournamentId: t.id, status: "APPROVED" } }),
      prisma.registration.count({ where: { event: { tournamentId: t.id, sport: { isTeam: false } }, status: "APPROVED" } }),
      prisma.match.count({ where: { event: { tournamentId: t.id }, publishedAt: { not: null }, bye: false, status: { in: ["COMPLETED", "WALKOVER"] } } }),
      prisma.match.count({ where: { event: { tournamentId: t.id }, publishedAt: { not: null }, bye: false, status: { in: ["SCHEDULED", "LIVE", "POSTPONED"] } } }),
      prisma.placing.count({ where: { event: { tournamentId: t.id, resultsFinal: true }, position: { lte: 3 } } }),
    ]),
  ]);
  const [teamCount, athleteCount, played, toPlay, medals] = glance;
  // Rules, eligibility and rulebooks come only from the PUBLISHED settings version (never from unpublished drafts).
  const conf = published ? (JSON.parse(published.snapshot) as ConfigSnapshot) : null;
  const rules = (conf?.rules ?? []).filter((r) => r.published);
  const criteria = conf?.criteria ?? [];
  const rulebooks = cfg.showDocuments ? (conf?.rulebooks ?? []).filter((r) => ["VERIFIED", "APPROVED"].includes(String(r.status))) : [];
  const deadlines = (conf?.deadlines ?? []).filter((d) => new Date(d.at) > new Date());
  const now = upcoming.slice(0, 5), latest = results.slice(-5).reverse();
  const jsonLd = ctx.indexable ? {
    "@context": "https://schema.org", "@type": "SportsEvent", name: t.name, description: t.description ?? undefined, url: `${siteUrl()}${ctx.base}`,
    startDate: t.startDate ?? undefined, endDate: t.endDate ?? undefined,
    eventStatus: ctx.status.key === "CANCELLED" ? "https://schema.org/EventCancelled" : ctx.status.key === "POSTPONED" ? "https://schema.org/EventPostponed" : "https://schema.org/EventScheduled",
    location: venues[0] ? { "@type": "Place", name: venues[0].name, address: venues[0].address ?? undefined } : undefined,
    organizer: { "@type": "Organization", name: t.hostInstitutionRef?.officialName ?? t.hostInstitution ?? "MIT World Peace University" },
  } : null;
  const contact = cfg.showContact ? [t.contactName, t.contactEmail, t.contactPhone].filter(Boolean) : [];
  return (
    <PortalShell ctx={ctx} active="">
      <AutoRefresh active={live.length > 0} seconds={20} />
      {jsonLd && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }} />}
      <div className="grid gap-8 lg:grid-cols-3">
        <div className="space-y-8 lg:col-span-2">
          {notice && <Alert tone={notice.kind === "CANCELLED" ? "danger" : "warning"} title={notice.kind === "CANCELLED" ? "Cancelled" : notice.kind === "POSTPONED" ? "Postponed" : "Paused"}>{notice.text}</Alert>}
          {t.description && <p className="whitespace-pre-line text-lg leading-relaxed">{t.description}</p>}
          <dl aria-label="At a glance" className="grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-border bg-border sm:grid-cols-4">
            {[
              { k: "Sports · events", v: `${new Set(events.map((e) => e.sport.name)).size} · ${events.length}` },
              { k: "Teams · athletes", v: `${teamCount} · ${athleteCount}`, hint: "approved entries" },
              { k: "Matches played", v: played + toPlay ? `${played} of ${played + toPlay}` : "—", hint: "published fixtures" },
              { k: "Medals awarded", v: String(medals) },
            ].map((x) => (
              <div key={x.k} className="bg-surface p-4"><dt className="text-small text-muted">{x.k}</dt><dd className="mt-1 font-mono text-2xl font-bold tabular-nums">{x.v}</dd>{x.hint && <dd className="text-xs text-muted">{x.hint}</dd>}</div>
            ))}
          </dl>

          <div className={`rounded-2xl border p-5 ${reg.open ? "border-success/50 bg-success-bg" : "border-border bg-surface-2"}`}>
            <p className="font-semibold">{reg.open ? "Registration is open" : "Registration"}</p>
            <p className="text-muted">{reg.message}</p>
            {reg.actions.length > 0 && <div className="mt-3 flex flex-wrap gap-2">{reg.actions.map((a, i) => <Link key={a.href} href={a.href} className={buttonClass(i === 0 ? "primary" : "outline", "md")}>{a.label}</Link>)}</div>}
            {(t.registrationOpensAt || t.registrationClosesAt) && <p className="mt-2 text-small text-muted">Registration window: {t.registrationOpensAt ? formatIst(t.registrationOpensAt) : "—"} to {t.registrationClosesAt ? formatIst(t.registrationClosesAt) : "—"}</p>}
          </div>

          {live.length > 0 && <Section title="Live now" action={<Link href={`${ctx.base}/live${ctx.q}`} className="text-small font-semibold underline underline-offset-4">Live centre →</Link>}><PublicMatchList matches={live} empty="" /></Section>}
          <Section title="Coming up" action={<Link href={`${ctx.base}/schedule${ctx.q}`} className="text-small font-semibold underline underline-offset-4">Full schedule →</Link>}>
            <PublicMatchList matches={now} showDay empty={ctx.stage === "PUBLISHED" || ctx.stage === "REGISTRATION_OPEN" ? "Fixtures will appear here once the draw is published." : "No upcoming matches scheduled."} />
          </Section>
          {latest.length > 0 && <Section title="Latest results" action={<Link href={`${ctx.base}/results${ctx.q}`} className="text-small font-semibold underline underline-offset-4">All results →</Link>}><PublicMatchList matches={latest} showDay empty="" /></Section>}

          {rules.length > 0 && (
            <Section title="Rules">
              <div className="space-y-3">{rules.map((r) => <details key={r.id} className="rounded-xl border border-border p-3"><summary className="cursor-pointer font-semibold">{r.title}{r.mandatory ? <Badge tone="info" className="ml-2">Mandatory</Badge> : null}</summary><p className="mt-2 whitespace-pre-line text-muted">{r.body}</p></details>)}</div>
            </Section>
          )}
          {criteria.length > 0 && (
            <Section title="Who can take part">
              <ul className="list-disc space-y-1 pl-5">{criteria.map((c) => <li key={c.id}><span className="font-semibold">{c.name}</span>{c.description ? ` — ${c.description}` : ""}{c.participantCategory !== "ALL" ? <span className="text-muted"> ({c.participantCategory.toLowerCase().replace(/_/g, " ")})</span> : null}</li>)}</ul>
              <p className="text-small text-muted">Summary of the published eligibility rules. Each entry is checked by the organisers.</p>
            </Section>
          )}
          {[t.termsText, t.withdrawalPolicy, t.disqualificationRules].some(Boolean) && (
            <Section title="Policies">
              {[["Terms and conditions", t.termsText], ["Withdrawal policy", t.withdrawalPolicy], ["Disqualification", t.disqualificationRules]].filter(([, v]) => v).map(([k, v]) => <details key={k} className="rounded-xl border border-border p-3"><summary className="cursor-pointer font-semibold">{k}</summary><p className="mt-2 whitespace-pre-line text-muted">{v}</p></details>)}
            </Section>
          )}
        </div>

        <aside className="space-y-6">
          <div className="space-y-3 rounded-2xl border border-border p-5">
            <p className="flex items-center gap-2 font-semibold"><CalendarDays className="size-4" aria-hidden /> Key information</p>
            <dl className="space-y-2 text-small">
              <div><dt className="text-muted">Status</dt><dd className="font-semibold">{ctx.status.label}</dd></div>
              <div><dt className="text-muted">Season</dt><dd>{t.season}{t.edition ? ` · ${t.edition}` : ""}</dd></div>
              {t.formatSummary && <div><dt className="text-muted">Format</dt><dd>{t.formatSummary}</dd></div>}
              {governing.length > 0 && <div><dt className="text-muted">Governing body</dt><dd>{governing.map((g) => g.governingBody.shortName ?? g.governingBody.name).join(", ")} <span className="text-muted">(as configured by the organisers)</span></dd></div>}
              {t.organisingCommittee && <div><dt className="text-muted">Organising committee</dt><dd className="whitespace-pre-line">{t.organisingCommittee}</dd></div>}
              {deadlines.length > 0 && <div><dt className="text-muted">Coming deadlines</dt><dd><ul>{deadlines.slice(0, 5).map((d) => <li key={d.id}>{d.label}: {formatIst(new Date(d.at))}</li>)}</ul></dd></div>}
            </dl>
            <Link href={`${ctx.base}/scoreboard`} className={buttonClass("outline", "sm")}><MonitorPlay className="size-4" aria-hidden /> Venue scoreboard</Link>
          </div>
          <div className="space-y-2 rounded-2xl border border-border p-5">
            <p className="flex items-center gap-2 font-semibold"><Trophy className="size-4" aria-hidden /> Events</p>
            {events.length === 0 ? <p className="text-small text-muted">Events will be announced.</p> : <div className="space-y-3 text-small">{[...Map.groupBy(events, (e) => e.sport.name).entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([sport, evs]) => (
              <details key={sport} className="group [&[open]>summary]:mb-1"><summary className="cursor-pointer list-none font-semibold [&::-webkit-details-marker]:hidden"><span className="mr-1 inline-block text-muted transition-transform group-open:rotate-90" aria-hidden>›</span>{sport} <span className="font-normal text-muted">· {evs.length} event{evs.length === 1 ? "" : "s"}</span></summary>
                <ul className="mt-1 space-y-1 border-l border-border pl-3">{evs.map((e) => <li key={e.id}>{e.name} <span className="text-muted">({e.gender.toLowerCase()}{e.ageCategory ? `, ${e.ageCategory.name}` : ""}{e.format ? `, ${FORMAT_LABEL[e.format as Format]?.split(" (")[0] ?? e.format}` : ""})</span></li>)}</ul></details>
            ))}</div>}
          </div>
          {(venues.length > 0 || t.venueText) && (
            <div className="space-y-2 rounded-2xl border border-border p-5">
              <p className="flex items-center gap-2 font-semibold"><MapPin className="size-4" aria-hidden /> Venues</p>
              {venues.length ? <ul className="space-y-1.5 text-small">{venues.map((v) => <li key={v.id}><span className="font-semibold">{v.name}</span>{v.primary ? " (main)" : ""}{v.address ? <span className="block text-muted">{v.address}</span> : null}</li>)}</ul> : <p className="whitespace-pre-line text-small">{t.venueText}</p>}
              <Link href={`${ctx.base}/venues${ctx.q}`} className="text-small underline underline-offset-4">Venue details and schedules</Link>
            </div>
          )}
          {announcements.length > 0 && (
            <div className="space-y-2 rounded-2xl border border-border p-5">
              <p className="font-semibold">Announcements</p>
              <ul className="space-y-2 text-small">{announcements.map((a) => <li key={a.id}>{a.priority !== "NORMAL" && <Badge tone={a.priority === "URGENT" ? "danger" : "warning"} className="mr-1">{a.priority.toLowerCase()}</Badge>}<Link href={`${ctx.base}/announcements${ctx.q}#a-${a.id}`} className="font-semibold underline-offset-4 hover:underline">{a.title}</Link><span className="block text-muted">{formatIst(a.at)}</span></li>)}</ul>
            </div>
          )}
          {rulebooks.length > 0 && (
            <div className="space-y-2 rounded-2xl border border-border p-5">
              <p className="font-semibold">Documents</p>
              <ul className="space-y-1.5 text-small">{rulebooks.map((r) => <li key={r.id}><a className="inline-flex items-center gap-1 underline underline-offset-4" href={`/api/public/tournaments/${t.slug}/documents/${r.id}`}><Download className="size-3.5" aria-hidden />{r.title} (v{r.version})</a></li>)}</ul>
            </div>
          )}
          {(t.sponsorsText || contact.length > 0 || t.emergencyInfo) && (
            <div className="space-y-3 rounded-2xl border border-border p-5 text-small">
              {t.sponsorsText && <div><p className="font-semibold">Sponsors</p><p className="whitespace-pre-line text-muted">{t.sponsorsText}</p></div>}
              {contact.length > 0 && <div><p className="font-semibold">Contact</p><p className="text-muted">{contact.join(" · ")}</p></div>}
              {t.emergencyInfo && <div><p className="font-semibold">At the venue (medical / emergency)</p><p className="whitespace-pre-line text-muted">{t.emergencyInfo}</p></div>}
            </div>
          )}
          <p className="text-small text-muted"><a className="inline-flex items-center gap-1 underline underline-offset-4" href={`https://wa.me/?text=${encodeURIComponent(`${t.name} — ${siteUrl()}${ctx.base}`)}`} target="_blank" rel="noreferrer"><ExternalLink className="size-3.5" aria-hidden />Share on WhatsApp</a></p>
        </aside>
      </div>
    </PortalShell>
  );
}

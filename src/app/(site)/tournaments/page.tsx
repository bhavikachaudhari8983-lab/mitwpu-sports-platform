import type { Metadata } from "next";
import Link from "next/link";
import { CalendarDays, MapPin, Radio } from "lucide-react";
import { publicViewer } from "@/lib/public-viewer";
import { SCOPE_FILTERS, STATUS_BUCKETS, discoverTournaments, discoveryOptions } from "@/lib/public-portal";
import { siteUrl } from "@/lib/portal-page";
import { PageHero } from "@/components/layout/page-hero";
import { Badge } from "@/components/ui/badge";
import { DiscoveryFilters } from "@/components/portal/discovery-filters";

export const metadata: Metadata = {
  title: "Tournaments",
  description: "MIT-WPU Sports & Gymkhana tournaments: find a tournament, see its schedule, follow live scores and results.",
  alternates: { canonical: `${siteUrl()}/tournaments` },
  openGraph: { title: "Tournaments · MIT-WPU Sports & Gymkhana", description: "Schedules, live scores and results of MIT-WPU tournaments.", url: `${siteUrl()}/tournaments`, type: "website" },
};
export const dynamic = "force-dynamic";

const fmt = (d: string) => new Date(`${d}T00:00:00+05:30`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });

/** Tournament discovery: search, filters, sorting and paging over published tournaments only. */
export default async function TournamentsPublic({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const viewer = await publicViewer();
  const values = Object.fromEntries(Object.entries(sp).filter((e): e is [string, string] => typeof e[1] === "string" && e[1] !== ""));
  const page = Number(sp.page ?? 1) || 1;
  const [res, opts] = await Promise.all([discoverTournaments({ ...values, page }, viewer), discoveryOptions(viewer)]);
  const qs = (p: number) => `?${new URLSearchParams({ ...values, page: String(p) })}`;
  const filtered = Object.keys(values).some((k) => !["page", "sort"].includes(k));
  return (
    <>
      <PageHero eyebrow="MIT-WPU Sports & Gymkhana" title="Tournaments" lead="Find a tournament, check its schedule, follow live scores and see the results." mark="PLAY" />
      <div className="mx-auto max-w-6xl space-y-6 px-4 py-8 sm:px-6">
        <DiscoveryFilters values={values}
          sports={opts.sports.map((s) => ({ value: s.id, label: s.name }))} events={opts.events.map((e) => ({ value: e, label: e }))}
          venues={opts.venues.map((v) => ({ value: v.id, label: v.name }))} institutions={opts.institutions.map((i) => ({ value: i.id, label: i.officialName }))}
          statuses={Object.entries(STATUS_BUCKETS).map(([value, b]) => ({ value, label: b.label }))} scopes={Object.entries(SCOPE_FILTERS).map(([value, label]) => ({ value, label }))}
          bodies={opts.bodies.map((b) => ({ value: b.id, label: b.shortName ? `${b.shortName} — ${b.name}` : b.name }))} />
        <p className="text-small text-muted" role="status">{res.total} tournament{res.total === 1 ? "" : "s"}{filtered ? " match your search" : ""}</p>
        {res.items.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border-strong p-10 text-center">
            <p className="text-lg font-semibold">{filtered ? "No tournaments match these filters" : "No tournaments published yet"}</p>
            <p className="text-muted">{filtered ? "Try fewer filters or a different search." : "Check back soon."}</p>
            {filtered && <Link href="/tournaments" className="mt-3 inline-block font-semibold underline underline-offset-4">Show all tournaments</Link>}
          </div>
        ) : (
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {res.items.map((t) => (
              <li key={t.slug}>
                <Link href={`/tournaments/${t.slug}`} className="group flex h-full flex-col overflow-hidden rounded-2xl border border-border bg-surface shadow-card transition hover:border-border-strong">
                  <div className="relative h-28 bg-stage">
                    {t.banner && (
                      // eslint-disable-next-line @next/next/no-img-element -- permission-checked image route
                      <img src={t.banner} alt="" className="h-full w-full object-cover opacity-80" />
                    )}
                    {t.logo && (
                      // eslint-disable-next-line @next/next/no-img-element -- permission-checked image route
                      <img src={t.logo} alt="" className="absolute bottom-[-20px] left-4 size-14 rounded-xl border border-border bg-white object-contain p-1" />
                    )}
                    <span className="absolute right-3 top-3"><Badge tone={t.status.tone} icon={t.status.key === "LIVE" ? <Radio className="size-3.5" aria-hidden /> : undefined}>{t.status.label}</Badge></span>
                  </div>
                  <div className="flex flex-1 flex-col gap-1 p-4 pt-7">
                    <p className="text-lg font-bold leading-snug group-hover:underline">{t.name}</p>
                    <p className="flex items-center gap-1.5 text-small text-muted"><CalendarDays className="size-3.5" aria-hidden />{t.startDate ? `${fmt(t.startDate)}${t.endDate && t.endDate !== t.startDate ? ` – ${fmt(t.endDate)}` : ""}` : "Dates to be announced"}</p>
                    {t.venue && <p className="flex items-center gap-1.5 text-small text-muted"><MapPin className="size-3.5" aria-hidden />{t.venue}</p>}
                    <p className="text-small text-muted">{t.scope}{t.host ? ` · ${t.host}` : ""}</p>
                    {t.sports.length > 0 && <p className="mt-auto pt-2 text-small">{t.sports.slice(0, 4).join(" · ")}{t.sports.length > 4 ? ` +${t.sports.length - 4}` : ""}</p>}
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
        {res.pages > 1 && (
          <nav aria-label="Pages" className="flex items-center justify-center gap-4 text-small">
            {res.page > 1 ? <Link className="font-semibold underline underline-offset-4" href={qs(res.page - 1)} rel="prev">← Previous</Link> : <span className="text-muted">← Previous</span>}
            <span>Page {res.page} of {res.pages}</span>
            {res.page < res.pages ? <Link className="font-semibold underline underline-offset-4" href={qs(res.page + 1)} rel="next">Next →</Link> : <span className="text-muted">Next →</span>}
          </nav>
        )}
      </div>
    </>
  );
}

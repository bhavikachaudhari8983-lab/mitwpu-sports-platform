import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { publicViewer } from "@/lib/public-viewer";
import { publicMatchDetail } from "@/lib/public-portal";
import { siteUrl } from "@/lib/portal-page";
import { formatIst } from "@/lib/tournaments";
import { MatchLive } from "@/components/portal/match-live";

export const dynamic = "force-dynamic";
type P = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: P): Promise<Metadata> {
  const d = await publicMatchDetail((await params).id, await publicViewer());
  if (!d) return { title: "Match", robots: { index: false, follow: false } };
  const title = `${d.m.home} v ${d.m.away} · ${d.m.event}`;
  const description = `${d.t.name} · ${d.m.round}${d.m.scheduledAt ? ` · ${formatIst(d.m.scheduledAt)}` : ""}${d.m.score && !d.m.score.provisional ? ` · ${d.m.score.home}–${d.m.score.away}` : ""}`;
  const url = `${siteUrl()}/matches/${d.m.id}`;
  return { title, description, alternates: { canonical: url }, robots: d.t.indexable ? { index: true, follow: true } : { index: false, follow: false }, openGraph: { title, description, url, type: "website", images: d.t.indexable ? [`${siteUrl()}/api/public/tournaments/${d.t.slug}/og`] : [] }, twitter: { card: "summary_large_image", title, description } };
}

/** Public match page: shareable, live-updating, public fields only. */
export default async function PublicMatchPage({ params }: P) {
  const d = await publicMatchDetail((await params).id, await publicViewer());
  if (!d) notFound();
  const m = d.m;
  return (
    <div className="mx-auto max-w-4xl space-y-6 px-4 py-8 pb-24 sm:px-6">
      <nav aria-label="Breadcrumb" className="text-small text-muted"><Link href="/tournaments" className="underline-offset-4 hover:underline">Tournaments</Link> / <Link href={`/tournaments/${d.t.slug}`} className="underline-offset-4 hover:underline">{d.t.name}</Link> / <span>Match {m.number ?? ""}</span></nav>
      <div>
        <p className="text-small font-semibold text-muted">{m.event} · {m.round}{m.group ? ` · Group ${m.group}` : ""}</p>
        <h1 className="mt-1 text-[clamp(1.5rem,4vw,2.25rem)] break-words">{m.home} <span className="font-normal text-muted">v</span> {m.away}</h1>
        <p className="text-small text-muted">{m.scheduledAt ? formatIst(m.scheduledAt) : "Time to be announced"}{m.venue ? ` · ${m.venue}` : ""}</p>
      </div>
      <MatchLive initial={d} />
      {m.changes.length > 0 && (
        <section className="space-y-1 rounded-xl border border-info/40 bg-info-bg p-3 text-small"><p className="font-semibold">Schedule changes</p><ul>{m.changes.map((c, i) => <li key={i}>{formatIst(c.at)} · {c.kind.toLowerCase().replace(/_/g, " ")}{c.reason ? ` — ${c.reason}` : ""}</li>)}</ul></section>
      )}
      <div className="grid gap-4 text-small sm:grid-cols-2">
        {m.venue && <div className="rounded-xl border border-border p-3"><p className="font-semibold">Venue</p><p>{m.venue}</p>{m.venueAddress && <p className="text-muted">{m.venueAddress}</p>}</div>}
        {m.officials.length > 0 && <div className="rounded-xl border border-border p-3"><p className="font-semibold">Officials</p><ul>{m.officials.map((o, i) => <li key={i}>{o.name} <span className="text-muted">({o.duty.toLowerCase().replace(/_/g, " ")})</span></li>)}</ul></div>}
      </div>
      <p className="text-small"><Link href={`/tournaments/${d.t.slug}/schedule`} className="underline underline-offset-4">Tournament schedule</Link> · <a className="underline underline-offset-4" href={`https://wa.me/?text=${encodeURIComponent(`${m.home} v ${m.away} — ${siteUrl()}/matches/${m.id}`)}`} target="_blank" rel="noreferrer">Share on WhatsApp</a></p>
    </div>
  );
}

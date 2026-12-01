import type { Metadata } from "next";
import Link from "next/link";
import { MapPin } from "lucide-react";
import { loadPortal, portalMetadata } from "@/lib/portal-page";
import { publicMatches, publicVenues } from "@/lib/public-portal";
import { PortalShell } from "@/components/portal/portal-shell";
import { PublicMatchList } from "@/components/portal/match-list";

export const dynamic = "force-dynamic";
type P = { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | undefined>> };
export async function generateMetadata({ params, searchParams }: P): Promise<Metadata> {
  return portalMetadata((await params).slug, await searchParams, { title: "Venues", path: "/venues" });
}

/** Venues used by the tournament: name, address, map link, courts and each venue's upcoming matches. No access or
 *  operational notes are shown. */
export default async function VenuesPage({ params, searchParams }: P) {
  const sp = await searchParams;
  const ctx = await loadPortal((await params).slug, sp, "/venues");
  const [venues, upcoming] = await Promise.all([publicVenues(ctx.t.id), publicMatches(ctx.t.id, { status: "upcoming" })]);
  return (
    <PortalShell ctx={ctx} active="/venues">
      {venues.length === 0 ? <div className="space-y-2 rounded-lg border border-dashed border-border-strong p-8 text-center"><p className="text-muted">Venue details will be published by the organisers.</p>{ctx.t.venueText && <p className="whitespace-pre-line">{ctx.t.venueText}</p>}</div> : (
        <div className="space-y-8">
          {venues.map((v) => (
            <section key={v.id} className="space-y-3 rounded-2xl border border-border p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div><h2 className="flex items-center gap-2 text-xl font-bold"><MapPin className="size-5" aria-hidden />{v.name}{v.primary && <span className="text-small font-normal text-muted">· main venue</span>}</h2>{v.address && <p className="text-muted">{v.address}</p>}{v.courts.length > 0 && <p className="text-small">Courts / fields in use: {v.courts.join(", ")}</p>}</div>
                {v.mapUrl && <a href={v.mapUrl} target="_blank" rel="noreferrer" className="rounded-lg border border-border px-3 py-1.5 text-small font-semibold">Open in Maps</a>}
              </div>
              <PublicMatchList matches={upcoming.filter((m) => m.venueId === v.id).slice(0, 10)} showDay empty="No upcoming matches here." />
              <Link href={`${ctx.base}/schedule?${new URLSearchParams({ ...(ctx.preview ? { preview: "1" } : {}), view: "venue", venue: v.id })}`} className="text-small underline underline-offset-4">Full schedule at this venue</Link>
            </section>
          ))}
        </div>
      )}
    </PortalShell>
  );
}

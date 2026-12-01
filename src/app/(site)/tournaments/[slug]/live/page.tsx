import type { Metadata } from "next";
import { loadPortal, portalMetadata } from "@/lib/portal-page";
import { publicMatches } from "@/lib/public-portal";
import { PortalShell } from "@/components/portal/portal-shell";
import { LiveCentre } from "@/components/portal/live-centre";

export const dynamic = "force-dynamic";
type P = { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | undefined>> };
export async function generateMetadata({ params, searchParams }: P): Promise<Metadata> {
  return portalMetadata((await params).slug, await searchParams, { title: "Live", path: "/live" });
}

/** Live match centre: rendered on the server, then kept current by Server-Sent Events (polling as a fallback). */
export default async function LivePage({ params, searchParams }: P) {
  const sp = await searchParams;
  const ctx = await loadPortal((await params).slug, sp, "/live");
  const [live, upcoming] = await Promise.all([publicMatches(ctx.t.id, { status: "live" }), publicMatches(ctx.t.id, { status: "upcoming" })]);
  return (
    <PortalShell ctx={ctx} active="/live">
      {ctx.preview ? <p className="text-muted">Live updates are available once the tournament is public.</p> : (
        <LiveCentre slug={ctx.t.slug} initial={{ live, upcoming: upcoming.filter((m) => m.scheduledAt).slice(0, 8), updatedAt: new Date().toISOString() }} />
      )}
      {!ctx.cfg && null}
    </PortalShell>
  );
}

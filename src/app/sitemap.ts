import type { MetadataRoute } from "next";
import { prisma } from "@/lib/prisma";
import { ANONYMOUS_WHERE, resolvePortal } from "@/lib/public-portal";
import { siteUrl } from "@/lib/portal-page";

export const dynamic = "force-dynamic";

/** Public pages only: tournaments everyone may see (not internal, private, draft, or set to "don't index"). */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base = siteUrl();
  const ts = await prisma.tournament.findMany({ where: ANONYMOUS_WHERE, select: { slug: true, updatedAt: true, settings: { select: { publicPortal: true } } } });
  const sections = ["", "/schedule", "/fixtures", "/results", "/standings", "/teams", "/announcements", "/venues"];
  return [
    { url: `${base}/`, changeFrequency: "daily", priority: 1 },
    { url: `${base}/tournaments`, changeFrequency: "hourly", priority: 0.9 },
    { url: `${base}/events`, changeFrequency: "hourly", priority: 0.6 },
    ...ts.filter((t) => !resolvePortal(t.settings?.publicPortal).noIndex).flatMap((t) => sections.map((s) => ({ url: `${base}/tournaments/${t.slug}${s}`, lastModified: t.updatedAt, changeFrequency: (s === "" ? "daily" : "hourly") as "daily" | "hourly", priority: s === "" ? 0.8 : 0.5 }))),
  ];
}

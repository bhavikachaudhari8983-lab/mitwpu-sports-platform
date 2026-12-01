// Part 10: loads a public tournament page — old slugs redirect, invisible tournaments 404, staff may preview with
// ?preview=1. Shared by every /tournaments/[slug]/… page so the visibility rule is applied once.
import { notFound, permanentRedirect } from "next/navigation";
import { prisma } from "./prisma";
import { getSessionUser } from "./rbac";
import { publicViewer } from "./public-viewer";
import { resolveTournament, tournamentStatus, type Access } from "./public-portal";
import { fromLegacyStatus } from "./tournament-lifecycle";

export type PortalContext = Access & { stage: ReturnType<typeof fromLegacyStatus>; status: ReturnType<typeof tournamentStatus>; live: number; preview: boolean; base: string; q: string };

export async function loadPortal(slug: string, sp: Record<string, string | string[] | undefined>, sub = ""): Promise<PortalContext> {
  const viewer = await publicViewer();
  const wantsPreview = sp.preview === "1";
  const u = wantsPreview ? await getSessionUser() : null;
  const r = await resolveTournament(slug, viewer, { preview: wantsPreview, staff: u && u.role !== "STUDENT" ? { id: u.id, role: u.role } : null });
  if (!r) notFound();
  if ("redirect" in r) permanentRedirect(`/tournaments/${r.redirect}${sub}`);
  const { access } = r;
  const live = await prisma.match.count({ where: { event: { tournamentId: access.t.id }, publishedAt: { not: null }, opStatus: { in: ["IN_PROGRESS", "PERIOD_BREAK", "PAUSED"] } } });
  const stage = fromLegacyStatus(access.t.status, access.t.registrationClosesAt);
  return { ...access, stage, status: tournamentStatus(stage, live), live, preview: access.mode === "PREVIEW", base: `/tournaments/${access.t.slug}`, q: access.mode === "PREVIEW" ? "?preview=1" : "" };
}

const SITE = () => (process.env.PUBLIC_BASE_URL || process.env.NEXTAUTH_URL || "http://localhost:3000").replace(/\/$/, "");
export const siteUrl = SITE;

/** Page metadata: title, description, canonical, Open Graph / Twitter cards, and noindex when not indexable. */
export async function portalMetadata(slug: string, sp: Record<string, string | string[] | undefined>, page: { title: string; path: string; description?: string }) {
  const viewer = await publicViewer();
  const r = await resolveTournament(slug, viewer, { preview: false });
  if (!r || "redirect" in r) return { title: "Tournament", robots: { index: false, follow: false } };
  const t = r.access.t;
  const url = `${SITE()}/tournaments/${t.slug}${page.path}`;
  const description = (page.description ?? t.description ?? `${t.name}: schedule, live scores and results.`).slice(0, 200);
  const title = page.title ? `${page.title} · ${t.name}` : t.name;
  const image = `${SITE()}/api/public/tournaments/${t.slug}/og`;
  return {
    title, description,
    alternates: { canonical: url },
    robots: r.access.indexable && sp.preview !== "1" ? { index: true, follow: true } : { index: false, follow: false },
    openGraph: { title, description, url, type: "website", siteName: "MIT-WPU Sports & Gymkhana", images: r.access.indexable ? [{ url: image, width: 1200, height: 630, alt: t.name }] : [] },
    twitter: { card: "summary_large_image", title, description, images: r.access.indexable ? [image] : [] },
  };
}

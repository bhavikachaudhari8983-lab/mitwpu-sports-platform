import { ApiError } from "@/lib/api";
import { publicViewer } from "@/lib/public-viewer";
import { publicMatches, resolveTournament } from "@/lib/public-portal";
import { publicRateLimit, sseStream } from "@/lib/public-api";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Server-Sent Events: the tournament's live and next matches, pushed when they change. Visibility re-checked each tick. */
export async function GET(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  try { publicRateLimit(req, 5); } catch (e) { return new Response((e as ApiError).message, { status: 429 }); }
  const slug = (await params).slug;
  const viewer = await publicViewer();
  const first = await resolveTournament(slug, viewer);
  if (!first || "redirect" in first) return new Response("Not found", { status: 404 });
  return sseStream(req, async () => {
    const r = await resolveTournament(slug, viewer);
    if (!r || "redirect" in r) return null;
    const [live, upcoming] = await Promise.all([publicMatches(r.access.t.id, { status: "live" }), publicMatches(r.access.t.id, { status: "upcoming" })]);
    return { live, upcoming: upcoming.filter((m) => m.scheduledAt).slice(0, 8), updatedAt: new Date().toISOString() };
  });
}

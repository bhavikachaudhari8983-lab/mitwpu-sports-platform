import { route, ok, ApiError } from "@/lib/api";
import { publicViewer } from "@/lib/public-viewer";
import { publicMatches, resolveTournament } from "@/lib/public-portal";
import { publicHeaders, publicRateLimit } from "@/lib/public-api";

/** Live and next matches of a visible tournament (polling fallback for the live centre). */
export const GET = route<{ params: Promise<{ slug: string }> }>(async (req, { params }) => {
  publicRateLimit(req);
  const viewer = await publicViewer();
  const r = await resolveTournament((await params).slug, viewer);
  if (!r || "redirect" in r) throw new ApiError(404, "Tournament not found");
  return ok(await liveSnapshot(r.access.t.id), { headers: publicHeaders(5, !!viewer) });
});
async function liveSnapshot(tournamentId: string) {
  const [live, upcoming] = await Promise.all([publicMatches(tournamentId, { status: "live" }), publicMatches(tournamentId, { status: "upcoming" })]);
  return { live, upcoming: upcoming.filter((m) => m.scheduledAt).slice(0, 8), updatedAt: new Date().toISOString() };
}

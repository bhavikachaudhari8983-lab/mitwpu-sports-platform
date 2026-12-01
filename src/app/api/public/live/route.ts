import { route, ok } from "@/lib/api";
import { publicLiveMatches } from "@/lib/public-live";

/**
 * Public live scores (for the Part 10 portal and venue screens): published fixtures of publicly visible tournaments
 * only, public fields only. ?tournament=<slug> narrows to one tournament; ?match=<id> to one match. No sign-in needed.
 */
export const GET = route(async (req) => {
  const u = new URL(req.url).searchParams;
  const matches = await publicLiveMatches({ slug: u.get("tournament") || undefined, matchId: u.get("match") || undefined });
  return ok({ matches, serverTime: new Date().toISOString() }, { headers: { "Cache-Control": "public, max-age=5" } });
});

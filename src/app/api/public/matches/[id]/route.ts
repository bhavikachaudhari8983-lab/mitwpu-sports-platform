import { route, ok, ApiError } from "@/lib/api";
import { publicViewer } from "@/lib/public-viewer";
import { publicMatchDetail } from "@/lib/public-portal";
import { publicHeaders, publicRateLimit } from "@/lib/public-api";

/** One published match of a visible tournament: public fields only (polling fallback for the match page). */
export const GET = route<{ params: Promise<{ id: string }> }>(async (req, { params }) => {
  publicRateLimit(req);
  const viewer = await publicViewer();
  const d = await publicMatchDetail((await params).id, viewer);
  if (!d) throw new ApiError(404, "Match not found");
  return ok(d, { headers: publicHeaders(d.m.live ? 3 : 30, !!viewer) });
});

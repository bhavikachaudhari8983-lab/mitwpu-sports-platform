import { route, ok } from "@/lib/api";
import { publicViewer } from "@/lib/public-viewer";
import { discoverTournaments } from "@/lib/public-portal";
import { publicHeaders, publicRateLimit } from "@/lib/public-api";

/**
 * Published tournaments (search, filters, sorting, paging). Same visibility as the discovery page: drafts, private and
 * (for outsiders) internal tournaments never appear. ?q &sport &event &from &to &status &scope &body &institution &venue &sort &page
 */
export const GET = route(async (req) => {
  publicRateLimit(req);
  const u = new URL(req.url).searchParams;
  const pick = (k: string) => { const v = u.get(k)?.trim(); return v ? v.slice(0, 100) : undefined; };
  const viewer = await publicViewer();
  const res = await discoverTournaments({ q: pick("q"), sport: pick("sport"), event: pick("event"), from: pick("from"), to: pick("to"), status: pick("status"), scope: pick("scope"), body: pick("body"), institution: pick("institution"), venue: pick("venue"), sort: pick("sort"), page: Number(u.get("page") ?? 1) || 1 }, viewer);
  return ok(res, { headers: publicHeaders(30, !!viewer) });
});

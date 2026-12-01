import { route, ok, ApiError } from "@/lib/api";
import { publicViewer } from "@/lib/public-viewer";
import { publicAnnouncements, publicMatches, publicParticipants, publicPodiums, publicStandings, publicTeams, publicVenues, resolveTournament } from "@/lib/public-portal";
import { publicHeaders, publicRateLimit } from "@/lib/public-api";

/**
 * Sections of a public tournament: fixtures (?event &date &venue &round &group &team &status), results, standings,
 * teams, announcements, venues. Each applies the tournament's public settings on the server.
 */
export const GET = route<{ params: Promise<{ slug: string; section: string }> }>(async (req, { params }) => {
  publicRateLimit(req);
  const { slug, section } = await params;
  const viewer = await publicViewer();
  const r = await resolveTournament(slug, viewer);
  if (!r || "redirect" in r) throw new ApiError(404, "Tournament not found");
  const { t, cfg } = r.access;
  const u = new URL(req.url).searchParams;
  const s = (k: string) => u.get(k)?.slice(0, 64) || undefined;
  let body: unknown;
  switch (section) {
    case "fixtures": body = { fixtures: await publicMatches(t.id, { eventId: s("event"), date: s("date"), venueId: s("venue"), round: s("round"), group: s("group"), teamId: s("team"), status: (["live", "upcoming", "results", "changed"] as const).find((x) => x === u.get("status")) }) }; break;
    case "results": body = { results: await publicMatches(t.id, { status: "results", eventId: s("event") }), ...(await publicPodiums(t.id)) }; break;
    case "standings": body = { standings: await publicStandings(t.id) }; break;
    case "teams": body = { teams: await publicTeams(t.id, cfg), participants: await publicParticipants(t.id, cfg), rostersPublic: cfg.showRosters }; break;
    case "announcements": body = { announcements: await publicAnnouncements(t.id) }; break;
    case "venues": body = { venues: await publicVenues(t.id) }; break;
    default: throw new ApiError(404, "Not found");
  }
  return ok(body, { headers: publicHeaders(section === "fixtures" ? 10 : 30, !!viewer) });
});

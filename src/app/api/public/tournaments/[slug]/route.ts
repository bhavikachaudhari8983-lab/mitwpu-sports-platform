import { route, ok, ApiError } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { publicViewer } from "@/lib/public-viewer";
import { registrationAction, resolveTournament, scopeLabel, tournamentStatus } from "@/lib/public-portal";
import { fromLegacyStatus } from "@/lib/tournament-lifecycle";
import { publicHeaders, publicRateLimit } from "@/lib/public-api";

/** One public tournament's public information (only fields meant for the public; contact only if the tournament shows it). */
export const GET = route<{ params: Promise<{ slug: string }> }>(async (req, { params }) => {
  publicRateLimit(req);
  const viewer = await publicViewer();
  const r = await resolveTournament((await params).slug, viewer);
  if (!r) throw new ApiError(404, "Tournament not found");
  if ("redirect" in r) return ok({ redirect: `/api/public/tournaments/${r.redirect}` }, { status: 301, headers: { Location: `/api/public/tournaments/${r.redirect}` } });
  const { t, cfg } = r.access;
  const live = await prisma.match.count({ where: { event: { tournamentId: t.id }, publishedAt: { not: null }, opStatus: { in: ["IN_PROGRESS", "PERIOD_BREAK", "PAUSED"] } } });
  const events = await prisma.event.findMany({ where: { tournamentId: t.id, active: true }, select: { id: true, name: true, gender: true, format: true, sport: { select: { name: true } } } });
  return ok({
    slug: t.slug, name: t.name, shortName: t.shortName, season: t.season, edition: t.edition, description: t.description, startDate: t.startDate, endDate: t.endDate,
    registrationOpensAt: t.registrationOpensAt, registrationClosesAt: t.registrationClosesAt, scope: scopeLabel(t.scope), host: t.hostInstitutionRef?.officialName ?? t.hostInstitution,
    status: tournamentStatus(fromLegacyStatus(t.status, t.registrationClosesAt), live), live, formatSummary: t.formatSummary, venueText: t.venueText, sponsors: t.sponsorsText,
    contact: cfg.showContact ? { name: t.contactName, email: t.contactEmail, phone: t.contactPhone } : null,
    logo: t.logoKey ? `/api/tournament-image/${t.id}?kind=logo` : null, banner: t.bannerKey ? `/api/tournament-image/${t.id}?kind=banner` : null,
    events: events.map((e) => ({ id: e.id, sport: e.sport.name, name: e.name, gender: e.gender, format: e.format })),
    registration: await registrationAction(t),
    links: { page: `/tournaments/${t.slug}`, fixtures: `/api/public/tournaments/${t.slug}/fixtures`, results: `/api/public/tournaments/${t.slug}/results`, standings: `/api/public/tournaments/${t.slug}/standings`, teams: `/api/public/tournaments/${t.slug}/teams`, announcements: `/api/public/tournaments/${t.slug}/announcements`, venues: `/api/public/tournaments/${t.slug}/venues`, live: `/api/public/tournaments/${t.slug}/live` },
  }, { headers: publicHeaders(30, !!viewer) });
});

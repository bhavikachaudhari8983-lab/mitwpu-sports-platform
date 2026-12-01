// Public view of one tournament. Only public information: names, institutions, schedule, scores (except disputed or
// under-review results), announcements and the public configuration. Never IDs, ages, contacts or documents.
import { prisma } from "./prisma";
import { sideOf } from "./competition";
import { isPublishable } from "./result-status";
import { PUBLIC_STATUSES, fromLegacyStatus, statusText } from "./tournament-lifecycle";
import { visibleToPublic } from "./tournament-workflows";

const sides = {
  homeTeam: { include: { school: true } }, awayTeam: { include: { school: true } },
  homeStudent: { select: { id: true, fullName: true, universityName: true, school: { select: { name: true } } } },
  awayStudent: { select: { id: true, fullName: true, universityName: true, school: { select: { name: true } } } },
} as const;

export async function publicTournament(slug: string, viewer: { role?: string; isOurUniversity?: boolean } | null = null) {
  const t = await prisma.tournament.findUnique({ where: { slug } });
  if (!t) return null;
  const stage = fromLegacyStatus(t.status, t.registrationClosesAt);
  if (!PUBLIC_STATUSES.includes(stage)) return null; // drafts / under review / approved are private
  if (!visibleToPublic(t.visibility, viewer)) return null; // visibility never overrides permissions; it only narrows
  const notice = await lifecycleNotice(t.id, stage);
  const [events, matches, changes, announcements] = await Promise.all([
    prisma.event.findMany({ where: { tournamentId: t.id, active: true }, include: { sport: true }, orderBy: [{ sport: { name: "asc" } }, { name: "asc" }] }),
    prisma.match.findMany({ where: { event: { tournamentId: t.id }, bye: false, publishedAt: { not: null } }, include: { event: { include: { sport: true } }, court: { include: { venue: true } }, ...sides }, orderBy: [{ scheduledAt: "asc" }, { round: "asc" }, { slot: "asc" }] }),
    prisma.scheduleChange.findMany({ where: { match: { event: { tournamentId: t.id }, publishedAt: { not: null } }, kind: { not: "SCHEDULED" }, createdAt: { gt: new Date(0) } }, include: { match: { include: { event: true } } }, orderBy: { createdAt: "desc" }, take: 15 }),
    prisma.announcement.findMany({ where: { audience: "EVERYONE", AND: [{ OR: [{ tournamentId: t.id }, { tournamentId: null, event: { tournamentId: t.id } }] }, { OR: [{ status: "PUBLISHED" }, { status: "SCHEDULED", publishAt: { lte: new Date() } }] }] }, orderBy: { createdAt: "desc" }, take: 5 }),
  ]);
  const view = (m: (typeof matches)[number]) => {
    const pub = isPublishable(m.resultStatus);
    const live = m.liveState && pub ? (JSON.parse(m.liveState) as { summary?: string }) : null;
    return {
      id: m.id, eventId: m.eventId, number: m.matchNumber, sport: m.event.sport.name, event: m.event.name, round: m.roundLabel, group: m.group,
      home: sideOf(m, "HOME")?.name ?? "To be decided", away: sideOf(m, "AWAY")?.name ?? "To be decided",
      homeInst: sideOf(m, "HOME")?.institution ?? "", awayInst: sideOf(m, "AWAY")?.institution ?? "",
      when: m.scheduledAt, court: m.court ? `${m.court.venue.name} · ${m.court.name}` : m.venue, status: m.status, statusReason: m.statusReason,
      score: pub && m.homeScore != null ? `${m.homeScore}–${m.awayScore}` : null, detail: live?.summary ?? null,
      result: m.resultStatus, winner: pub ? m.winner : null,
    };
  };
  const all = matches.map(view);
  return {
    t, stage, stageLabel: statusText(stage), notice,
    events: events.map((e) => ({ id: e.id, name: `${e.sport.name} · ${e.name}`, format: e.format })),
    live: all.filter((m) => m.status === "LIVE"),
    upcoming: all.filter((m) => m.status === "SCHEDULED").slice(0, 30),
    postponed: all.filter((m) => m.status === "POSTPONED" || m.status === "CANCELLED"),
    results: all.filter((m) => m.status === "COMPLETED" || m.status === "WALKOVER").reverse().slice(0, 40),
    changes: changes.map((c) => ({ id: c.id, at: c.createdAt, event: c.match.event.name, round: c.match.roundLabel, kind: c.kind, reason: c.reason })),
    announcements: announcements.map((a) => ({ id: a.id, title: a.title, body: a.body, at: a.createdAt })),
  };
}

export async function publicTournamentList(viewer: { role?: string; isOurUniversity?: boolean } | null = null) {
  const ts = await prisma.tournament.findMany({ orderBy: [{ startDate: "desc" }] });
  return ts.map((t) => ({ ...t, stage: fromLegacyStatus(t.status, t.registrationClosesAt) })).filter((t) => PUBLIC_STATUSES.includes(t.stage) && visibleToPublic(t.visibility, viewer)).map((t) => ({ slug: t.slug, name: t.name, season: t.season, startDate: t.startDate, endDate: t.endDate, stageLabel: statusText(t.stage), host: t.hostInstitution, scope: t.scope }));
}

/** Public notice for a paused, postponed or cancelled tournament (the reason given, never internal notes). */
export async function lifecycleNotice(tournamentId: string, stage: string): Promise<{ kind: string; text: string } | null> {
  if (!["SUSPENDED", "POSTPONED", "CANCELLED"].includes(stage)) return null;
  const last = await prisma.tournamentStatusChange.findFirst({ where: { tournamentId, toStatus: stage }, orderBy: { createdAt: "desc" } });
  const what = stage === "SUSPENDED" ? "paused" : stage === "POSTPONED" ? "postponed" : "cancelled";
  const t = await prisma.tournament.findUnique({ where: { id: tournamentId }, select: { postponementState: true, startDate: true, endDate: true } });
  const extra = stage === "POSTPONED" ? (t?.postponementState === "NEW_DATE_CONFIRMED" ? ` New dates: ${t.startDate} to ${t.endDate}.` : " New dates will be announced.") : "";
  return { kind: stage, text: `This tournament is ${what}${last?.reason ? `: ${last.reason}` : "."}${extra}` };
}

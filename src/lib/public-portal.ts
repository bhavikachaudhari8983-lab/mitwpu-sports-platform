// Part 10: the public tournament portal. Every public read goes through here, so visibility is enforced once, on the
// server: a tournament is public only when its lifecycle stage is public (not draft / under review / approved) AND its
// visibility lets this viewer see it (PUBLIC / INVITATION_ONLY for everyone, INTERNAL for MIT-WPU only, PRIVATE never).
// Only fields explicitly meant for the public leave this module — never documents, dates of birth, contacts of
// participants, verification records, internal notes or unapproved scores.
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { can } from "./permissions";
import { PUBLIC_STATUSES, fromLegacyStatus, type LifecycleStatus } from "./tournament-lifecycle";
import { visibleToPublic } from "./tournament-workflows";
import { registrationWindowProblem, SCOPE_LABEL, type TournamentScope } from "./tournaments";
import { sideOf, standings } from "./competition";
import { configForTournament } from "./match-config";
import { publicStatus as publicMatchStatus } from "./public-live";
import { placeholders } from "./fixture-views";
import { countsInStandings, isPublishable } from "./result-status";

export type Viewer = { role?: string; isOurUniversity?: boolean } | null;

// ---------------------------------------------------------------- portal settings
export const portalSchema = z.object({
  /** Team list (names, institutions, logos). Default on. */
  showTeams: z.boolean().optional(),
  /** Team members' names, shirt numbers and positions. Default OFF (university decision). */
  showRosters: z.boolean().optional(),
  /** Team captains' names. Default off. */
  showCaptains: z.boolean().optional(),
  /** List of individual entrants (names, institutions) per event. Their names appear in fixtures anyway. Default on. */
  showParticipants: z.boolean().optional(),
  /** APPROVED: only approved / corrected / final results. PROVISIONAL: also submitted results awaiting review, marked
   *  provisional. Disputed results are never shown. Default APPROVED. */
  resultsVisibility: z.enum(["APPROVED", "PROVISIONAL"]).optional(),
  /** Scoring timeline on the public match page (goals, points, periods — never incidents or cards). Default on. */
  showMatchEvents: z.boolean().optional(),
  /** Officials' names on the public match page. Default off. */
  showOfficials: z.boolean().optional(),
  /** The tournament's public contact (contact name / email / phone fields). Default on. */
  showContact: z.boolean().optional(),
  /** Download of verified / approved rulebooks attached to the published settings. Default off. */
  showDocuments: z.boolean().optional(),
  /** Ask search engines not to index the tournament's pages. Default off. */
  noIndex: z.boolean().optional(),
}).strict();
export type PortalConfig = Required<z.infer<typeof portalSchema>>;
export const PORTAL_DEFAULTS: PortalConfig = { showTeams: true, showRosters: false, showCaptains: false, showParticipants: true, resultsVisibility: "APPROVED", showMatchEvents: true, showOfficials: false, showContact: true, showDocuments: false, noIndex: false };
export function resolvePortal(json: string | null | undefined): PortalConfig {
  let raw: unknown = {};
  try { raw = json ? JSON.parse(json) : {}; } catch { raw = {}; }
  const r = portalSchema.safeParse(raw);
  return { ...PORTAL_DEFAULTS, ...(r.success ? r.data : {}) };
}
export async function portalConfig(tournamentId: string): Promise<PortalConfig> {
  const s = await prisma.tournamentSettings.findUnique({ where: { tournamentId }, select: { publicPortal: true } });
  return resolvePortal(s?.publicPortal);
}

// ---------------------------------------------------------------- visibility
/** Stored statuses that can be public (lifecycle public stages + the legacy "ACTIVE"). */
const PUBLIC_DB_STATUSES = [...PUBLIC_STATUSES, "ACTIVE"];
/** Tournaments anyone (signed out) may see. INTERNAL ones are added for MIT-WPU viewers by `publicWhere`. */
export function publicWhere(viewer: Viewer): Prisma.TournamentWhereInput {
  const vis = ["PUBLIC", "INVITATION_ONLY", ...(viewer && (viewer.role !== "STUDENT" || viewer.isOurUniversity) ? ["INTERNAL"] : [])];
  return { status: { in: PUBLIC_DB_STATUSES }, visibility: { in: vis } };
}
/** Only tournaments every anonymous visitor can see (sitemap, public feeds, search engines). */
export const ANONYMOUS_WHERE: Prisma.TournamentWhereInput = { status: { in: PUBLIC_DB_STATUSES }, visibility: { in: ["PUBLIC", "INVITATION_ONLY"] } };

/** Events whose matches and results anyone may see: legacy events without a tournament, or a public tournament's. */
export const PUBLIC_EVENT_WHERE: Prisma.EventWhereInput = { active: true, OR: [{ tournamentId: null }, { tournament: ANONYMOUS_WHERE }] };

export function isPubliclyVisible(t: { status: string; registrationClosesAt: Date | null; visibility: string }, viewer: Viewer) {
  return PUBLIC_STATUSES.includes(fromLegacyStatus(t.status, t.registrationClosesAt)) && visibleToPublic(t.visibility, viewer);
}

export type Access = { t: Awaited<ReturnType<typeof loadTournament>> & {}; mode: "PUBLIC" | "PREVIEW"; indexable: boolean; cfg: PortalConfig };
const loadTournament = (where: Prisma.TournamentWhereUniqueInput) => prisma.tournament.findUnique({ where, include: { hostInstitutionRef: { select: { officialName: true, city: true } } } });

/**
 * Resolves a public tournament address. Returns `redirect` for an earlier slug, `access` when this viewer may see it
 * (PREVIEW for the tournament's staff looking at an unpublished / private one with ?preview=1), or null (= 404).
 */
export async function resolveTournament(slug: string, viewer: Viewer, opts: { preview?: boolean; staff?: { id: string; role: string } | null } = {}): Promise<{ redirect: string } | { access: Access } | null> {
  if (!/^[a-z0-9-]{1,80}$/.test(slug)) return null;
  const t = await loadTournament({ slug });
  if (!t) {
    const old = await prisma.tournamentSlug.findUnique({ where: { slug }, include: { tournament: { select: { slug: true } } } });
    return old && old.tournament.slug !== slug ? { redirect: old.tournament.slug } : null;
  }
  const cfg = await portalConfig(t.id);
  if (isPubliclyVisible(t, viewer)) return { access: { t, mode: "PUBLIC", indexable: ["PUBLIC", "INVITATION_ONLY"].includes(t.visibility) && !cfg.noIndex, cfg } };
  if (opts.preview && opts.staff && opts.staff.role !== "STUDENT" && (await can(opts.staff, "tournaments.view", { tournamentId: t.id }))) return { access: { t, mode: "PREVIEW", indexable: false, cfg } };
  return null;
}

// ---------------------------------------------------------------- status
export type PublicStatus = { key: string; label: string; tone: "success" | "warning" | "danger" | "info" | "neutral" };
/** The public status word, from the lifecycle stage (and live matches) — never guessed from dates. */
export function tournamentStatus(stage: LifecycleStatus, liveMatches: number): PublicStatus {
  switch (stage) {
    case "PUBLISHED": return { key: "UPCOMING", label: "Upcoming", tone: "info" };
    case "REGISTRATION_OPEN": return { key: "REGISTRATION_OPEN", label: "Registration open", tone: "success" };
    case "REGISTRATION_CLOSED": case "VERIFICATION": case "PARTICIPANTS_CONFIRMED": return { key: "REGISTRATION_CLOSED", label: "Registration closed", tone: "neutral" };
    case "FIXTURES_GENERATED": return liveMatches ? { key: "LIVE", label: "Live", tone: "danger" } : { key: "FIXTURES_RELEASED", label: "Fixtures released", tone: "info" };
    case "TOURNAMENT_IN_PROGRESS": return liveMatches ? { key: "LIVE", label: "Live", tone: "danger" } : { key: "IN_PROGRESS", label: "In progress", tone: "info" };
    case "SUSPENDED": return { key: "PAUSED", label: "Paused", tone: "warning" };
    case "POSTPONED": return { key: "POSTPONED", label: "Postponed", tone: "warning" };
    case "COMPLETED": case "RESULTS_VERIFIED": case "CERTIFICATES_ISSUED": return { key: "COMPLETED", label: "Completed", tone: "success" };
    case "ARCHIVED": return { key: "ARCHIVED", label: "Completed · archived", tone: "neutral" };
    case "CANCELLED": return { key: "CANCELLED", label: "Cancelled", tone: "danger" };
    default: return { key: "UNPUBLISHED", label: "Not published", tone: "neutral" };
  }
}
/** Status filter buckets → lifecycle stages. */
export const STATUS_BUCKETS: Record<string, { label: string; stages: string[] }> = {
  upcoming: { label: "Upcoming", stages: ["PUBLISHED"] },
  registration: { label: "Registration open", stages: ["REGISTRATION_OPEN"] },
  closed: { label: "Registration closed", stages: ["REGISTRATION_CLOSED", "VERIFICATION", "PARTICIPANTS_CONFIRMED"] },
  fixtures: { label: "Fixtures released", stages: ["FIXTURES_GENERATED"] },
  progress: { label: "In progress / live", stages: ["TOURNAMENT_IN_PROGRESS"] },
  paused: { label: "Paused or postponed", stages: ["SUSPENDED", "POSTPONED"] },
  completed: { label: "Completed", stages: ["COMPLETED", "RESULTS_VERIFIED", "CERTIFICATES_ISSUED"] },
  archived: { label: "Archived", stages: ["ARCHIVED"] },
  cancelled: { label: "Cancelled", stages: ["CANCELLED"] },
};
export const SCOPE_FILTERS: Record<string, string> = { INTERNAL: "MIT-WPU only", INTER_COLLEGE: "Inter-college", INTER_UNIVERSITY: "Inter-university", OPEN: "Open to other universities", INVITATIONAL: "Invitational", NATIONAL: "National", INTERNATIONAL: "International", OTHER: "Other" };
export const scopeLabel = (s: string) => SCOPE_LABEL[s as TournamentScope] ?? s;

// ---------------------------------------------------------------- discovery
export type DiscoveryFilters = { q?: string; sport?: string; event?: string; from?: string; to?: string; status?: string; scope?: string; body?: string; institution?: string; venue?: string; sort?: string; page?: number };
const isSqlite = () => (process.env.DATABASE_URL ?? "").startsWith("file:");
/** Case-insensitive "contains" on both SQLite (LIKE is already) and PostgreSQL (needs mode). */
export const ci = (q: string) => (isSqlite() ? { contains: q } : { contains: q, mode: "insensitive" as const });
const date = (v?: string) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);

export const PAGE_SIZE = 12;
/** Published tournaments matching the filters, one page, with what the cards need (no N+1: one query per kind). */
export async function discoverTournaments(f: DiscoveryFilters, viewer: Viewer) {
  const and: Prisma.TournamentWhereInput[] = [publicWhere(viewer)];
  const q = f.q?.trim().slice(0, 80);
  if (q) and.push({ OR: [{ name: ci(q) }, { shortName: ci(q) }, { code: ci(q) }] });
  if (f.sport) and.push({ events: { some: { sportId: f.sport, active: true } } });
  if (f.event) and.push({ events: { some: { name: f.event, active: true } } });
  const from = date(f.from), to = date(f.to);
  if (to) and.push({ startDate: { lte: to } });
  if (from) and.push({ OR: [{ endDate: { gte: from } }, { endDate: null, startDate: { gte: from } }] });
  if (f.status && STATUS_BUCKETS[f.status]) and.push({ status: { in: STATUS_BUCKETS[f.status].stages } });
  if (f.scope && SCOPE_FILTERS[f.scope]) and.push({ scope: f.scope });
  // Governing body (AIU or any other) comes from the registry links organisers made in Part 4; nothing is assumed by name.
  if (f.body) and.push({ governingBodies: { some: { governingBodyId: f.body } } });
  if (f.institution) and.push({ OR: [{ hostInstitutionId: f.institution }, { registeredTeams: { some: { institutionId: f.institution, status: "APPROVED" } } }, { delegations: { some: { institutionId: f.institution } } }] });
  if (f.venue) and.push({ venues: { some: { venueId: f.venue, active: true } } });
  const where: Prisma.TournamentWhereInput = { AND: and };
  const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
  const orderBy: Prisma.TournamentOrderByWithRelationInput[] = f.sort === "updated" ? [{ updatedAt: "desc" }] : f.sort === "results" ? [{ completedAt: { sort: "desc", nulls: "last" } }, { endDate: "desc" }] : f.sort === "name" ? [{ name: "asc" }] : [{ startDate: { sort: "asc", nulls: "last" } }];
  const page = Math.max(1, Math.min(500, f.page ?? 1));
  // "Upcoming first": unfinished tournaments first, then finished ones (newest first).
  const total = await prisma.tournament.count({ where });
  let ids: string[];
  if (!f.sort || f.sort === "upcoming") {
    const all = await prisma.tournament.findMany({ where, select: { id: true, startDate: true, endDate: true, status: true }, orderBy: { startDate: { sort: "asc", nulls: "last" } } });
    const done = (s: string) => ["COMPLETED", "RESULTS_VERIFIED", "CERTIFICATES_ISSUED", "ARCHIVED", "CANCELLED"].includes(s);
    const sorted = [...all.filter((t) => !done(t.status) && (t.endDate ?? t.startDate ?? "9999") >= today), ...all.filter((t) => !done(t.status) && (t.endDate ?? t.startDate ?? "9999") < today), ...all.filter((t) => done(t.status)).reverse()];
    ids = sorted.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE).map((t) => t.id);
  } else ids = (await prisma.tournament.findMany({ where, orderBy, skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE, select: { id: true } })).map((t) => t.id);
  const rows = await prisma.tournament.findMany({ where: { id: { in: ids } }, include: { hostInstitutionRef: { select: { officialName: true } }, events: { where: { active: true }, select: { sport: { select: { name: true } } } }, venues: { where: { active: true }, select: { isPrimary: true, venueId: true } } } });
  const venueNames = new Map((await prisma.venue.findMany({ where: { id: { in: rows.flatMap((r) => r.venues.map((v) => v.venueId)) } }, select: { id: true, name: true } })).map((v) => [v.id, v.name]));
  const live = new Map((await prisma.match.groupBy({ by: ["eventId"], where: { publishedAt: { not: null }, opStatus: { in: ["IN_PROGRESS", "PERIOD_BREAK", "PAUSED"] }, event: { tournamentId: { in: ids } } }, _count: { _all: true } })).map((g) => [g.eventId, g._count._all]));
  const liveEvents = live.size ? await prisma.event.findMany({ where: { id: { in: [...live.keys()] } }, select: { id: true, tournamentId: true } }) : [];
  const liveBy = new Map<string, number>();
  for (const e of liveEvents) if (e.tournamentId) liveBy.set(e.tournamentId, (liveBy.get(e.tournamentId) ?? 0) + (live.get(e.id) ?? 0));
  const byId = new Map(rows.map((r) => [r.id, r]));
  const items = ids.map((id) => byId.get(id)!).filter(Boolean).map((t) => {
    const stage = fromLegacyStatus(t.status, t.registrationClosesAt);
    return {
      slug: t.slug, name: t.name, shortName: t.shortName, season: t.season, startDate: t.startDate, endDate: t.endDate, host: t.hostInstitutionRef?.officialName ?? t.hostInstitution,
      scope: scopeLabel(t.scope), status: tournamentStatus(stage, liveBy.get(t.id) ?? 0), sports: [...new Set(t.events.map((e) => e.sport.name))].sort(),
      venue: t.venues.find((v) => v.isPrimary) ? venueNames.get(t.venues.find((v) => v.isPrimary)!.venueId) ?? null : t.venueText, logo: t.logoKey ? `/api/tournament-image/${t.id}?kind=logo` : null, banner: t.bannerKey ? `/api/tournament-image/${t.id}?kind=banner` : null, updatedAt: t.updatedAt,
      live: liveBy.get(t.id) ?? 0,
    };
  });
  return { items, total, page, pages: Math.max(1, Math.ceil(total / PAGE_SIZE)) };
}

/** Options for the discovery filters, from public tournaments only (nothing about private ones leaks). */
export async function discoveryOptions(viewer: Viewer) {
  const where = publicWhere(viewer);
  const [sports, events, venues, institutions, bodies] = await Promise.all([
    prisma.sport.findMany({ where: { events: { some: { active: true, tournament: where } } }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    prisma.event.findMany({ where: { active: true, tournament: where }, select: { name: true }, distinct: ["name"], orderBy: { name: "asc" } }),
    prisma.venue.findMany({ where: { active: true, id: { in: (await prisma.tournamentVenue.findMany({ where: { active: true, tournament: where }, select: { venueId: true } })).map((v) => v.venueId) } }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    prisma.institution.findMany({ where: { OR: [{ hostedTournaments: { some: where } }, { teams: { some: { status: "APPROVED", tournament: where } } }] }, select: { id: true, officialName: true }, orderBy: { officialName: "asc" }, take: 300 }),
    prisma.governingBody.findMany({ where: { tournaments: { some: { tournament: where } } }, select: { id: true, name: true, shortName: true }, orderBy: { name: "asc" } }),
  ]);
  return { sports, events: events.map((e) => e.name), venues, institutions, bodies };
}

// ---------------------------------------------------------------- registration action (Part 5)
export type RegistrationAction = { open: boolean; message: string; actions: Array<{ label: string; href: string }> };
/** What a visitor can do about registration, from the tournament's own lifecycle, window, modes and limits. */
export async function registrationAction(t: { id: string; slug: string; name: string; status: string; visibility: string; registrationOpensAt: Date | null; registrationClosesAt: Date | null; hasRegistration: boolean; participantLimit: number | null; teamLimit: number | null; scope: string }): Promise<RegistrationAction> {
  if (!t.hasRegistration) return { open: false, message: "This tournament doesn't take registrations: participants are named by the organisers.", actions: [] };
  const problem = registrationWindowProblem(t);
  if (problem) return { open: false, message: `${problem}.`, actions: [] };
  const { effectiveConfig } = await import("./tournament-config-versions");
  const { config } = await effectiveConfig(t.id);
  const modes = ((config.sections as Record<string, { modes?: string[] }>).registration?.modes ?? []) as string[];
  if (t.participantLimit && (await prisma.registration.count({ where: { tournamentId: t.id, status: { notIn: ["DRAFT", "STARTED", "WITHDRAWN", "CANCELLED", "REJECTED"] } } })) >= t.participantLimit) return { open: false, message: "Registration is full: the participant limit has been reached.", actions: [] };
  const actions: RegistrationAction["actions"] = [];
  const individual = !modes.length || modes.includes("INDIVIDUAL") || modes.includes("OPEN");
  const { athleteSignInAvailable } = await import("./athlete-access");
  if (individual && athleteSignInAvailable()) actions.push({ label: "Register as an athlete", href: `/registrations#t-${t.id}` });
  if (modes.includes("TEAM")) {
    const full = t.teamLimit ? (await prisma.team.count({ where: { tournamentId: t.id, status: { notIn: ["DRAFT", "WITHDRAWN", "CANCELLED", "REJECTED"] } } })) >= t.teamLimit : false;
    if (!full) actions.push({ label: "Register a team (team managers)", href: "/staff/login?callbackUrl=/portal/teams" });
  }
  if (modes.includes("DELEGATION") || modes.includes("INVITATION")) actions.push({ label: modes.includes("INVITATION") ? "Invited institutions: open your delegation" : "Institutions: register a delegation", href: "/staff/login?callbackUrl=/portal" });
  if (!actions.length) return { open: false, message: individual && !(await import("./athlete-access")).athleteSignInAvailable() ? "Registration is open. Online athlete sign-in isn't connected on this site yet, so entries are made through the sports office and team managers." : "Registration is full or restricted for this tournament.", actions: [] };
  return { open: true, message: t.registrationClosesAt ? `Registration is open until ${t.registrationClosesAt.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })}.` : "Registration is open.", actions };
}

// ---------------------------------------------------------------- matches
const sides = {
  homeTeam: { include: { school: true, institution: { select: { officialName: true } } } }, awayTeam: { include: { school: true, institution: { select: { officialName: true } } } },
  homeStudent: { select: { id: true, fullName: true, universityName: true, school: { select: { name: true } } } },
  awayStudent: { select: { id: true, fullName: true, universityName: true, school: { select: { name: true } } } },
} as const;

/**
 * Whether a match's score may be shown publicly: live scores only when the tournament shows them; finished results
 * when approved (or, if the tournament chose so, provisionally while awaiting review). Disputed / under review: never.
 */
export function scoreVisibility(m: { opStatus: string; resultStatus: string; homeScore: number | null }, cfg: { publicLiveScores: boolean; resultsVisibility: string }): { show: boolean; provisional: boolean } {
  if (m.homeScore == null || !isPublishable(m.resultStatus)) return { show: false, provisional: false };
  if (["IN_PROGRESS", "PERIOD_BREAK", "PAUSED", "SUSPENDED"].includes(m.opStatus)) return { show: cfg.publicLiveScores, provisional: false };
  if (["CONFIRMED", "CORRECTED", "FINALIZED", "NONE"].includes(m.resultStatus)) return { show: true, provisional: false };
  if (m.resultStatus === "PENDING_CONFIRMATION") return { show: cfg.resultsVisibility === "PROVISIONAL", provisional: true };
  return { show: false, provisional: false };
}

export type MatchFilters = { eventId?: string; date?: string; venueId?: string; round?: string; group?: string; teamId?: string; status?: "live" | "upcoming" | "results" | "changed" };
/** Published fixtures of a public tournament with only public fields, schedule-change markers and placeholders. */
export async function publicMatches(tournamentId: string, f: MatchFilters = {}) {
  const [ops, cfg] = await Promise.all([configForTournament(tournamentId), portalConfig(tournamentId)]);
  const vis = { publicLiveScores: ops.publicLiveScores, resultsVisibility: cfg.resultsVisibility };
  const where: Prisma.MatchWhereInput = { event: { tournamentId, active: true }, publishedAt: { not: null }, bye: false };
  const and: Prisma.MatchWhereInput[] = [];
  if (f.eventId) where.eventId = f.eventId;
  if (f.venueId) where.court = { venueId: f.venueId };
  if (f.round) where.roundLabel = f.round;
  if (f.group) where.group = f.group;
  if (f.teamId) and.push({ OR: [{ homeTeamId: f.teamId }, { awayTeamId: f.teamId }] });
  if (f.date && /^\d{4}-\d{2}-\d{2}$/.test(f.date)) { const s = new Date(`${f.date}T00:00:00+05:30`); and.push({ scheduledAt: { gte: s, lt: new Date(s.getTime() + 86_400_000) } }); }
  if (f.status === "live") where.opStatus = { in: ["IN_PROGRESS", "PERIOD_BREAK", "PAUSED", "SUSPENDED"] };
  if (f.status === "upcoming") where.opStatus = { in: ["SCHEDULED", "CHECK_IN_OPEN", "AWAITING_TEAM_SHEETS", "AWAITING_OFFICIALS", "READY"] };
  if (f.status === "results") where.opStatus = { in: ["RESULT_APPROVED", "RESULT_PENDING_REVIEW", "COMPLETED", "DISPUTED", "WALKOVER"] };
  if (and.length) where.AND = and;
  const ms = await prisma.match.findMany({ where, include: { event: { include: { sport: true } }, court: { include: { venue: true } }, scheduleChanges: { where: { kind: { in: ["RESCHEDULED", "COURT_CHANGED", "POSTPONED", "CANCELLED", "REINSTATED"] } }, orderBy: { createdAt: "desc" }, take: 1 } , ...sides }, orderBy: [{ scheduledAt: { sort: "asc", nulls: "last" } }, { matchNumber: "asc" }], take: 500 });
  const eventIds = [...new Set(ms.map((m) => m.eventId))];
  const links = eventIds.length ? await prisma.match.findMany({ where: { eventId: { in: eventIds } }, select: { id: true, matchNumber: true, nextMatchId: true, nextSide: true, loserNextMatchId: true, loserNextSide: true } }) : [];
  const ph = placeholders(links);
  const rows = ms.map((m) => {
    const h = sideOf(m, "HOME"), a = sideOf(m, "AWAY");
    const sv = scoreVisibility(m, vis);
    const change = m.scheduleChanges[0];
    const changedAfterPublish = !!change && !!m.publishedAt && change.createdAt > m.publishedAt;
    const inst = (side: "HOME" | "AWAY") => { const team = side === "HOME" ? m.homeTeam : m.awayTeam; return team?.institution?.officialName ?? (side === "HOME" ? h : a)?.institution ?? ""; };
    return {
      id: m.id, number: m.matchNumber, eventId: m.eventId, event: `${m.event.sport.name} · ${m.event.name}`, sport: m.event.sport.name, stage: m.stage, round: m.roundLabel, roundNo: m.round, group: m.group, bracket: m.bracket, division: m.division,
      home: h?.name ?? ph.get(`${m.id}:HOME`) ?? "To be decided", away: a?.name ?? ph.get(`${m.id}:AWAY`) ?? "To be decided", homeKnown: !!h, awayKnown: !!a,
      homeTeamId: m.homeTeamId, awayTeamId: m.awayTeamId, homeInst: inst("HOME"), awayInst: inst("AWAY"),
      scheduledAt: m.scheduledAt, venueId: m.court?.venueId ?? null, venue: m.court ? m.court.venue.name : m.venue, court: m.court?.name ?? null,
      opStatus: m.opStatus, status: publicMatchStatus(m.opStatus), live: ["IN_PROGRESS", "PERIOD_BREAK", "PAUSED"].includes(m.opStatus), statusReason: ["POSTPONED", "CANCELLED", "SUSPENDED"].includes(m.opStatus) || m.status === "POSTPONED" ? m.statusReason : null,
      score: sv.show ? `${m.homeScore}–${m.awayScore}` : null, homeScore: sv.show ? m.homeScore : null, awayScore: sv.show ? m.awayScore : null, tiebreak: sv.show && m.homeTiebreak != null ? `${m.homeTiebreak}–${m.awayTiebreak}` : null, provisional: sv.provisional, underReview: ["DISPUTED", "UNDER_REVIEW"].includes(m.resultStatus),
      winner: sv.show && !sv.provisional ? m.winner : null,
      changed: changedAfterPublish ? { kind: change!.kind, at: change!.createdAt, reason: change!.reason } : null,
    };
  });
  return f.status === "changed" ? rows.filter((r) => r.changed) : rows;
}
export type PublicMatchRow = Awaited<ReturnType<typeof publicMatches>>[number];

// ---------------------------------------------------------------- standings and brackets
/** Group / league tables from approved results with each event's own points and tie-breakers (Part 8 rules). */
export async function publicStandings(tournamentId: string) {
  const events = await prisma.event.findMany({ where: { tournamentId, active: true, format: { in: ["LEAGUE", "GROUPS_KNOCKOUT", "SWISS"] } }, include: { sport: true }, orderBy: [{ sport: { name: "asc" } }, { name: "asc" }] });
  const out = [];
  for (const ev of events) {
    const ms = await prisma.match.findMany({ where: { eventId: ev.id, publishedAt: { not: null } }, include: { court: { include: { venue: true } }, ...sides } });
    const scoped = ev.format === "GROUPS_KNOCKOUT" ? ms.filter((m) => m.group) : ms;
    const groups = [...new Set(scoped.map((m) => `${m.division ?? ""}|${m.group ?? ""}`))].sort();
    const tables = groups.map((g) => {
      const [division, group] = g.split("|");
      const gm = scoped.filter((m) => (m.division ?? "") === division && (m.group ?? "") === group);
      const rows = standings(gm, ev.pointsWin, ev.pointsDraw, ev.tieBreakers?.split(","));
      const played = gm.filter((m) => !m.bye && countsInStandings(m)).length, total = gm.filter((m) => !m.bye && m.status !== "CANCELLED").length;
      return { division: division || null, group: group || null, rows: rows.map((r) => ({ name: r.name, institution: r.institution, teamId: r.teamId, p: r.p, w: r.w, d: r.d, l: r.l, f: r.f, a: r.a, pts: r.pts })), qualifiers: ev.format === "GROUPS_KNOCKOUT" ? ev.qualifiersPerGroup ?? 2 : 0, complete: total > 0 && played === total, played, total };
    });
    if (tables.some((t) => t.rows.length)) out.push({ eventId: ev.id, event: `${ev.sport.name} · ${ev.name}`, format: ev.format, pointsWin: ev.pointsWin, pointsDraw: ev.pointsDraw, tieBreakers: ev.tieBreakers ?? "POINTS,DIFF,SCORED,HEAD_TO_HEAD,WINS", tables });
  }
  return out;
}

/** Results page data: event podiums (only when the event's results are final), a medal table, champions. */
export async function publicPodiums(tournamentId: string) {
  const events = await prisma.event.findMany({ where: { tournamentId, active: true, resultsFinal: true }, include: { sport: true, placings: { orderBy: [{ division: "asc" }, { position: "asc" }], include: { team: { include: { school: true, institution: { select: { officialName: true } } } }, student: { select: { fullName: true, universityName: true, school: { select: { name: true } } } } } } } });
  const tally = new Map<string, { gold: number; silver: number; bronze: number }>();
  const podiums = events.map((e) => ({
    eventId: e.id, event: `${e.sport.name} · ${e.name}`,
    places: e.placings.filter((p) => p.position <= 3).map((p) => {
      const name = p.team?.name ?? p.student?.fullName ?? "—";
      const inst = p.team?.institution?.officialName ?? p.team?.school?.name ?? p.student?.school?.name ?? p.student?.universityName ?? "";
      const row = tally.get(inst) ?? { gold: 0, silver: 0, bronze: 0 };
      if (p.position === 1) row.gold++; else if (p.position === 2) row.silver++; else row.bronze++;
      if (inst) tally.set(inst, row);
      return { position: p.position, division: p.division, name, institution: inst, mark: p.mark };
    }),
  }));
  const medals = [...tally.entries()].map(([institution, r]) => ({ institution, ...r, total: r.gold + r.silver + r.bronze })).sort((a, b) => b.gold - a.gold || b.silver - a.silver || b.bronze - a.bronze || a.institution.localeCompare(b.institution));
  return { podiums, medals };
}

// ---------------------------------------------------------------- teams and participants
/** Approved teams (never withdrawn / rejected / draft ones). Members only when the tournament shows rosters. */
export async function publicTeams(tournamentId: string, cfg: PortalConfig) {
  if (!cfg.showTeams) return [];
  const teams = await prisma.team.findMany({ where: { tournamentId, status: "APPROVED", event: { active: true } }, include: { event: { include: { sport: true } }, institution: { select: { id: true, officialName: true } }, school: true, members: { include: { student: { select: { fullName: true } } } } }, orderBy: [{ name: "asc" }] });
  // Members are loaded for the captain lookup only when rosters are public; otherwise nothing about them leaves here.
  return teams.map((t) => ({
    id: t.id, name: t.name, shortName: t.shortName, event: `${t.event.sport.name} · ${t.event.name}`, eventId: t.eventId, institutionId: t.institution?.id ?? null, institution: t.institution?.officialName ?? t.school?.name ?? t.collegeName ?? "", logo: t.logoKey ? `/api/team-logo/${t.id}` : null, group: t.group,
    captain: cfg.showCaptains && t.captainId ? t.members.find((m) => m.studentId === t.captainId)?.student.fullName ?? null : null,
    members: cfg.showRosters ? t.members.map((m) => ({ name: m.student.fullName ?? "—", shirt: m.shirt, position: m.position })) : null,
  }));
}
/** Individual entrants per event (names and institutions only), when the tournament shows participants. */
export async function publicParticipants(tournamentId: string, cfg: PortalConfig) {
  if (!cfg.showParticipants) return [];
  const regs = await prisma.registration.findMany({ where: { event: { tournamentId, active: true, sport: { isTeam: false } }, status: "APPROVED" }, include: { event: { include: { sport: true } }, weightCategory: { select: { name: true } }, student: { select: { fullName: true, universityName: true, school: { select: { name: true } }, institution: { select: { officialName: true } } } } } });
  const by = new Map<string, { event: string; entrants: Array<{ name: string; institution: string; category: string | null }> }>();
  for (const r of regs) {
    const k = r.eventId;
    if (!by.has(k)) by.set(k, { event: `${r.event.sport.name} · ${r.event.name}`, entrants: [] });
    by.get(k)!.entrants.push({ name: r.student.fullName ?? "—", institution: r.student.institution?.officialName ?? r.student.school?.name ?? r.student.universityName ?? "", category: r.weightCategory?.name ?? null });
  }
  return [...by.values()].map((g) => ({ ...g, entrants: g.entrants.sort((a, b) => a.name.localeCompare(b.name)) })).sort((a, b) => a.event.localeCompare(b.event));
}

// ---------------------------------------------------------------- announcements
/** Published announcements of a tournament (scheduled ones once their time has come), newest / most urgent first. */
export function publishedAnnouncementsWhere(tournamentId: string, eventIds: string[], now = new Date()): Prisma.AnnouncementWhereInput {
  return {
    AND: [
      { OR: [{ tournamentId }, { tournamentId: null, audience: "EVERYONE", eventId: { in: eventIds } }] },
      { OR: [{ status: "PUBLISHED" }, { status: "SCHEDULED", publishAt: { lte: now } }] },
      { audience: "EVERYONE" },
    ],
  };
}
export async function publicAnnouncements(tournamentId: string, take = 50) {
  const eventIds = (await prisma.event.findMany({ where: { tournamentId }, select: { id: true } })).map((e) => e.id);
  const rows = await prisma.announcement.findMany({ where: publishedAnnouncementsWhere(tournamentId, eventIds), orderBy: [{ publishAt: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }], take });
  const rank = { URGENT: 0, IMPORTANT: 1, NORMAL: 2 } as Record<string, number>;
  return rows.map((a) => ({ id: a.id, title: a.title, body: a.body, category: a.category, priority: a.priority, at: a.publishAt && a.publishAt > a.createdAt ? a.publishAt : (a.publishedAt ?? a.createdAt), updatedAt: a.updatedAt, author: a.createdByName, attachment: a.attachmentKey ? { name: a.attachmentName ?? "Attachment", url: `/api/public/announcements/${a.id}/attachment` } : null }))
    .sort((x, y) => (rank[x.priority] ?? 2) - (rank[y.priority] ?? 2) || +y.at - +x.at);
}

// ---------------------------------------------------------------- venues
/** Public venue details for a tournament: name, address and courts used. Never operational / access notes. */
export async function publicVenues(tournamentId: string) {
  const links = await prisma.tournamentVenue.findMany({ where: { tournamentId, active: true }, orderBy: [{ isPrimary: "desc" }] });
  const usedCourts = await prisma.match.findMany({ where: { event: { tournamentId }, publishedAt: { not: null }, courtId: { not: null } }, select: { court: { select: { id: true, name: true, venueId: true } } }, distinct: ["courtId"] });
  const venueIds = [...new Set([...links.map((l) => l.venueId), ...usedCourts.map((c) => c.court!.venueId)])];
  const venues = await prisma.venue.findMany({ where: { id: { in: venueIds }, active: true }, select: { id: true, name: true, address: true, type: true, capacity: true } });
  return venues.map((v) => ({
    id: v.id, name: v.name, address: v.address, type: v.type, primary: !!links.find((l) => l.venueId === v.id)?.isPrimary,
    mapUrl: v.address ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${v.name}, ${v.address}`)}` : null,
    courts: usedCourts.filter((c) => c.court!.venueId === v.id).map((c) => c.court!.name).sort(),
  })).sort((a, b) => Number(b.primary) - Number(a.primary) || a.name.localeCompare(b.name));
}

// ---------------------------------------------------------------- one match
const PUBLIC_EVENT_KINDS = ["SCORE", "POINT", "GAME_RESULT", "PERIOD_END", "SHOOTOUT", "INNINGS_END", "BALL", "FINISH", "MATCH_START", "MATCH_END"];
/**
 * A published match of a visible tournament, public fields only. The scoring timeline (if the tournament shows it)
 * never includes incidents, cards, substitutions, notes, corrections' reasons or device data; player names only when
 * rosters are public.
 */
export async function publicMatchDetail(matchId: string, viewer: Viewer) {
  if (!/^[a-z0-9]{10,40}$/i.test(matchId)) return null;
  const m = await prisma.match.findUnique({ where: { id: matchId }, include: { event: { include: { sport: true, tournament: true } }, court: { include: { venue: true } }, officials: { where: { status: { in: ["ASSIGNED", "CONFIRMED"] } }, include: { staff: { select: { name: true } } } }, scheduleChanges: { where: { kind: { not: "SCHEDULED" } }, orderBy: { createdAt: "desc" }, take: 5 }, ...sides } });
  const t = m?.event.tournament;
  if (!m || !t || !m.publishedAt || m.bye || !isPubliclyVisible(t, viewer)) return null;
  const [ops, cfg] = await Promise.all([configForTournament(t.id), portalConfig(t.id)]);
  const sv = scoreVisibility(m, { publicLiveScores: ops.publicLiveScores, resultsVisibility: cfg.resultsVisibility });
  const h = sideOf(m, "HOME"), a = sideOf(m, "AWAY");
  const { stateOf, toEngineEvent } = await import("./live-scoring");
  const { clockOf } = await import("./sport-rules");
  const { state, match } = await stateOf(m.id);
  const rows = await prisma.scoreEvent.findMany({ where: { matchId: m.id }, orderBy: [{ at: "asc" }, { seq: "asc" }, { createdAt: "asc" }] });
  const reversed = new Set(rows.filter((r) => r.reversesId).map((r) => r.reversesId));
  const names = new Map<string, string>();
  if (cfg.showRosters) for (const tm of [m.homeTeamId, m.awayTeamId].filter((x): x is string => !!x)) for (const mem of await prisma.teamMember.findMany({ where: { teamId: tm }, include: { student: { select: { fullName: true } } } })) names.set(mem.studentId, mem.student.fullName ?? "—");
  const live = ["IN_PROGRESS", "PERIOD_BREAK", "PAUSED"].includes(m.opStatus);
  const hasEvents = rows.some((r) => !r.reversesId && !["NOTE", "MATCH_START", "CLOCK_START", "CLOCK_STOP"].includes(r.kind));
  const timeline = sv.show && cfg.showMatchEvents ? rows.filter((r) => !r.reversesId && !reversed.has(r.clientId) && PUBLIC_EVENT_KINDS.includes(r.kind)).map((r) => {
    const e = toEngineEvent(r);
    if (r.kind === "BALL" && !(e.wicket || (e.value ?? 0) >= 4)) return null; // cricket: wickets and boundaries only
    return { kind: r.kind, side: r.side === "NONE" ? null : r.side, value: e.value ?? null, wicket: !!e.wicket, how: r.kind === "BALL" && e.wicket ? e.detail : null, period: r.period, clockMs: r.clockMs, at: r.at, player: r.studentId ? names.get(r.studentId) ?? null : null };
  }).filter((x): x is NonNullable<typeof x> => !!x) : [];
  const clock = sv.show && live && ["PERIODS", "BOUT"].includes(state.model) ? { ...clockOf(rows.map((r) => ({ ...toEngineEvent(r), at: r.at.toISOString() }))), asOf: new Date().toISOString() } : null;
  const cricket = sv.show && hasEvents && state.cricket ? state.cricket.innings.map((i) => ({ batting: i.batting, runs: i.runs, wickets: i.wickets, overs: `${Math.floor(i.legalBalls / 6)}.${i.legalBalls % 6}`, extras: i.extras, batters: cfg.showRosters ? i.order.map((id) => ({ name: names.get(id) ?? "—", ...i.batters[id] })) : [], bowlers: cfg.showRosters ? Object.entries(i.bowlers).map(([id, w]) => ({ name: names.get(id) ?? "—", ...w })) : [] })) : null;
  void match;
  return {
    t: { slug: t.slug, name: t.name, id: t.id, indexable: ["PUBLIC", "INVITATION_ONLY"].includes(t.visibility) && !cfg.noIndex },
    m: {
      id: m.id, number: m.matchNumber, event: `${m.event.sport.name} · ${m.event.name}`, eventId: m.eventId, sport: m.event.sport.name, round: m.roundLabel, group: m.group, stage: m.stage,
      home: h?.name ?? "To be decided", away: a?.name ?? "To be decided", homeInst: h?.institution ?? "", awayInst: a?.institution ?? "", homeTeamId: m.homeTeamId, awayTeamId: m.awayTeamId,
      scheduledAt: m.scheduledAt, startedAt: live || m.endedAt ? m.startedAt : null, endedAt: m.endedAt, venue: m.court ? `${m.court.venue.name} · ${m.court.name}` : m.venue, venueAddress: m.court?.venue.address ?? null,
      opStatus: m.opStatus, status: publicMatchStatus(m.opStatus), live, statusReason: ["POSTPONED", "CANCELLED", "SUSPENDED", "PAUSED"].includes(m.opStatus) ? m.statusReason ?? m.opStatusReason : null,
      score: sv.show ? { home: m.homeScore, away: m.awayScore, tiebreak: m.homeTiebreak != null ? `${m.homeTiebreak}–${m.awayTiebreak}` : null, provisional: sv.provisional } : null,
      underReview: ["DISPUTED", "UNDER_REVIEW"].includes(m.resultStatus), winner: sv.show && !sv.provisional ? m.winner : null,
      // Results entered from a paper scoresheet have no score events: no event-based summary then (it would read 0–0).
      model: state.model, summary: sv.show && hasEvents ? state.summary : null, parts: sv.show && hasEvents ? state.parts.filter((p, i) => p.home + p.away > 0 || i === state.current) : [], current: state.current, phase: state.phase,
      clock, cricket, timeline, officials: cfg.showOfficials ? m.officials.map((o) => ({ name: o.staff.name, duty: o.duty })) : [],
      changes: m.scheduleChanges.filter((c) => c.createdAt > m.publishedAt!).map((c) => ({ kind: c.kind, at: c.createdAt, reason: c.reason })),
    },
    updatedAt: new Date().toISOString(),
  };
}
export type PublicMatchDetail = NonNullable<Awaited<ReturnType<typeof publicMatchDetail>>>;

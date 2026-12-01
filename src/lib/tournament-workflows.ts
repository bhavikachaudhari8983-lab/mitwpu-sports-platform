// Tournament lifecycle workflows (Part 3): creation wizard, readiness, date / venue changes, postponement, pause and
// resume, cancellation, completion checklist, archive / reopen, approval, visibility, deadlines, notifications and the
// gates other modules call. Stage moves always go through transitionTournament() (rules + permission + history);
// everything else is recorded in TournamentActivity. Nothing here deletes records or changes fixtures / scores.
// (Relative imports only.)
import { prisma } from "./prisma";
import { ApiError } from "./api";
import { audit, type Actor } from "./audit";
import { can, isGlobalAdmin, type Permission } from "./permissions";
import { TOURNAMENT_SCOPES, slugify } from "./tournaments";
import { CONFIG_FIELDS, updateTournamentConfig, type ConfigInput } from "./tournament-config";
import { fromLegacyStatus, phaseOf, transitionTournament, type Phase } from "./tournament-lifecycle";
import { normaliseName } from "./utils";

type StaffActor = Extract<Actor, { type: "STAFF" }>;

// ---------------------------------------------------------------- lists (one place each; extend here)
export const TOURNAMENT_CATEGORIES = ["CHAMPIONSHIP", "LEAGUE", "CUP", "INVITATIONAL", "FESTIVAL", "TRIALS", "FRIENDLY", "OTHER"] as const;
export const CATEGORY_LABEL: Record<(typeof TOURNAMENT_CATEGORIES)[number], string> = { CHAMPIONSHIP: "Championship", LEAGUE: "League", CUP: "Cup", INVITATIONAL: "Invitational", FESTIVAL: "Sports festival / multi-sport meet", TRIALS: "Selection trials", FRIENDLY: "Friendly / exhibition", OTHER: "Other" };
export const COMPETITION_TYPES = ["INDIVIDUAL", "TEAM", "MIXED"] as const;
export const COMPETITION_TYPE_LABEL: Record<(typeof COMPETITION_TYPES)[number], string> = { INDIVIDUAL: "Individual events", TEAM: "Team events", MIXED: "Individual and team events" };
export const VISIBILITIES = ["PRIVATE", "INTERNAL", "PUBLIC", "INVITATION_ONLY"] as const;
export type Visibility = (typeof VISIBILITIES)[number];
export const VISIBILITY_INFO: Record<Visibility, { label: string; description: string }> = {
  PRIVATE: { label: "Private", description: "Only the platform administrators and this tournament's staff can see it. No public page; no registrations." },
  INTERNAL: { label: "Internal (MIT-WPU)", description: "The public page is shown only to signed-in MIT-WPU staff and students." },
  PUBLIC: { label: "Public", description: "Anyone can see the public page: name, dates, venue, schedule and results. Private documents and participant details never become public." },
  INVITATION_ONLY: { label: "Invitation-only", description: "The public page is visible, but only invited institutions can take part (no uninvited delegations)." },
};
export const PAUSE_REASONS = ["WEATHER", "SAFETY", "VENUE", "MEDICAL", "TECHNICAL", "ORGANISATIONAL", "OTHER"] as const;
export const PAUSE_REASON_LABEL: Record<(typeof PAUSE_REASONS)[number], string> = { WEATHER: "Weather", SAFETY: "Safety concern", VENUE: "Venue issue", MEDICAL: "Medical emergency", TECHNICAL: "Technical issue", ORGANISATIONAL: "Organisational decision", OTHER: "Other" };

const CLOSED_PHASES: Phase[] = ["COMPLETED", "CANCELLED", "ARCHIVED"];

// ---------------------------------------------------------------- helpers
export async function logActivity(tournamentId: string, a: { category: string; action: string; field?: string; oldValue?: unknown; newValue?: unknown; reason?: string | null; notes?: string | null; details?: Record<string, unknown> }, actor: Actor) {
  const str = (v: unknown) => (v === undefined ? null : v === null ? null : v instanceof Date ? v.toISOString() : typeof v === "string" ? v : JSON.stringify(v));
  await prisma.tournamentActivity.create({
    data: {
      tournamentId, category: a.category, action: a.action, field: a.field ?? null, oldValue: str(a.oldValue), newValue: str(a.newValue), reason: a.reason ?? null, notes: a.notes ?? null,
      details: a.details ? JSON.stringify(a.details) : null, actorId: actor.type === "SYSTEM" ? null : actor.id, actorName: actor.type === "SYSTEM" ? "System" : actor.name,
    },
  });
}

async function need(actor: StaffActor, perm: Permission, tournamentId: string | null, ip: string | null) {
  if (await can(actor, perm, tournamentId ? { tournamentId } : {})) return;
  await audit({ actor, action: "ACCESS_DENIED", outcome: "DENIED", entityType: "Tournament", entityId: tournamentId ?? undefined, summary: `Access denied: ${perm}`, details: { permission: perm }, ip }).catch(() => {});
  throw new ApiError(403, "You do not have permission to do this.");
}

async function load(id: string) {
  const t = await prisma.tournament.findUnique({ where: { id } });
  if (!t) throw new ApiError(404, "Tournament not found.");
  const stage = fromLegacyStatus(t.status, t.registrationClosesAt);
  return { t, stage, phase: phaseOf(stage) };
}

const reasonOf = (r: string | null | undefined, min = 5) => {
  const v = r?.trim() ?? "";
  if (v.length < min) throw new ApiError(400, `Give a reason (at least ${min} characters). It is kept in the tournament's history.`, { reason: "Required" });
  return v;
};

// ---------------------------------------------------------------- time zones
export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-IN", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}
function zoneOffsetMs(utc: Date, tz: string): number {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(utc).map((p) => [p.type, p.value]));
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  return asUtc - utc.getTime();
}
/** "2027-08-01T09:00" in the tournament's time zone → instant. */
export function parseLocalInZone(v: string | null | undefined, tz: string, field = "date"): Date | null {
  if (!v) return null;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v)) throw new ApiError(400, "Enter a valid date and time.", { [field]: "Invalid date and time" });
  const guess = new Date(`${v}:00Z`);
  if (Number.isNaN(guess.getTime())) throw new ApiError(400, "Enter a valid date and time.", { [field]: "Invalid date and time" });
  const first = new Date(guess.getTime() - zoneOffsetMs(guess, tz));
  return new Date(guess.getTime() - zoneOffsetMs(first, tz)); // second pass handles DST edges
}
/** Instant → "2027-08-01T09:00" in the zone (for inputs). */
export function toLocalInZone(d: Date | null | undefined, tz: string): string {
  if (!d) return "";
  return new Date(d.getTime() + zoneOffsetMs(d, tz)).toISOString().slice(0, 16);
}
/** End of a "YYYY-MM-DD" day in the zone. */
function endOfDay(day: string, tz: string) {
  return parseLocalInZone(`${day}T23:59`, tz)!;
}
const DAY = /^\d{4}-\d{2}-\d{2}$/;

// ---------------------------------------------------------------- readiness
/** What must be in place before submitting for approval or publishing. Empty list = ready. */
export async function publishProblems(tournamentId: string): Promise<string[]> {
  const t = await prisma.tournament.findUnique({ where: { id: tournamentId }, include: { _count: { select: { events: true, sports: true } } } });
  if (!t) return ["Tournament not found"];
  const out: string[] = [];
  if (!t.name?.trim()) out.push("name");
  if (!t._count.sports && !t._count.events) out.push("choose at least one sport");
  if (!t._count.events) out.push("add at least one event");
  if (!t.startDate || !t.endDate) out.push("set the start and end dates");
  if (t.hasRegistration && (!t.registrationOpensAt || !t.registrationClosesAt)) out.push("set the registration opening and deadline (or switch registration off)");
  if (!t.category) out.push("choose the tournament category");
  const organiser = await prisma.roleAssignment.count({ where: { tournamentId, status: "ACTIVE", role: { in: ["TOURNAMENT_ADMIN", "ORGANIZER"] }, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] } });
  if (!organiser) out.push("assign a tournament administrator or organiser");
  return out;
}

// ---------------------------------------------------------------- creation wizard
export type WizardData = Record<string, unknown>;
const str = (v: unknown, max = 200) => (typeof v === "string" ? v.trim().slice(0, max) || null : v == null ? null : String(v).slice(0, max));

async function uniqueCode(base: string, exceptId?: string) {
  const b = base.toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 24) || "T";
  for (let i = 0; i < 100; i++) {
    const code = i ? `${b}-${i + 1}` : b;
    const hit = await prisma.tournament.findUnique({ where: { code }, select: { id: true } });
    if (!hit || hit.id === exceptId) return code;
  }
  throw new ApiError(409, "Choose a different code.");
}
export function suggestCode(name: string, season: string) {
  const initials = name.split(/\s+/).filter((w) => /^[A-Za-z]/.test(w)).map((w) => w[0]).join("").toUpperCase().slice(0, 5) || "T";
  return `MWS-${(season.match(/\d{4}/)?.[0] ?? new Date().getFullYear())}-${initials}`;
}

/** Possible duplicates: same normalised name in the same season. */
export async function similarTournaments(name: string, season: string, exceptId?: string) {
  const n = normaliseName(name);
  const rows = await prisma.tournament.findMany({ where: { season, ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { id: true, name: true, status: true } });
  return rows.filter((r) => normaliseName(r.name) === n);
}

export class TournamentDuplicateWarning extends ApiError {
  constructor(public candidates: Array<{ id: string; name: string }>) {
    super(409, "A tournament with this name already exists in this season. Check it, then confirm this is a different tournament.", { name: "Possible duplicate" });
  }
}

/**
 * Saves one wizard step. Step 1 creates the draft (platform permission `tournaments.create`); later steps update it.
 * Dates and venues of a tournament that is already published change only through their workflows (with reasons).
 * Returns the tournament id.
 */
export async function saveWizardStep(tournamentId: string | null, step: number, data: WizardData, opts: { acknowledgeDuplicates?: boolean }, actor: StaffActor, ip: string | null): Promise<string> {
  if (!tournamentId) {
    if (step !== 1) throw new ApiError(400, "Start with the basic information.");
    await need(actor, "tournaments.create", null, ip);
  }
  const cur = tournamentId ? await load(tournamentId) : null;
  if (cur) {
    if (CLOSED_PHASES.includes(cur.phase)) throw new ApiError(409, `The tournament is ${cur.phase.toLowerCase()}. Changes need a controlled correction by a platform administrator.`);
    await need(actor, "tournaments.update", cur.t.id, ip);
  }
  const isDraft = !cur || cur.phase === "DRAFT" || cur.phase === "UNDER_REVIEW";
  const before = cur?.t as Record<string, unknown> | undefined;
  const patch: Record<string, unknown> = {};

  if (step === 1) {
    const name = str(data.name, 120);
    const season = str(data.season, 9);
    if (!name || name.length < 3) throw new ApiError(400, "Enter the tournament name.", { name: "Required" });
    if (!season || !/^\d{4}-\d{2}$/.test(season)) throw new ApiError(400, "Season: use the form 2027-28.", { season: "Use 2027-28" });
    const dups = await similarTournaments(name, season, cur?.t.id);
    if (dups.length && !opts.acknowledgeDuplicates) throw new TournamentDuplicateWarning(dups);
    const category = str(data.category, 30);
    if (category && !(TOURNAMENT_CATEGORIES as readonly string[]).includes(category)) throw new ApiError(400, "Choose a category.", { category: "Unknown" });
    Object.assign(patch, { name, season, shortName: str(data.shortName, 40), description: str(data.description, 4000), edition: str(data.edition, 40), category });
    if (data.code !== undefined) {
      const code = str(data.code, 24);
      if (code && !/^[A-Za-z0-9-]{3,24}$/.test(code)) throw new ApiError(400, "Code: 3–24 letters, numbers or dashes.", { code: "Invalid" });
      patch.code = code ? await uniqueCode(code, cur?.t.id) : undefined;
    }
    if (Array.isArray(data.sportIds)) {
      const ids = [...new Set((data.sportIds as unknown[]).map(String))].slice(0, 40);
      const found = await prisma.sport.count({ where: { id: { in: ids } } });
      if (found !== ids.length) throw new ApiError(400, "Unknown sport.", { sportIds: "Unknown sport" });
      patch.__sports = ids;
    }
  } else if (step === 2) {
    const scope = str(data.scope, 30);
    if (!scope || !(TOURNAMENT_SCOPES as readonly string[]).includes(scope)) throw new ApiError(400, "Choose who can take part.", { scope: "Required" });
    const ct = str(data.competitionType, 20);
    if (ct && !(COMPETITION_TYPES as readonly string[]).includes(ct)) throw new ApiError(400, "Choose the competition type.", { competitionType: "Unknown" });
    const hostId = str(data.hostInstitutionId, 64);
    let hostName: string | null = null;
    if (hostId) {
      const h = await prisma.institution.findUnique({ where: { id: hostId }, select: { officialName: true, status: true } });
      if (!h || ["MERGED", "ARCHIVED", "REJECTED"].includes(h.status)) throw new ApiError(400, "Choose the host from the institution registry.", { hostInstitutionId: "Not available" });
      hostName = h.officialName;
    }
    Object.assign(patch, { scope, competitionType: ct, hostInstitutionId: hostId, hostInstitution: hostName ?? (hostId ? null : before?.hostInstitution ?? null), governingBody: str(data.governingBody, 120), formatSummary: str(data.formatSummary, 300) });
  } else if (step === 3) {
    if (!isDraft) throw new ApiError(409, "This tournament is already published: change dates with “Change dates” (a reason is recorded).");
    const tz = str(data.timezone, 60) ?? "Asia/Kolkata";
    if (!isValidTimeZone(tz)) throw new ApiError(400, "Unknown time zone.", { timezone: "Use e.g. Asia/Kolkata" });
    const d = validateDates({ startDate: str(data.startDate, 10), endDate: str(data.endDate, 10), registrationOpensAt: parseLocalInZone(str(data.registrationOpensAt, 16), tz, "registrationOpensAt"), registrationClosesAt: parseLocalInZone(str(data.registrationClosesAt, 16), tz, "registrationClosesAt"), timezone: tz, hasRegistration: data.hasRegistration !== false });
    Object.assign(patch, d, { timezone: tz, hasRegistration: data.hasRegistration !== false });
  } else if (step === 4) {
    if (!isDraft) throw new ApiError(409, "This tournament is already published: change venues with “Change venue” (a reason is recorded).");
    const primary = str(data.primaryVenueId, 64);
    const extra = Array.isArray(data.additionalVenueIds) ? [...new Set((data.additionalVenueIds as unknown[]).map(String))].filter((v) => v !== primary).slice(0, 20) : [];
    const ids = [primary, ...extra].filter((x): x is string => !!x);
    if (ids.length && (await prisma.venue.count({ where: { id: { in: ids }, active: true } })) !== ids.length) throw new ApiError(400, "Choose venues from the list.", { primaryVenueId: "Unknown venue" });
    patch.venueText = str(data.venueText, 1000);
    patch.__venues = { primary, extra, details: str(data.venueDetails, 1000) };
  } else if (step === 5) {
    // Staff are assigned with the role-assignment actions (separate calls); this step only records progress.
  } else if (step === 6) {
    const vis = str(data.visibility, 20);
    if (vis && !(VISIBILITIES as readonly string[]).includes(vis)) throw new ApiError(400, "Choose the visibility.", { visibility: "Unknown" });
    if (vis && cur && vis !== cur.t.visibility && !isDraft) await need(actor, "tournaments.manage_visibility", cur.t.id, ip);
    if (vis) patch.visibility = vis;
    if (data.requiresApproval !== undefined && Boolean(data.requiresApproval) !== Boolean(cur?.t.requiresApproval)) {
      if (!isGlobalAdmin(actor)) throw new ApiError(403, "Only platform administrators decide whether a tournament needs approval.");
      if (cur?.stage === "UNDER_REVIEW" && !data.requiresApproval) throw new ApiError(409, "The tournament is under review. Decide the review first.");
      patch.requiresApproval = Boolean(data.requiresApproval);
    }
    for (const [k, max] of [["participantLimit", 100000], ["teamLimit", 10000]] as const) {
      if (data[k] === undefined) continue;
      const n = data[k] === null || data[k] === "" ? null : Number(data[k]);
      if (n !== null && (!Number.isInteger(n) || n < 1 || n > max)) throw new ApiError(400, `${k === "participantLimit" ? "Participant" : "Team"} limit: a whole number from 1.`, { [k]: "Invalid" });
      patch[k] = n;
    }
  } else if (step !== 7) {
    throw new ApiError(400, "Unknown step.");
  }

  const sports = patch.__sports as string[] | undefined;
  const venues = patch.__venues as { primary: string | null; extra: string[]; details: string | null } | undefined;
  delete patch.__sports;
  delete patch.__venues;
  for (const k of Object.keys(patch)) if (patch[k] === undefined) delete patch[k];

  let id = cur?.t.id ?? null;
  if (!id) {
    const created = await prisma.tournament.create({
      data: { ...(patch as { name: string; season: string }), slug: await uniqueSlugFor(patch.name as string), code: (patch.code as string | undefined) ?? (await uniqueCode(suggestCode(patch.name as string, patch.season as string))), status: "DRAFT", visibility: "PRIVATE", createdById: actor.id, wizardStep: 1 },
    });
    id = created.id;
    await prisma.tournamentStatusChange.create({ data: { tournamentId: id, fromStatus: "NONE", toStatus: "DRAFT", reason: "Tournament created", actorId: actor.id, actorName: actor.name, actorRole: actor.role } });
    await logActivity(id, { category: "CREATED", action: "Created", newValue: { name: created.name, season: created.season } }, actor);
    await audit({ actor, action: "TOURNAMENT_CHANGED", entityType: "Tournament", entityId: id, summary: `Tournament created (draft): ${created.name} (${created.season})`, ip });
  } else {
    const changed: Record<string, [unknown, unknown]> = {};
    for (const [k, v] of Object.entries(patch)) {
      const old = before?.[k];
      const same = old instanceof Date && v instanceof Date ? old.getTime() === v.getTime() : old === v;
      if (!same) changed[k] = [old ?? null, v];
    }
    if (patch.name && patch.name !== before?.name) patch.slug = await uniqueSlugFor(patch.name as string, id);
    // Part 10: keep the old public address so shared links redirect to the new one.
    if (patch.slug && typeof before?.slug === "string" && patch.slug !== before.slug) { const oldSlug = before.slug; await prisma.tournamentSlug.upsert({ where: { slug: oldSlug }, create: { slug: oldSlug, tournamentId: id }, update: { tournamentId: id } }); }
    await prisma.tournament.update({ where: { id }, data: { ...patch, wizardStep: Math.max(cur!.t.wizardStep, step) } });
    for (const [k, [o, n]] of Object.entries(changed)) await logActivity(id, { category: k === "visibility" ? "VISIBILITY" : isDraft && step === 3 ? "DATE" : "EDITED", action: isDraft ? "Draft updated" : "Edited", field: k, oldValue: o, newValue: n }, actor);
    if (Object.keys(changed).length) await audit({ actor, action: "TOURNAMENT_CHANGED", entityType: "Tournament", entityId: id, summary: `Tournament updated (${Object.keys(changed).join(", ")})`, ip });
  }
  if (sports) {
    await prisma.$transaction([prisma.tournamentSport.deleteMany({ where: { tournamentId: id, sportId: { notIn: sports } } }), ...sports.map((sportId) => prisma.tournamentSport.upsert({ where: { tournamentId_sportId: { tournamentId: id!, sportId } }, create: { tournamentId: id!, sportId }, update: {} }))]);
  }
  if (venues) {
    const keep = [venues.primary, ...venues.extra].filter((x): x is string => !!x);
    await prisma.tournamentVenue.deleteMany({ where: { tournamentId: id, venueId: { notIn: keep } } }); // draft only: no history yet to keep
    for (const v of keep) await prisma.tournamentVenue.upsert({ where: { tournamentId_venueId: { tournamentId: id, venueId: v } }, create: { tournamentId: id, venueId: v, isPrimary: v === venues.primary, details: v === venues.primary ? venues.details : null }, update: { isPrimary: v === venues.primary, active: true, removedAt: null, ...(v === venues.primary ? { details: venues.details } : {}) } });
  }
  return id;
}

async function uniqueSlugFor(name: string, exceptId?: string) {
  const base = slugify(name);
  for (let i = 0; i < 50; i++) {
    const slug = i === 0 ? base : `${base}-${i + 1}`;
    const hit = await prisma.tournament.findUnique({ where: { slug }, select: { id: true } });
    const old = await prisma.tournamentSlug.findUnique({ where: { slug }, select: { tournamentId: true } });
    if ((!hit || hit.id === exceptId) && (!old || old.tournamentId === exceptId)) return slug;
  }
  throw new ApiError(409, "Choose a different name.");
}

/** Configuration fields (rules, documents, contacts…) through the existing config service, plus code. */
export async function saveConfig(tournamentId: string, input: ConfigInput, actor: StaffActor, ip: string | null) {
  const { phase } = await load(tournamentId);
  if (CLOSED_PHASES.includes(phase)) throw new ApiError(409, "The tournament is closed. Changes need a controlled correction.");
  await need(actor, "tournaments.update", tournamentId, ip);
  const clean = Object.fromEntries(Object.entries(input).filter(([k]) => (CONFIG_FIELDS as readonly string[]).includes(k))) as ConfigInput;
  await updateTournamentConfig(tournamentId, clean, actor, ip);
}

// ---------------------------------------------------------------- dates
type DateSet = { startDate: string | null; endDate: string | null; registrationOpensAt: Date | null; registrationClosesAt: Date | null; timezone: string; hasRegistration: boolean };
function validateDates(d: DateSet) {
  if (d.startDate && !DAY.test(d.startDate)) throw new ApiError(400, "Start date: use a date.", { startDate: "Invalid" });
  if (d.endDate && !DAY.test(d.endDate)) throw new ApiError(400, "End date: use a date.", { endDate: "Invalid" });
  if (d.startDate && d.endDate && d.endDate < d.startDate) throw new ApiError(400, "The tournament must end on or after its first day.", { endDate: "Before the start date" });
  if (d.registrationOpensAt && d.registrationClosesAt && d.registrationClosesAt <= d.registrationOpensAt) throw new ApiError(400, "Registration must close after it opens.", { registrationClosesAt: "Before the opening" });
  if (d.hasRegistration && d.registrationClosesAt && d.endDate && d.registrationClosesAt > endOfDay(d.endDate, d.timezone)) throw new ApiError(400, "The registration deadline can't be after the tournament ends.", { registrationClosesAt: "After the tournament" });
  return { startDate: d.startDate, endDate: d.endDate, registrationOpensAt: d.hasRegistration ? d.registrationOpensAt : null, registrationClosesAt: d.hasRegistration ? d.registrationClosesAt : null };
}

export type DateChangeInput = { startDate?: string | null; endDate?: string | null; registrationOpensAt?: string | null; registrationClosesAt?: string | null; eventDates?: Record<string, string | null> };
export type DateConflicts = { matchesOutside: number; eventsOutside: string[]; overlapping: Array<{ id: string; name: string; venue: string }> };

/** What a date change would collide with (nothing is changed). */
export async function dateConflicts(tournamentId: string, start: string | null, end: string | null, tz: string): Promise<DateConflicts> {
  const out: DateConflicts = { matchesOutside: 0, eventsOutside: [], overlapping: [] };
  if (!start || !end) return out;
  const from = parseLocalInZone(`${start}T00:00`, tz)!, to = endOfDay(end, tz);
  out.matchesOutside = await prisma.match.count({ where: { event: { tournamentId }, status: { in: ["SCHEDULED", "POSTPONED"] }, scheduledAt: { not: null }, OR: [{ scheduledAt: { lt: from } }, { scheduledAt: { gt: to } }] } });
  out.eventsOutside = (await prisma.event.findMany({ where: { tournamentId, eventDate: { not: null }, OR: [{ eventDate: { lt: start } }, { eventDate: { gt: end } }] }, select: { name: true } })).map((e) => e.name);
  const venueIds = (await prisma.tournamentVenue.findMany({ where: { tournamentId, active: true }, select: { venueId: true } })).map((v) => v.venueId);
  if (venueIds.length) {
    const others = await prisma.tournamentVenue.findMany({
      where: { venueId: { in: venueIds }, active: true, tournamentId: { not: tournamentId }, tournament: { status: { notIn: ["CANCELLED", "ARCHIVED", "DRAFT"] }, startDate: { lte: end }, endDate: { gte: start } } },
      include: { tournament: { select: { id: true, name: true } } },
    });
    const venues = new Map((await prisma.venue.findMany({ where: { id: { in: venueIds } }, select: { id: true, name: true } })).map((v) => [v.id, v.name]));
    out.overlapping = others.map((o) => ({ id: o.tournament.id, name: o.tournament.name, venue: venues.get(o.venueId) ?? "" }));
  }
  return out;
}
const hasConflicts = (c: DateConflicts) => c.matchesOutside > 0 || c.eventsOutside.length > 0 || c.overlapping.length > 0;

export class DateConflictWarning extends ApiError {
  constructor(public conflicts: DateConflicts) {
    super(409, "The new dates conflict with existing records. Review them, then confirm.", { startDate: "Conflicts" });
  }
}

/**
 * Changes dates with a reason. Old values stay in the history. Fixtures are never moved automatically; conflicts must
 * be acknowledged. Extending a deadline never reopens registration by itself.
 */
export async function changeDates(tournamentId: string, input: DateChangeInput, reasonText: string, opts: { acknowledgeConflicts?: boolean; kind?: "DATE" | "POSTPONEMENT"; notify?: boolean }, actor: StaffActor, ip: string | null) {
  const { t, phase } = await load(tournamentId);
  await need(actor, opts.kind === "POSTPONEMENT" ? "tournaments.postpone" : "tournaments.change_dates", tournamentId, ip);
  if (CLOSED_PHASES.includes(phase)) throw new ApiError(409, "Dates of a completed, cancelled or archived tournament can't be changed.");
  const reason = reasonOf(reasonText);
  const tz = t.timezone;
  const next = validateDates({
    startDate: input.startDate !== undefined ? input.startDate : t.startDate,
    endDate: input.endDate !== undefined ? input.endDate : t.endDate,
    registrationOpensAt: input.registrationOpensAt !== undefined ? parseLocalInZone(input.registrationOpensAt, tz, "registrationOpensAt") : t.registrationOpensAt,
    registrationClosesAt: input.registrationClosesAt !== undefined ? parseLocalInZone(input.registrationClosesAt, tz, "registrationClosesAt") : t.registrationClosesAt,
    timezone: tz, hasRegistration: t.hasRegistration,
  });
  // Event dates must sit inside the tournament.
  const eventChanges: Array<{ id: string; name: string; old: string | null; new: string | null }> = [];
  if (input.eventDates) {
    const evs = await prisma.event.findMany({ where: { id: { in: Object.keys(input.eventDates) }, tournamentId }, select: { id: true, name: true, eventDate: true } });
    if (evs.length !== Object.keys(input.eventDates).length) throw new ApiError(400, "Unknown event.", { eventDates: "Unknown event" });
    for (const e of evs) {
      const nd = input.eventDates[e.id] || null;
      if (nd && (!DAY.test(nd) || (next.startDate && nd < next.startDate) || (next.endDate && nd > next.endDate))) throw new ApiError(400, `${e.name}: the date must be within the tournament.`, { eventDates: "Outside the tournament" });
      if (nd !== e.eventDate) eventChanges.push({ id: e.id, name: e.name, old: e.eventDate, new: nd });
    }
  }
  const fields = ["startDate", "endDate", "registrationOpensAt", "registrationClosesAt"] as const;
  const changed = fields.filter((f) => { const o = t[f], n = next[f]; return o instanceof Date || n instanceof Date ? (o as Date | null)?.getTime() !== (n as Date | null)?.getTime() : o !== n; });
  if (!changed.length && !eventChanges.length) throw new ApiError(400, "Nothing changed.");
  const conflicts = await dateConflicts(tournamentId, next.startDate, next.endDate, tz);
  if (hasConflicts(conflicts) && !opts.acknowledgeConflicts) throw new DateConflictWarning(conflicts);
  await prisma.$transaction([
    prisma.tournament.update({ where: { id: tournamentId }, data: next }),
    ...eventChanges.map((e) => prisma.event.update({ where: { id: e.id }, data: { eventDate: e.new } })),
  ]);
  for (const f of changed) await logActivity(tournamentId, { category: "DATE", action: opts.kind === "POSTPONEMENT" ? "Dates changed (postponement)" : "Date changed", field: f, oldValue: t[f], newValue: next[f], reason, details: hasConflicts(conflicts) ? { conflictsAcknowledged: conflicts } : undefined }, actor);
  for (const e of eventChanges) await logActivity(tournamentId, { category: "DATE", action: "Event date changed", field: `event:${e.name}`, oldValue: e.old, newValue: e.new, reason }, actor);
  await audit({ actor, action: "TOURNAMENT_CHANGED", entityType: "Tournament", entityId: tournamentId, reason, summary: `${t.name}: dates changed (${[...changed, ...eventChanges.map((e) => e.name)].join(", ")})`, before: Object.fromEntries(changed.map((f) => [f, t[f]])), after: Object.fromEntries(changed.map((f) => [f, next[f]])), ip });
  const extended = changed.includes("registrationClosesAt") && next.registrationClosesAt && (!t.registrationClosesAt || next.registrationClosesAt > t.registrationClosesAt);
  const stage = fromLegacyStatus(t.status, t.registrationClosesAt);
  let notification: NotifySummary | null = null;
  if (opts.notify !== false && stage !== "DRAFT" && stage !== "UNDER_REVIEW" && stage !== "APPROVED") {
    if (changed.includes("startDate") || changed.includes("endDate")) notification = await notifyTournament(tournamentId, "NEW_DATES", `${t.name}: new dates`, `The tournament now runs ${next.startDate} to ${next.endDate}. Reason: ${reason}`, actor);
    else if (extended) notification = await notifyTournament(tournamentId, "DEADLINE_EXTENDED", `${t.name}: registration deadline extended`, `Registration now closes ${next.registrationClosesAt!.toLocaleString("en-IN", { timeZone: tz })}.`, actor);
  }
  return { changed, events: eventChanges.length, conflicts, notification, registrationStaysClosed: !!extended && stage === "REGISTRATION_CLOSED" };
}

// ---------------------------------------------------------------- postponement
async function impactCounts(tournamentId: string) {
  const [scheduledMatches, playedMatches, openInvitations, liveDelegations, entries] = await Promise.all([
    prisma.match.count({ where: { event: { tournamentId }, bye: false, status: { in: ["SCHEDULED", "LIVE"] } } }),
    prisma.match.count({ where: { event: { tournamentId }, bye: false, status: { in: ["COMPLETED", "WALKOVER"] } } }),
    prisma.tournamentInvitation.count({ where: { tournamentId, status: "INVITED" } }),
    prisma.delegation.count({ where: { tournamentId, status: { notIn: ["WITHDRAWN", "CANCELLED", "REJECTED"] } } }),
    prisma.registration.count({ where: { event: { tournamentId } } }),
  ]);
  return { scheduledMatches, playedMatches, openInvitations, liveDelegations, entries };
}
export { impactCounts as tournamentImpact };

export type PostponeInput = { reason: string; newStartDate?: string | null; newEndDate?: string | null; newRegistrationClosesAt?: string | null; venueAffected?: boolean; registrationChanges?: boolean; invitationsAffected?: boolean; delegationsAffected?: boolean; notes?: string | null; acknowledgeConflicts?: boolean };

/** Postpones (with or without new dates). Original dates are kept in the postponement record and the history. */
export async function postponeTournament(tournamentId: string, input: PostponeInput, actor: StaffActor, ip: string | null) {
  const { t } = await load(tournamentId);
  const reason = reasonOf(input.reason);
  if ((input.newStartDate && !input.newEndDate) || (!input.newStartDate && input.newEndDate)) throw new ApiError(400, "Give both new dates, or neither (new date pending).", { newEndDate: "Both or neither" });
  const affected = await impactCounts(tournamentId);
  await transitionTournament(tournamentId, "POSTPONED", { reason, actor, ip });
  const p = await prisma.tournamentPostponement.create({
    data: {
      tournamentId, reason, previousStartDate: t.startDate, previousEndDate: t.endDate, previousRegOpensAt: t.registrationOpensAt, previousRegClosesAt: t.registrationClosesAt,
      state: "NEW_DATE_PENDING", venueAffected: !!input.venueAffected, registrationChanges: !!input.registrationChanges, invitationsAffected: !!input.invitationsAffected, delegationsAffected: !!input.delegationsAffected,
      fixturesAffected: affected.scheduledMatches > 0, affected: JSON.stringify(affected), notes: input.notes?.trim() || null, actorId: actor.id, actorName: actor.name,
    },
  });
  await prisma.tournament.update({ where: { id: tournamentId }, data: { postponementState: "NEW_DATE_PENDING" } });
  await logActivity(tournamentId, { category: "POSTPONEMENT", action: "Postponed", reason, notes: input.notes, details: { postponementId: p.id, affected, venueAffected: !!input.venueAffected, invitationsAffected: !!input.invitationsAffected, delegationsAffected: !!input.delegationsAffected } }, actor);
  let result: Awaited<ReturnType<typeof changeDates>> | null = null;
  if (input.newStartDate && input.newEndDate) result = await confirmPostponedDates(tournamentId, { startDate: input.newStartDate, endDate: input.newEndDate, registrationClosesAt: input.newRegistrationClosesAt ?? undefined }, reason, { acknowledgeConflicts: input.acknowledgeConflicts, quiet: true }, actor, ip);
  const notification = await notifyTournament(tournamentId, "POSTPONED", `${t.name} is postponed`, `${reason}${result ? `\nNew dates: ${input.newStartDate} to ${input.newEndDate}.` : "\nNew dates will be announced."}`, actor);
  return { postponementId: p.id, affected, newDatesSet: !!result, notification };
}

/** Sets the new dates of a postponed tournament (can be repeated if dates slip again; each change is kept). */
export async function confirmPostponedDates(tournamentId: string, dates: { startDate: string; endDate: string; registrationClosesAt?: string | null }, reasonText: string, opts: { acknowledgeConflicts?: boolean; quiet?: boolean }, actor: StaffActor, ip: string | null) {
  const { t, stage } = await load(tournamentId);
  if (stage !== "POSTPONED") throw new ApiError(409, "The tournament isn't postponed.");
  const res = await changeDates(tournamentId, { startDate: dates.startDate, endDate: dates.endDate, ...(dates.registrationClosesAt !== undefined ? { registrationClosesAt: dates.registrationClosesAt } : {}) }, reasonText, { acknowledgeConflicts: opts.acknowledgeConflicts, kind: "POSTPONEMENT", notify: false }, actor, ip);
  const latest = await prisma.tournamentPostponement.findFirst({ where: { tournamentId }, orderBy: { createdAt: "desc" } });
  if (latest) {
    const nd = await prisma.tournament.findUniqueOrThrow({ where: { id: tournamentId } });
    await prisma.tournamentPostponement.update({ where: { id: latest.id }, data: { state: "NEW_DATE_CONFIRMED", newStartDate: nd.startDate, newEndDate: nd.endDate, newRegClosesAt: nd.registrationClosesAt, confirmedAt: new Date(), confirmedById: actor.id } });
  }
  await prisma.tournament.update({ where: { id: tournamentId }, data: { postponementState: "NEW_DATE_CONFIRMED" } });
  await logActivity(tournamentId, { category: "POSTPONEMENT", action: "New dates confirmed", newValue: { startDate: dates.startDate, endDate: dates.endDate }, reason: reasonText }, actor);
  if (!opts.quiet) await notifyTournament(tournamentId, "NEW_DATES", `${t.name}: new dates announced`, `The tournament will now run ${dates.startDate} to ${dates.endDate}.`, actor);
  return res;
}

/** Resumes a postponed tournament. Needs confirmed new dates, or an explicit decision to keep the original ones. */
export async function resumeFromPostponement(tournamentId: string, opts: { keepOriginalDates?: boolean; notes?: string | null }, actor: StaffActor, ip: string | null) {
  const { t, stage } = await load(tournamentId);
  if (stage !== "POSTPONED") throw new ApiError(409, "The tournament isn't postponed.");
  if (t.postponementState !== "NEW_DATE_CONFIRMED" && !opts.keepOriginalDates) throw new ApiError(409, "Confirm the new dates first, or choose to keep the original dates.");
  if (!t.resumeStatus) throw new ApiError(409, "The stage to return to isn't known.");
  await transitionTournament(tournamentId, t.resumeStatus, { reason: opts.notes ?? (opts.keepOriginalDates ? "Resumed on the original dates" : "Resumed with the new dates"), actor, ip });
  await logActivity(tournamentId, { category: "POSTPONEMENT", action: opts.keepOriginalDates ? "Resumed on original dates" : "Resumed after postponement", notes: opts.notes }, actor);
  await notifyTournament(tournamentId, "RESUMED", `${t.name} is back on`, opts.keepOriginalDates ? `The tournament goes ahead on ${t.startDate} to ${t.endDate}.` : `The tournament goes ahead on the announced dates (${t.startDate} to ${t.endDate}).`, actor);
}

// ---------------------------------------------------------------- venues
async function venueEditable(tournamentId: string, actor: StaffActor, ip: string | null) {
  const cur = await load(tournamentId);
  await need(actor, "tournaments.change_venue", tournamentId, ip);
  if (CLOSED_PHASES.includes(cur.phase)) throw new ApiError(409, "Venues of a completed, cancelled or archived tournament can't be changed.");
  return cur;
}
/** Matches of this tournament still to be played at a venue (these would be affected). */
export async function matchesAtVenue(tournamentId: string, venueId: string) {
  return prisma.match.count({ where: { event: { tournamentId }, status: { in: ["SCHEDULED", "LIVE", "POSTPONED"] }, court: { venueId } } });
}

export async function changeVenue(tournamentId: string, input: { action: "ADD" | "REMOVE" | "SET_PRIMARY" | "DETAILS"; venueId: string; details?: string | null; reason: string }, actor: StaffActor, ip: string | null) {
  const { t } = await venueEditable(tournamentId, actor, ip);
  const reason = reasonOf(input.reason);
  const venue = await prisma.venue.findUnique({ where: { id: input.venueId } });
  if (!venue) throw new ApiError(404, "Venue not found.");
  const link = await prisma.tournamentVenue.findUnique({ where: { tournamentId_venueId: { tournamentId, venueId: venue.id } } });
  const primary = await prisma.tournamentVenue.findFirst({ where: { tournamentId, isPrimary: true, active: true }, include: { } });
  let affected = 0;
  let summary = "";
  if (input.action === "ADD") {
    if (link?.active) throw new ApiError(409, "This venue is already used by the tournament.");
    if (!venue.active) throw new ApiError(409, "This venue is inactive.");
    await prisma.tournamentVenue.upsert({ where: { tournamentId_venueId: { tournamentId, venueId: venue.id } }, create: { tournamentId, venueId: venue.id, isPrimary: !primary, details: input.details?.trim() || null }, update: { active: true, removedAt: null, removedReason: null, isPrimary: !primary, details: input.details?.trim() || null } });
    summary = `${venue.name} added${!primary ? " as the main venue" : ""}`;
  } else if (input.action === "REMOVE") {
    if (!link?.active) throw new ApiError(409, "This venue isn't used by the tournament.");
    affected = await matchesAtVenue(tournamentId, venue.id);
    if (affected) throw new ApiError(409, `${affected} match(es) still to be played are scheduled at ${venue.name}. Move them in match management first.`);
    if (link.isPrimary && (await prisma.tournamentVenue.count({ where: { tournamentId, active: true } })) > 1) throw new ApiError(409, "Make another venue the main venue first.");
    await prisma.tournamentVenue.update({ where: { id: link.id }, data: { active: false, isPrimary: false, removedAt: new Date(), removedReason: reason } });
    summary = `${venue.name} removed`;
  } else if (input.action === "SET_PRIMARY") {
    if (link?.isPrimary && link.active) throw new ApiError(409, "This is already the main venue.");
    if (primary) affected = await matchesAtVenue(tournamentId, primary.venueId);
    await prisma.$transaction([
      prisma.tournamentVenue.updateMany({ where: { tournamentId }, data: { isPrimary: false } }),
      prisma.tournamentVenue.upsert({ where: { tournamentId_venueId: { tournamentId, venueId: venue.id } }, create: { tournamentId, venueId: venue.id, isPrimary: true }, update: { isPrimary: true, active: true, removedAt: null } }),
    ]);
    summary = `Main venue changed to ${venue.name}`;
  } else {
    if (!link?.active) throw new ApiError(409, "This venue isn't used by the tournament.");
    await prisma.tournamentVenue.update({ where: { id: link.id }, data: { details: input.details?.trim() || null } });
    summary = `${venue.name}: details updated`;
  }
  const oldPrimaryName = primary ? (await prisma.venue.findUnique({ where: { id: primary.venueId }, select: { name: true } }))?.name : null;
  await logActivity(tournamentId, { category: "VENUE", action: summary, field: input.action, oldValue: input.action === "SET_PRIMARY" ? oldPrimaryName : input.action === "DETAILS" ? link?.details : null, newValue: input.action === "DETAILS" ? input.details : venue.name, reason, details: affected ? { matchesAffected: affected, note: "Fixtures were not moved automatically" } : undefined }, actor);
  await audit({ actor, action: "TOURNAMENT_CHANGED", entityType: "Tournament", entityId: tournamentId, reason, summary: `${t.name}: ${summary}`, ip });
  let notification: NotifySummary | null = null;
  const stage = fromLegacyStatus(t.status, t.registrationClosesAt);
  if (input.action === "SET_PRIMARY" && !["DRAFT", "UNDER_REVIEW", "APPROVED"].includes(stage)) notification = await notifyTournament(tournamentId, "VENUE_CHANGED", `${t.name}: venue changed`, `The main venue is now ${venue.name}. Reason: ${reason}`, actor);
  return { summary, matchesAffected: affected, notification };
}

// ---------------------------------------------------------------- pause / resume
export async function pauseTournament(tournamentId: string, input: { category: string; reason: string; notes?: string | null; impact?: string | null }, actor: StaffActor, ip: string | null) {
  const { t } = await load(tournamentId);
  if (!(PAUSE_REASONS as readonly string[]).includes(input.category)) throw new ApiError(400, "Choose why the tournament is paused.", { category: "Required" });
  const reason = reasonOf(input.reason);
  const label = PAUSE_REASON_LABEL[input.category as (typeof PAUSE_REASONS)[number]];
  const live = await prisma.match.count({ where: { event: { tournamentId }, status: "LIVE" } });
  await transitionTournament(tournamentId, "SUSPENDED", { reason: `${label}: ${reason}`, actor, ip });
  await logActivity(tournamentId, { category: "PAUSE", action: "Paused", reason: `${label}: ${reason}`, notes: input.notes, details: { category: input.category, impact: input.impact ?? null, liveMatchesAtPause: live, note: "Scores and match records are kept; scoring is blocked until resumed" } }, actor);
  const notification = await notifyTournament(tournamentId, "PAUSED", `${t.name} is paused`, `${label}: ${reason}`, actor);
  return { liveMatchesAtPause: live, notification };
}

export async function resumeTournament(tournamentId: string, notes: string | null, actor: StaffActor, ip: string | null) {
  const { t, stage } = await load(tournamentId);
  if (stage !== "SUSPENDED") throw new ApiError(409, "The tournament isn't paused.");
  if (!t.resumeStatus) throw new ApiError(409, "The stage to return to isn't known.");
  await transitionTournament(tournamentId, t.resumeStatus, { reason: notes ?? "Resumed", actor, ip });
  await logActivity(tournamentId, { category: "RESUME", action: "Resumed", notes }, actor);
  const notification = await notifyTournament(tournamentId, "RESUMED", `${t.name} has resumed`, notes ?? "Play continues.", actor);
  return { notification };
}

// ---------------------------------------------------------------- cancellation
export async function cancellationImpact(tournamentId: string) {
  return impactCounts(tournamentId);
}
/** Cancels. Nothing is deleted: registrations, delegations, teams, matches, scores, results and documents remain. */
export async function cancelTournament(tournamentId: string, input: { reason: string; notes?: string | null; withdrawInvitations?: boolean; cancelDelegations?: boolean; confirm: boolean }, actor: StaffActor, ip: string | null) {
  if (!input.confirm) throw new ApiError(400, "Confirm that you understand what cancelling does.", { confirm: "Required" });
  const { t } = await load(tournamentId);
  const reason = reasonOf(input.reason);
  const impact = await impactCounts(tournamentId);
  await transitionTournament(tournamentId, "CANCELLED", { reason, actor, ip, cancel: { withdrawInvitations: input.withdrawInvitations !== false, cancelDelegations: input.cancelDelegations !== false } });
  // Registrations are kept, marked cancelled with the reason (Part 5).
  const { closeRegistrationsForTournament } = await import("./registration-review");
  await closeRegistrationsForTournament(tournamentId, `Tournament cancelled: ${reason}`, actor);
  await logActivity(tournamentId, { category: "CANCELLATION", action: "Cancelled", reason, notes: input.notes, details: { impact, withdrawInvitations: input.withdrawInvitations !== false, cancelDelegations: input.cancelDelegations !== false, preserved: "registrations, delegations, teams, matches, scores, results, documents" } }, actor);
  const notification = await notifyTournament(tournamentId, "CANCELLED", `${t.name} is cancelled`, reason, actor);
  return { impact, notification };
}

// ---------------------------------------------------------------- completion
export type ChecklistItem = { key: string; label: string; state: "OK" | "WARN" | "BLOCK" | "NA"; detail: string; required: boolean };
/** Adapts to what exists: items for modules with no data are shown as "not applicable", never required. */
export async function completionChecklist(tournamentId: string): Promise<ChecklistItem[]> {
  const { t } = await load(tournamentId);
  const inT = { event: { tournamentId } };
  const [matches, open, unconfirmed, disputes, pendingEntries, pendingTeams, pendingDelegations, finalEvents, eventsWithMatches, certs] = await Promise.all([
    prisma.match.count({ where: { ...inT, bye: false } }),
    prisma.match.count({ where: { ...inT, bye: false, status: { in: ["SCHEDULED", "LIVE", "POSTPONED"] } } }),
    prisma.match.count({ where: { ...inT, bye: false, status: { in: ["COMPLETED", "WALKOVER"] }, resultStatus: { in: ["PENDING_CONFIRMATION", "DISPUTED", "UNDER_REVIEW", "LIVE"] } } }),
    prisma.dispute.count({ where: { match: inT, status: "OPEN" } }),
    prisma.registration.count({ where: { ...inT, status: { in: ["SUBMITTED", "PENDING_REVIEW", "PENDING_DOCUMENTS", "CORRECTION_REQUESTED", "RESUBMITTED", "PENDING_VERIFICATION", "INCOMPLETE"] } } }),
    prisma.team.count({ where: { ...inT, status: { in: ["SUBMITTED", "PENDING_REVIEW", "PENDING_DOCUMENTS", "CORRECTION_REQUESTED", "RESUBMITTED", "PENDING_VERIFICATION"] } } }),
    prisma.delegation.count({ where: { tournamentId, status: { in: ["SUBMITTED", "PENDING_VERIFICATION", "CORRECTION_REQUESTED", "INCOMPLETE"] } } }),
    prisma.event.count({ where: { tournamentId, resultsFinal: true } }),
    prisma.event.count({ where: { tournamentId, active: true, OR: [{ matches: { some: {} } }, { format: "RACE" }] } }),
    prisma.certificate.count({ where: { event: { tournamentId }, revokedAt: null } }),
  ]);
  const items: ChecklistItem[] = [
    matches ? { key: "matches", label: "All scheduled matches played or cancelled", state: open ? "BLOCK" : "OK", detail: open ? `${open} match(es) not played yet` : `${matches} match(es) done`, required: true } : { key: "matches", label: "Matches", state: "NA", detail: "No fixtures recorded in the platform", required: false },
    { key: "disputes", label: "No open protests", state: disputes ? "BLOCK" : "OK", detail: disputes ? `${disputes} open` : "None open", required: true },
    matches ? { key: "results", label: "Results reviewed and confirmed", state: unconfirmed ? "WARN" : "OK", detail: unconfirmed ? `${unconfirmed} result(s) not confirmed (can be finished in the results stage)` : "All confirmed", required: false } : { key: "results", label: "Results", state: "NA", detail: "No results recorded", required: false },
    eventsWithMatches ? { key: "final", label: "Final positions / medals confirmed", state: finalEvents >= eventsWithMatches ? "OK" : "WARN", detail: `${finalEvents} of ${eventsWithMatches} event(s) final`, required: false } : { key: "final", label: "Final positions", state: "NA", detail: "No events with results", required: false },
    { key: "certificates", label: "Certificates prepared", state: certs ? "OK" : finalEvents ? "WARN" : "NA", detail: certs ? `${certs} issued` : "Can be issued after completion", required: false },
    t.hasRegistration ? { key: "entries", label: "Entries and teams decided", state: pendingEntries + pendingTeams ? "WARN" : "OK", detail: pendingEntries + pendingTeams ? `${pendingEntries} entr(ies), ${pendingTeams} team(s) still pending` : "All decided", required: false } : { key: "entries", label: "Entries", state: "NA", detail: "Registration not used", required: false },
    { key: "delegations", label: "Delegations reviewed", state: pendingDelegations ? "WARN" : "OK", detail: pendingDelegations ? `${pendingDelegations} delegation(s) waiting for a decision` : "Nothing outstanding", required: false },
  ];
  return items;
}

export async function completeTournament(tournamentId: string, input: { confirm: boolean; notes?: string | null; overrideReason?: string | null }, actor: StaffActor, ip: string | null) {
  if (!input.confirm) throw new ApiError(400, "Confirm that the tournament is complete.", { confirm: "Required" });
  const { t } = await load(tournamentId);
  const items = await completionChecklist(tournamentId);
  const blocking = items.filter((i) => i.required && i.state === "BLOCK");
  if (blocking.length) {
    if (!isGlobalAdmin(actor) || !input.overrideReason || input.overrideReason.trim().length < 5) throw new ApiError(409, `Not ready: ${blocking.map((b) => `${b.label} (${b.detail})`).join("; ")}. A platform administrator can complete anyway with a reason.`);
  }
  const reason = blocking.length ? `Completed with outstanding items: ${blocking.map((b) => b.detail).join("; ")}. ${input.overrideReason!.trim()}` : input.notes?.trim() || null;
  await transitionTournament(tournamentId, "COMPLETED", { reason, actor, ip, force: blocking.length > 0 });
  await logActivity(tournamentId, { category: "COMPLETION", action: blocking.length ? "Completed (with outstanding items)" : "Completed", reason, notes: input.notes, details: { checklist: items } }, actor);
  const notification = await notifyTournament(tournamentId, "COMPLETED", `${t.name} is complete`, "Thank you for taking part. Results and certificates follow on the portal.", actor);
  return { checklist: items, notification };
}

// ---------------------------------------------------------------- archive / reopen
export async function archiveTournament(tournamentId: string, input: { confirm: boolean; notes?: string | null }, actor: StaffActor, ip: string | null) {
  if (!input.confirm) throw new ApiError(400, "Confirm that you understand what archiving does.", { confirm: "Required" });
  await transitionTournament(tournamentId, "ARCHIVED", { reason: input.notes ?? null, actor, ip });
  await logActivity(tournamentId, { category: "ARCHIVE", action: "Archived", notes: input.notes }, actor);
}
/** Controlled reopening of an archived or cancelled tournament (platform administrators, with a reason). */
export async function reopenTournament(tournamentId: string, reasonText: string, actor: StaffActor, ip: string | null) {
  const { t, stage } = await load(tournamentId);
  if (stage !== "ARCHIVED" && stage !== "CANCELLED") throw new ApiError(409, "Only archived or cancelled tournaments can be reopened.");
  const reason = reasonOf(reasonText);
  const to = t.resumeStatus ?? (stage === "ARCHIVED" ? "CERTIFICATES_ISSUED" : null);
  if (!to) throw new ApiError(409, "The stage to return to isn't known.");
  await transitionTournament(tournamentId, to, { reason, actor, ip });
  await logActivity(tournamentId, { category: "REOPEN", action: `Reopened (${stage.toLowerCase()} → ${to.toLowerCase()})`, reason }, actor);
}

// ---------------------------------------------------------------- approval
export async function submitForApproval(tournamentId: string, note: string | null, actor: StaffActor, ip: string | null) {
  const { t } = await load(tournamentId);
  if (!t.requiresApproval) throw new ApiError(409, "This tournament doesn't need approval.");
  await transitionTournament(tournamentId, "UNDER_REVIEW", { reason: note, actor, ip });
  const r = await prisma.tournamentReview.create({ data: { tournamentId, submittedById: actor.id, note: note?.trim() || null, reviewerId: t.reviewerId } });
  await logActivity(tournamentId, { category: "APPROVAL", action: "Submitted for approval", notes: note, details: { reviewId: r.id } }, actor);
}

export async function assignReviewer(tournamentId: string, reviewerId: string | null, actor: StaffActor, ip: string | null) {
  await need(actor, "tournaments.approve", tournamentId, ip);
  if (reviewerId) {
    const u = await prisma.staffUser.findUnique({ where: { id: reviewerId } });
    if (!u || !["ADMIN", "SUPER_ADMIN"].includes(u.role) || u.status !== "ACTIVE") throw new ApiError(400, "The reviewer must be an active platform administrator.", { reviewerId: "Not an administrator" });
  }
  await prisma.tournament.update({ where: { id: tournamentId }, data: { reviewerId } });
  await prisma.tournamentReview.updateMany({ where: { tournamentId, status: "SUBMITTED" }, data: { reviewerId } });
  await logActivity(tournamentId, { category: "APPROVAL", action: reviewerId ? "Reviewer assigned" : "Reviewer cleared", newValue: reviewerId }, actor);
}

/** Approve / reject / return for changes. The submitter can't decide their own submission; an assigned reviewer (or a super administrator) decides. */
export async function decideApproval(tournamentId: string, decision: "APPROVED" | "REJECTED" | "CHANGES_REQUESTED", comments: string | null, actor: StaffActor, ip: string | null) {
  const { stage } = await load(tournamentId);
  if (stage !== "UNDER_REVIEW") throw new ApiError(409, "The tournament isn't waiting for approval.");
  const review = await prisma.tournamentReview.findFirst({ where: { tournamentId, status: "SUBMITTED" }, orderBy: { submittedAt: "desc" } });
  if (review?.submittedById === actor.id) throw new ApiError(403, "You submitted this tournament, so someone else must review it.");
  if (review?.reviewerId && review.reviewerId !== actor.id && actor.role !== "SUPER_ADMIN") throw new ApiError(403, "Another administrator is assigned to review this tournament.");
  if (decision !== "APPROVED" && (!comments || comments.trim().length < 5)) throw new ApiError(400, "Explain what needs to change (at least 5 characters).", { comments: "Required" });
  await transitionTournament(tournamentId, decision === "APPROVED" ? "APPROVED" : "DRAFT", { reason: comments ?? "Approved", actor, ip });
  if (review) await prisma.tournamentReview.update({ where: { id: review.id }, data: { status: decision, comments: comments?.trim() || null, decidedById: actor.id, decidedAt: new Date() } });
  await logActivity(tournamentId, { category: "APPROVAL", action: decision === "APPROVED" ? "Approved" : decision === "REJECTED" ? "Rejected" : "Returned for changes", reason: comments }, actor);
}

// ---------------------------------------------------------------- registration
/** Opens (or reopens) registration. A passed deadline is never reopened silently: a new deadline must be given. */
export async function openRegistration(tournamentId: string, input: { newDeadline?: string | null; reason?: string | null }, actor: StaffActor, ip: string | null) {
  const { t, stage } = await load(tournamentId);
  const reopening = stage === "REGISTRATION_CLOSED";
  if (reopening) reasonOf(input.reason);
  if (!t.registrationClosesAt || t.registrationClosesAt <= new Date()) {
    if (!input.newDeadline) throw new ApiError(400, "The registration deadline has passed or isn't set. Give a new deadline.", { newDeadline: "Required" });
    await changeDates(tournamentId, { registrationClosesAt: input.newDeadline }, input.reason?.trim() || "New registration deadline when opening registration", { notify: false }, actor, ip);
  }
  await transitionTournament(tournamentId, "REGISTRATION_OPEN", { reason: input.reason ?? null, actor, ip });
  await logActivity(tournamentId, { category: "EDITED", action: reopening ? "Registration reopened" : "Registration opened", reason: input.reason }, actor);
  const notification = await notifyTournament(tournamentId, "REGISTRATION_OPENED", `${t.name}: registration ${reopening ? "reopened" : "is open"}`, `Registration is open until ${(await prisma.tournament.findUniqueOrThrow({ where: { id: tournamentId } })).registrationClosesAt?.toLocaleString("en-IN", { timeZone: t.timezone })}.`, actor);
  return { notification };
}

export async function closeRegistration(tournamentId: string, reason: string | null, actor: StaffActor, ip: string | null) {
  await transitionTournament(tournamentId, "REGISTRATION_CLOSED", { reason: reason ?? "Closed by the organiser", actor, ip });
  await logActivity(tournamentId, { category: "EDITED", action: "Registration closed", reason, details: { note: "Submitted entries are kept" } }, actor);
}

/** Registration deadlines that have passed close registration automatically (recorded as done by the system). */
export async function applyDeadlines(tournamentId?: string) {
  const due = await prisma.tournament.findMany({ where: { ...(tournamentId ? { id: tournamentId } : {}), status: "REGISTRATION_OPEN", registrationClosesAt: { lt: new Date() } }, select: { id: true } });
  for (const d of due) {
    try {
      await transitionTournament(d.id, "REGISTRATION_CLOSED", { reason: "Registration deadline passed", actor: { type: "SYSTEM" } });
      await logActivity(d.id, { category: "EDITED", action: "Registration closed at the deadline", details: { note: "Submitted entries are kept" } }, { type: "SYSTEM" });
    } catch {
      /* moved by someone else meanwhile */
    }
  }
  return due.length;
}

export async function setVisibility(tournamentId: string, visibility: string, reasonText: string | null, actor: StaffActor, ip: string | null) {
  const { t } = await load(tournamentId);
  await need(actor, "tournaments.manage_visibility", tournamentId, ip);
  if (!(VISIBILITIES as readonly string[]).includes(visibility)) throw new ApiError(400, "Choose the visibility.", { visibility: "Unknown" });
  if (t.visibility === visibility) return;
  await prisma.tournament.update({ where: { id: tournamentId }, data: { visibility } });
  await logActivity(tournamentId, { category: "VISIBILITY", action: "Visibility changed", field: "visibility", oldValue: t.visibility, newValue: visibility, reason: reasonText }, actor);
  await audit({ actor, action: "TOURNAMENT_CHANGED", entityType: "Tournament", entityId: tournamentId, summary: `${t.name}: visibility ${t.visibility} → ${visibility}`, reason: reasonText, ip });
}

/** Controlled correction of a completed / archived / cancelled tournament's description fields (platform admins). */
export async function correctClosedTournament(tournamentId: string, fields: { description?: string | null; organisingCommittee?: string | null; contactEmail?: string | null; contactPhone?: string | null }, reasonText: string, actor: StaffActor, ip: string | null) {
  const { t, phase } = await load(tournamentId);
  if (!CLOSED_PHASES.includes(phase)) throw new ApiError(409, "Use the normal edit for tournaments that aren't closed.");
  await need(actor, "tournaments.reopen", tournamentId, ip);
  const reason = reasonOf(reasonText);
  const data = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined).map(([k, v]) => [k, typeof v === "string" ? v.trim() || null : null]));
  await prisma.tournament.update({ where: { id: tournamentId }, data });
  for (const [k, v] of Object.entries(data)) await logActivity(tournamentId, { category: "CORRECTION", action: "Corrected after closing", field: k, oldValue: (t as Record<string, unknown>)[k], newValue: v, reason }, actor);
}

/** Adds an event while setting up (sport must be one of the tournament's sports). */
export async function addEvent(tournamentId: string, input: { sportId: string; name: string; gender: string }, actor: StaffActor, ip: string | null) {
  const { phase } = await load(tournamentId);
  if (CLOSED_PHASES.includes(phase)) throw new ApiError(409, "The tournament is closed.");
  await need(actor, "tournaments.update", tournamentId, ip);
  if (!["MALE", "FEMALE", "MIXED"].includes(input.gender)) throw new ApiError(400, "Choose the category.", { gender: "Required" });
  if (!input.name || input.name.trim().length < 2) throw new ApiError(400, "Name the event.", { name: "Required" });
  const sport = await prisma.sport.findUnique({ where: { id: input.sportId } });
  if (!sport) throw new ApiError(400, "Choose a sport.", { sportId: "Required" });
  await prisma.tournamentSport.upsert({ where: { tournamentId_sportId: { tournamentId, sportId: sport.id } }, create: { tournamentId, sportId: sport.id }, update: {} });
  const e = await prisma.event.create({ data: { sportId: sport.id, tournamentId, name: input.name.trim(), gender: input.gender } });
  await logActivity(tournamentId, { category: "EVENT", action: "Event added", newValue: `${sport.name} · ${e.name}` }, actor);
  return e;
}

// ---------------------------------------------------------------- notifications
export type NotifySummary = { inApp: number; emailStatus: string; institutionEmails: number; institutionEmailStatus: string };
/**
 * Tells the people affected. In-app notices go to every athlete with an entry in the tournament (their My account
 * page) and are emailed when email is configured. Institutions with a live delegation are emailed when email is
 * configured; otherwise this says "not configured". Never claims a delivery that didn't happen. Never throws.
 */
export async function notifyTournament(tournamentId: string, kind: string, title: string, body: string, actor: Actor): Promise<NotifySummary> {
  const summary: NotifySummary = { inApp: 0, emailStatus: "NOT_CONFIGURED", institutionEmails: 0, institutionEmailStatus: "NOT_CONFIGURED" };
  try {
    const t = await prisma.tournament.findUnique({ where: { id: tournamentId }, select: { slug: true, visibility: true } });
    const students = await prisma.student.findMany({ where: { registrations: { some: { event: { tournamentId } } } }, select: { id: true } });
    const { notifyStudent } = await import("./notifications");
    for (const s of students) {
      await notifyStudent(s.id, "TOURNAMENT_UPDATE", { title, body, link: t && t.visibility !== "PRIVATE" ? `/tournaments/${t.slug}` : "/status", tournamentId });
      summary.inApp++;
    }
    let svc = null;
    try { svc = (await import("../services")).emailService(); } catch { svc = null; }
    summary.emailStatus = svc ? "ATTEMPTED" : "NOT_CONFIGURED";
    const dels = await prisma.delegation.findMany({ where: { tournamentId, status: { notIn: ["WITHDRAWN", "CANCELLED"] } }, select: { institutionId: true, contactEmail: true } });
    const reps = await prisma.institutionRepresentative.findMany({ where: { institutionId: { in: dels.map((d) => d.institutionId) }, status: "APPROVED" }, select: { officialEmail: true } });
    const to = [...new Set([...dels.map((d) => d.contactEmail), ...reps.map((r) => r.officialEmail)].filter((x): x is string => !!x))];
    if (svc && to.length) {
      let ok = 0, last = "SENT";
      for (const addr of to) {
        try { last = await svc.send({ to: addr, subject: title, text: body, html: `<p>${body.replace(/[<>&]/g, "").replace(/\n/g, "<br>")}</p>` }); ok++; } catch { last = "FAILED"; }
      }
      summary.institutionEmails = ok;
      summary.institutionEmailStatus = last;
    } else summary.institutionEmailStatus = svc ? "NO_RECIPIENTS" : "NOT_CONFIGURED";
    await logActivity(tournamentId, { category: "NOTIFICATION", action: `Notified: ${kind.toLowerCase().replace(/_/g, " ")}`, newValue: title, details: summary }, actor);
  } catch (e) {
    console.error("[tournament notify]", e);
    await logActivity(tournamentId, { category: "NOTIFICATION", action: `Notification failed: ${kind.toLowerCase()}`, details: { error: String(e).slice(0, 200) } }, actor).catch(() => {});
  }
  return summary;
}

// ---------------------------------------------------------------- gates for other modules
/**
 * Match operations call this: scoring, results and starting matches are blocked while the tournament is paused,
 * postponed, cancelled or archived. Nothing is erased; scores already recorded stay, and phones keep queued taps.
 */
export async function assertMatchOperable(matchId: string) {
  const m = await prisma.match.findUnique({ where: { id: matchId }, select: { event: { select: { tournament: { select: { status: true, name: true } } } } } });
  const t = m?.event.tournament;
  if (!t) return;
  if (t.status === "SUSPENDED") throw new ApiError(409, `${t.name} is paused. Scores are kept; scoring continues when the organisers resume it.`);
  if (t.status === "POSTPONED") throw new ApiError(409, `${t.name} is postponed. Scoring continues when it resumes.`);
  if (t.status === "CANCELLED" || t.status === "ARCHIVED") throw new ApiError(409, `${t.name} is ${t.status.toLowerCase()}; its matches can't be changed.`);
}

/** Public visibility check for the public tournament page. */
export function visibleToPublic(visibility: string, viewer: { role?: string; isOurUniversity?: boolean } | null) {
  if (visibility === "PUBLIC" || visibility === "INVITATION_ONLY") return true;
  if (visibility === "INTERNAL") return !!viewer && (viewer.role !== "STUDENT" || !!viewer.isOurUniversity);
  return false;
}

// ---------------------------------------------------------------- logo / banner
export const IMAGE_KINDS = ["logo", "banner"] as const;
export const IMAGE_MAX_BYTES = 3 * 1024 * 1024;
/** Stores a logo or banner (JPG / PNG / WebP, checked by content, up to 3 MB). The previous file is kept, and the change is recorded. */
export async function setTournamentImage(tournamentId: string, kind: (typeof IMAGE_KINDS)[number], data: Uint8Array, actor: StaffActor, ip: string | null) {
  const { t, phase } = await load(tournamentId);
  if (CLOSED_PHASES.includes(phase)) throw new ApiError(409, "The tournament is closed.");
  await need(actor, "tournaments.update", tournamentId, ip);
  if (!data.length) throw new ApiError(400, "The file is empty.");
  if (data.length > IMAGE_MAX_BYTES) throw new ApiError(413, "The image is larger than 3 MB.");
  const { saveFile, sniffMime, StorageError } = await import("./storage");
  const mime = sniffMime(data);
  if (!mime || mime === "application/pdf") throw new ApiError(415, "Use a JPG, PNG or WebP image.");
  let key: string;
  try {
    key = await saveFile(data, mime);
  } catch (e) {
    if (e instanceof StorageError) throw new ApiError(503, "File storage is unavailable, so nothing was saved.");
    throw e;
  }
  const field = kind === "logo" ? { logoKey: key, logoMime: mime } : { bannerKey: key, bannerMime: mime };
  await prisma.tournament.update({ where: { id: tournamentId }, data: field });
  await logActivity(tournamentId, { category: "EDITED", action: kind === "logo" ? "Logo changed" : "Banner changed", field: kind, details: { replaced: !!(kind === "logo" ? t.logoKey : t.bannerKey), size: data.length } }, actor);
}

// Part 8: tournament formats, readiness, draws and their lifecycle.
//
// A draw is a recorded, versioned decision: which entrants were ready (and why others were left out), in what order
// and groups they were drawn (with the random seed, so the same draw can be reproduced), and who approved, locked
// and published it. Fixtures come from the pure generators in fixtures.ts and are stored as Match rows linked to the
// draw. Nothing here invents seeds, rankings, results or fixtures: entrants are real, ready registrations or teams.
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { prisma } from "./prisma";
import { audit, type Actor } from "./audit";
import { ApiError } from "./api";
import { createPlanned, institutionOf, teamInstitution } from "./competition";
import {
  allocateGroups, applyRoundNames, doubleElimination, entrantKey, groupMatches, heatsFor, knockout, repeatEncounters, rngFromSeed,
  roundRobin, separateInstitutionsInBracket, swissPairing, withThirdPlace, type Entrant, type PlannedMatch,
} from "./fixtures";
import { notifyStudent } from "./notifications";
import { notifyStaff } from "./staff-notifications";

type StaffActor = Actor & { type: "STAFF" };
const actorId = (a: Actor) => (a.type === "SYSTEM" ? null : a.id);
const actorName = (a: Actor) => (a.type === "SYSTEM" ? "System" : a.name);

// ---------------------------------------------------------------- formats

/** Format options kept in Event.formatOptions (JSON). Every field is optional; missing = the default shown in the UI. */
export const formatOptionsSchema = z.object({
  /** Round robin / league / group stage: how many times each pair meets (2 = home and away). */
  encounters: z.number().int().min(1).max(4).optional(),
  thirdPlaceMatch: z.boolean().optional(),
  /** Groups → knockout: extra qualifiers from the best (N+1)th-placed entrants across groups. */
  bestThirdPlaces: z.number().int().min(0).max(16).optional(),
  allowUnequalGroups: z.boolean().optional(),
  groupNames: z.array(z.string().trim().min(1).max(20)).max(16).optional(),
  /** Custom round names keyed by the default label: {"Final": "Grand Final", "Matchday 1": "Opening day"}. */
  roundNames: z.record(z.string().max(40), z.string().trim().min(1).max(40)).optional(),
  /** Keep entrants of one institution apart (groups and first knockout round) where the draw can. */
  separateInstitutions: z.boolean().optional(),
  /** Ranked-results events: lanes per heat. */
  laneCount: z.number().int().min(2).max(12).optional(),
}).strict();
export type FormatOptions = z.infer<typeof formatOptionsSchema>;

export function formatOptionsOf(json: string | null | undefined): FormatOptions {
  if (!json) return {};
  try {
    const r = formatOptionsSchema.safeParse(JSON.parse(json));
    return r.success ? r.data : {};
  } catch {
    return {};
  }
}

/**
 * Every format the platform knows, with what it supports. CUSTOM is listed as unavailable: there is no custom-format
 * engine, so it is shown disabled rather than pretending to work.
 */
export const FORMAT_CATALOGUE = [
  { code: "KNOCKOUT", label: "Single elimination (knockout)", available: true, supports: ["Any number of entrants (byes for top seeds)", "Third-place match", "Custom round names", "Seeded, random, manual or institution-aware draw"] },
  { code: "DOUBLE_ELIMINATION", label: "Double elimination", available: true, supports: ["4, 8, 16 or 32 entrants only", "Winners' and losers' brackets, grand final"], limits: "Other entrant counts aren't supported: use knockout, or change the field." },
  { code: "LEAGUE", label: "Round robin / league", available: true, supports: ["Single (1), double (2, home and away) or up to 4 encounters", "Points for win/draw, ordered tie-breakers", "Byes for odd numbers (no fake matches)"] },
  { code: "GROUPS_KNOCKOUT", label: "Groups, then knockout", available: true, supports: ["Named groups, equal or (if allowed) unequal", "Top N per group, plus best third places", "Institution separation in groups", "Manual group moves before the draw is locked"] },
  { code: "SWISS", label: "Swiss", available: true, supports: ["Rounds paired from standings, no repeat pairings where possible", "Byes rotate"] },
  { code: "RACE", label: "Ranked results: heats and lanes", available: true, supports: ["Heats with lanes (seeds in centre lanes)", "Individual athletes — nobody is put into a team"], limits: "Times and results are recorded in match operations (Part 9)." },
  { code: "CUSTOM", label: "Custom format", available: false, supports: [], limits: "Not available: there is no custom-format engine. Choose one of the formats above." },
] as const;

export type FormatProblem = { field: string; text: string };

/** Checks the event's format settings against the number of ready entrants. Empty = fine. */
export function validateFormat(ev: { format: string | null; seeding: string; groupCount: number | null; qualifiersPerGroup: number | null; swissRounds: number | null; formatOptions: string | null }, entrantsPerDivision: number[]): FormatProblem[] {
  const p: FormatProblem[] = [];
  const fo = formatOptionsOf(ev.formatOptions);
  const counts = entrantsPerDivision.length ? entrantsPerDivision : [0];
  if (!ev.format) return [{ field: "format", text: "Choose a format first." }];
  if (ev.format === "CUSTOM") return [{ field: "format", text: "Custom formats aren't available. Choose a supported format." }];
  if (fo.thirdPlaceMatch && !["KNOCKOUT", "GROUPS_KNOCKOUT"].includes(ev.format)) p.push({ field: "thirdPlaceMatch", text: "A third-place match only applies to knockout formats." });
  if (fo.encounters && fo.encounters > 1 && !["LEAGUE", "GROUPS_KNOCKOUT"].includes(ev.format)) p.push({ field: "encounters", text: "Repeat encounters only apply to round robin, league and group stages." });
  if (ev.format === "RACE") {
    if (!fo.laneCount) p.push({ field: "laneCount", text: "Set the number of lanes per heat." });
    if (counts.every((c) => c < 1)) p.push({ field: "entrants", text: "No ready entrants." });
    return p;
  }
  for (const n of counts) {
    if (n < 2) { p.push({ field: "entrants", text: `At least two ready entrants are needed${counts.length > 1 ? " in each division" : ""} (found ${n}).` }); break; }
    if (ev.format === "DOUBLE_ELIMINATION" && ![4, 8, 16, 32].includes(n)) p.push({ field: "format", text: `Double elimination needs 4, 8, 16 or 32 entrants (found ${n}).` });
    if (ev.format === "SWISS" && ev.swissRounds && ev.swissRounds >= n) p.push({ field: "swissRounds", text: `${ev.swissRounds} Swiss rounds is too many for ${n} entrants (at most ${n - 1}).` });
    if (ev.format === "GROUPS_KNOCKOUT") {
      const g = ev.groupCount ?? 0;
      if (g < 1) { p.push({ field: "groupCount", text: "Set the number of groups." }); break; }
      if (n < g * 2) p.push({ field: "groupCount", text: `${g} groups need at least ${g * 2} entrants (found ${n}).` });
      if (n % g && !fo.allowUnequalGroups) p.push({ field: "allowUnequalGroups", text: `${n} entrants don't divide equally into ${g} groups. Change the number of groups or allow unequal groups.` });
      const smallest = Math.floor(n / g);
      const per = ev.qualifiersPerGroup ?? 2;
      if (per >= smallest) p.push({ field: "qualifiersPerGroup", text: `${per} qualifiers per group is too many for groups of ${smallest}.` });
      if (fo.bestThirdPlaces && fo.bestThirdPlaces >= g) p.push({ field: "bestThirdPlaces", text: `At most ${g - 1} best third places with ${g} groups.` });
      if (fo.bestThirdPlaces && per + 1 > smallest) p.push({ field: "bestThirdPlaces", text: "Groups are too small to have a third-placed qualifier." });
      if (fo.groupNames && fo.groupNames.length !== g) p.push({ field: "groupNames", text: `Give exactly ${g} group names (or none for A, B, C…).` });
      if (fo.groupNames && new Set(fo.groupNames).size !== fo.groupNames.length) p.push({ field: "groupNames", text: "Group names must be different." });
    }
  }
  if (ev.format === "SWISS" && !ev.swissRounds) p.push({ field: "swissRounds", text: "Set the number of Swiss rounds." });
  return p;
}

// ---------------------------------------------------------------- readiness

export type ReadinessProblem = { code: string; text: string; /** hard = can't be overridden (withdrawn, disqualified, rejected…) */ hard: boolean };
export type ReadyEntrant = Entrant & { key: string; overridden: boolean; overrideReason?: string };
export type ExcludedEntrant = { key: string; name: string; institution: string; division: string | null; problems: ReadinessProblem[] };

const HARD_TEAM = ["WITHDRAWN", "DISQUALIFIED", "REJECTED", "CANCELLED"];
const HARD_ENTRY = ["WITHDRAWN", "DISQUALIFIED", "REJECTED", "CANCELLED", "WAITLISTED"];

/**
 * Who can be drawn, and why everyone else can't. Teams: registration approved, squad approved or locked, not withdrawn,
 * disqualified or eliminated, not flagged for squad review, enough eligible players. Individuals: entry approved,
 * eligible (Part 6 verification), weight category chosen where the sport needs one, not withdrawn. Active overrides
 * (fixtures.override, with a reason) let a soft problem through; hard problems can't be overridden.
 */
export async function drawReadiness(eventId: string): Promise<{ ready: ReadyEntrant[]; excluded: ExcludedEntrant[]; overrides: Awaited<ReturnType<typeof activeOverrides>> }> {
  const ev = await prisma.event.findUnique({ where: { id: eventId }, include: { sport: true } });
  if (!ev) throw new ApiError(404, "Event not found");
  const { isEligible } = await import("./verification");
  const overrides = await activeOverrides(eventId);
  const ovByKey = new Map(overrides.map((o) => [o.entrantKey, o]));
  const ready: ReadyEntrant[] = [], excluded: ExcludedEntrant[] = [];
  const decide = (e: Entrant, problems: ReadinessProblem[]) => {
    const key = entrantKey(e);
    const ov = ovByKey.get(key);
    if (!problems.length) ready.push({ ...e, key, overridden: false });
    else if (ov && !problems.some((p) => p.hard)) ready.push({ ...e, key, overridden: true, overrideReason: ov.reason });
    else excluded.push({ key, name: e.name, institution: e.institution, division: e.division, problems });
  };
  if (ev.sport.isTeam) {
    const teams = await prisma.team.findMany({ where: { eventId }, include: { school: true, institution: { select: { officialName: true } }, members: { include: { student: { select: { status: true } } } } }, orderBy: { name: "asc" } });
    const min = ev.rosterMin ?? ev.minEntries ?? null;
    for (const t of teams) {
      const problems: ReadinessProblem[] = [];
      if (t.status !== "APPROVED") problems.push({ code: "TEAM_STATUS", text: `Team registration is ${t.status.toLowerCase().replace(/_/g, " ")}`, hard: HARD_TEAM.includes(t.status) });
      if (t.eliminatedAt) problems.push({ code: "ELIMINATED", text: `Eliminated${t.eliminatedReason ? `: ${t.eliminatedReason}` : ""}`, hard: true });
      if (t.status === "APPROVED" && !["APPROVED", "LOCKED"].includes(t.squadStatus)) problems.push({ code: "SQUAD", text: `Squad not approved (${t.squadStatus.toLowerCase().replace(/_/g, " ")})`, hard: false });
      if (t.squadReviewNeeded) problems.push({ code: "SQUAD_REVIEW", text: `Squad flagged for review${t.squadReviewReason ? `: ${t.squadReviewReason}` : ""}`, hard: false });
      if (t.status === "APPROVED") {
        let eligible = 0;
        for (const m of t.members) if (await isEligible(t.tournamentId ?? ev.tournamentId, m.studentId, m.student.status)) eligible++;
        if (min && eligible < min) problems.push({ code: "ELIGIBLE_PLAYERS", text: `Only ${eligible} eligible player${eligible === 1 ? "" : "s"} (at least ${min} needed)`, hard: false });
        if (!min && eligible === 0) problems.push({ code: "ELIGIBLE_PLAYERS", text: "No eligible players", hard: false });
      }
      decide({ teamId: t.id, studentId: null, name: t.name, institution: t.institution?.officialName ?? teamInstitution(t), division: null, seed: t.seed }, problems);
    }
  } else {
    const regs = await prisma.registration.findMany({ where: { eventId, status: { notIn: ["DRAFT", "STARTED"] } }, include: { weightCategory: true, student: { select: { id: true, fullName: true, status: true, universityName: true, school: { select: { name: true } } } } } });
    regs.sort((a, b) => (a.student.fullName ?? "").localeCompare(b.student.fullName ?? ""));
    for (const r of regs) {
      const problems: ReadinessProblem[] = [];
      if (r.status !== "APPROVED") problems.push({ code: "ENTRY_STATUS", text: `Entry is ${r.status.toLowerCase().replace(/_/g, " ")}`, hard: HARD_ENTRY.includes(r.status) });
      if (!(await isEligible(ev.tournamentId, r.studentId, r.student.status))) problems.push({ code: "ELIGIBILITY", text: "Not eligible yet (verification)", hard: false });
      if (ev.sport.isWeightCategory && !r.weightCategory) problems.push({ code: "CATEGORY", text: "No weight category chosen", hard: false });
      decide({ teamId: null, studentId: r.studentId, name: r.student.fullName ?? "—", institution: institutionOf(r.student), division: ev.sport.isWeightCategory ? (r.weightCategory?.name ?? null) : null, seed: r.seed }, problems);
    }
  }
  return { ready, excluded, overrides };
}

function activeOverrides(eventId: string) {
  return prisma.readinessOverride.findMany({ where: { eventId, revokedAt: null }, orderBy: { createdAt: "desc" } });
}

/** Lets a not-ready entrant into the draw (soft problems only). Needs fixtures.override (checked by the caller). */
export async function overrideReadiness(eventId: string, key: string, reason: string, actor: StaffActor, ip: string | null) {
  const r = reason.trim();
  if (r.length < 10) throw new ApiError(400, "Explain the override (at least 10 characters). It is kept in the audit record.", { reason: "At least 10 characters" });
  const { excluded } = await drawReadiness(eventId);
  const ex = excluded.find((e) => e.key === key);
  if (!ex) throw new ApiError(409, "This entrant is already ready (or isn't in this event).");
  if (ex.problems.some((p) => p.hard)) throw new ApiError(409, `Can't override: ${ex.problems.filter((p) => p.hard).map((p) => p.text).join("; ")}.`);
  const o = await prisma.readinessOverride.create({ data: { eventId, entrantKey: key, reason: r, problems: JSON.stringify(ex.problems), createdById: actor.id, createdByName: actor.name } });
  await audit({ actor, action: "READINESS_OVERRIDDEN", entityType: "Event", entityId: eventId, summary: `${ex.name} allowed into the draw despite: ${ex.problems.map((p) => p.text).join("; ")}. Reason: ${r}`, after: { entrantKey: key, overrideId: o.id }, ip });
  return o;
}

export async function revokeOverride(eventId: string, overrideId: string, reason: string, actor: StaffActor, ip: string | null) {
  const o = await prisma.readinessOverride.findUnique({ where: { id: overrideId } });
  if (!o || o.eventId !== eventId) throw new ApiError(404, "Override not found in this event");
  if (o.revokedAt) throw new ApiError(409, "Already revoked.");
  if (reason.trim().length < 5) throw new ApiError(400, "Give a reason.", { reason: "Required" });
  await prisma.readinessOverride.update({ where: { id: o.id }, data: { revokedAt: new Date(), revokedById: actor.id, revokedReason: reason.trim() } });
  await audit({ actor, action: "READINESS_OVERRIDDEN", entityType: "Event", entityId: eventId, summary: `Readiness override revoked for ${o.entrantKey}: ${reason.trim()} (draws already made keep their entrants until redrawn)`, ip });
}

// ---------------------------------------------------------------- draws

export const DRAW_METHODS = ["RANDOM", "SEEDED", "MANUAL", "INSTITUTION_AWARE"] as const;
export type DrawMethod = (typeof DRAW_METHODS)[number];
export const DRAW_METHOD_LABEL: Record<string, string> = {
  RANDOM: "Random (seed recorded)", SEEDED: "Seeded (organiser's seeds; unseeded drawn at random)", MANUAL: "Manual order",
  INSTITUTION_AWARE: "Seeded, keeping institutions apart", LEGACY: "Made before draws were recorded",
};
export const DRAW_STATUS_LABEL: Record<string, string> = { DRAFT: "Draft", APPROVED: "Approved", LOCKED: "Locked", PUBLISHED: "Published", SUPERSEDED: "Superseded" };

export type DrawEntrant = { key: string; name: string; institution: string; division: string | null; seed: number | null; group: string | null; position: number; overridden?: boolean };
export type DrawInput = {
  method?: DrawMethod;
  /** Reproduce an earlier draw: the same seed, entrants and settings give the same order. */
  rngSeed?: string | null;
  reason?: string | null;
  /** MANUAL: entrant keys in draw order (every ready entrant exactly once). */
  order?: string[] | null;
  /** Groups chosen by hand: group name → entrant keys. */
  groups?: Record<string, string[]> | null;
};

const defaultMethod = (seeding: string): DrawMethod => (seeding === "SEEDED" ? "SEEDED" : seeding === "MANUAL" ? "MANUAL" : "RANDOM");
const groupNamesOf = (count: number, fo: FormatOptions) => fo.groupNames?.length === count ? fo.groupNames : Array.from({ length: count }, (_, i) => String.fromCharCode(65 + i));

/** Orders one division's entrants by the draw method. Seeds come only from the organiser (Team.seed / Registration.seed). */
function orderDivision(list: ReadyEntrant[], method: DrawMethod, rng: () => number, manual: string[] | null): ReadyEntrant[] {
  const shuffled = [...list].sort((a, b) => a.key.localeCompare(b.key)); // stable base so a seed reproduces exactly
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  if (method === "RANDOM") return shuffled;
  if (method === "MANUAL") {
    if (manual) {
      const idx = new Map(manual.map((k, i) => [k, i]));
      return [...list].sort((a, b) => (idx.get(a.key) ?? 1e9) - (idx.get(b.key) ?? 1e9));
    }
    return [...list].sort((a, b) => (a.seed ?? 1e9) - (b.seed ?? 1e9));
  }
  // SEEDED / INSTITUTION_AWARE: seeds in order, unseeded after them in random order.
  return [...shuffled].sort((a, b) => (a.seed ?? 1e9) - (b.seed ?? 1e9));
}

type Built = { planned: PlannedMatch[]; entrants: DrawEntrant[]; notes: string[]; heats: Array<{ division: string | null; number: number; lanes: Array<{ lane: number; e: Entrant }> }> };

/** Builds the fixtures for an ordered (and optionally grouped) entrant list. Pure apart from reading the event. */
function buildPlan(ev: { format: string | null; groupCount: number | null; formatOptions: string | null }, byDiv: Map<string, ReadyEntrant[]>, method: DrawMethod, manualGroups: Record<string, string[]> | null): Built {
  const fo = formatOptionsOf(ev.formatOptions);
  const planned: PlannedMatch[] = [], entrants: DrawEntrant[] = [], notes: string[] = [], heats: Built["heats"] = [];
  const separate = method === "INSTITUTION_AWARE" || !!fo.separateInstitutions;
  for (const [d, list0] of byDiv) {
    const div = d || null;
    let list = list0;
    const groupOf = new Map<string, string>();
    try {
      switch (ev.format) {
        case "LEAGUE":
          planned.push(...repeatEncounters(roundRobin(list, div), fo.encounters ?? 1).map((m) => ({ ...m, stage: "LEAGUE" })));
          break;
        case "KNOCKOUT": {
          if (separate) { const s = separateInstitutionsInBracket(list); list = s.order as ReadyEntrant[]; notes.push(...s.notes); }
          let ko: PlannedMatch[] = knockout(list, div).map((m) => ({ ...m, stage: "KNOCKOUT" }));
          if (fo.thirdPlaceMatch) {
            if (list.length < 4) notes.push(`No third-place match${div ? ` in ${div}` : ""}: it needs at least four entrants.`);
            else ko = withThirdPlace(ko, div);
          }
          planned.push(...ko);
          break;
        }
        case "DOUBLE_ELIMINATION":
          planned.push(...doubleElimination(list, div).map((m) => ({ ...m, stage: "KNOCKOUT" })));
          break;
        case "SWISS":
          planned.push(...swissPairing(list, new Set(), new Set(), 1, div).map((m) => ({ ...m, stage: "SWISS" })));
          break;
        case "GROUPS_KNOCKOUT": {
          const names = groupNamesOf(ev.groupCount ?? 2, fo);
          let groups: Record<string, Entrant[]>;
          if (manualGroups) {
            const byKey = new Map(list.map((e) => [e.key, e]));
            groups = Object.fromEntries(names.map((n) => [n, (manualGroups[n] ?? []).map((k) => byKey.get(k)).filter((e): e is ReadyEntrant => !!e)]));
            const placed = new Set(Object.values(groups).flat().map((e) => entrantKey(e)));
            const missing = list.filter((e) => !placed.has(e.key));
            if (missing.length) throw new Error(`Not placed in a group: ${missing.map((e) => e.name).join(", ")}.`);
            const sizes = Object.values(groups).map((g) => g.length);
            if (Math.min(...sizes) < 2) throw new Error("Every group needs at least two entrants.");
            if (new Set(sizes).size > 1 && !fo.allowUnequalGroups) throw new Error("Groups must be the same size (unequal groups aren't allowed for this event).");
          } else {
            const a = allocateGroups(list, names, { separateInstitutions: separate, allowUnequal: fo.allowUnequalGroups });
            groups = a.groups;
            notes.push(...a.notes);
          }
          for (const [g, es] of Object.entries(groups)) for (const e of es) groupOf.set(entrantKey(e), g);
          planned.push(...groupMatches(groups, div, fo.encounters ?? 1));
          break;
        }
        case "RACE": {
          const hs = heatsFor(list, fo.laneCount ?? 8);
          for (const h of hs) heats.push({ division: div, number: h.number, lanes: h.lanes.map((l) => ({ lane: l.lane, e: l.entrant })) });
          break;
        }
        default:
          throw new Error("This format isn't supported.");
      }
    } catch (err) {
      throw new ApiError(400, (err as Error).message);
    }
    // Draw order as finally used (after any institution swaps).
    const order = ev.format === "GROUPS_KNOCKOUT" ? list : list;
    order.forEach((e, i) => entrants.push({ key: e.key, name: e.name, institution: e.institution, division: div, seed: e.seed ?? null, group: groupOf.get(e.key) ?? null, position: i + 1, ...(e.overridden ? { overridden: true } : {}) }));
  }
  applyRoundNames(planned, fo.roundNames);
  return { planned, entrants, notes, heats };
}

/** The event's draws, newest first, with parsed JSON. */
export async function drawsOf(eventId: string) {
  const rows = await prisma.draw.findMany({ where: { eventId }, orderBy: { version: "desc" } });
  return rows.map(parseDraw);
}
type DrawJson = "entrants" | "excluded" | "notes" | "config" | "fixtures";
export function parseDraw<T extends { entrants: string; excluded: string; notes: string; config: string; fixtures: string | null }>(d: T): Omit<T, DrawJson> & { entrants: DrawEntrant[]; excluded: ExcludedEntrant[]; notes: string[]; config: Record<string, unknown>; fixtures: unknown[] | null } {
  return { ...d, entrants: JSON.parse(d.entrants) as DrawEntrant[], excluded: JSON.parse(d.excluded) as ExcludedEntrant[], notes: JSON.parse(d.notes) as string[], config: JSON.parse(d.config) as Record<string, unknown>, fixtures: d.fixtures ? (JSON.parse(d.fixtures) as unknown[]) : null };
}
export async function currentDraw(eventId: string) {
  return prisma.draw.findFirst({ where: { eventId, status: { not: "SUPERSEDED" } }, orderBy: { version: "desc" } });
}

async function playedCount(eventId: string) {
  return prisma.match.count({ where: { eventId, bye: false, OR: [{ status: { in: ["LIVE", "COMPLETED", "WALKOVER"] } }, { scoreEvents: { some: {} } }] } });
}

/** Snapshot of an event's fixtures, kept on a superseded draw so a replaced published draw stays on record. */
async function fixturesSnapshot(eventId: string) {
  const ms = await prisma.match.findMany({ where: { eventId }, orderBy: [{ round: "asc" }, { slot: "asc" }], include: { homeTeam: { select: { name: true } }, awayTeam: { select: { name: true } }, homeStudent: { select: { fullName: true } }, awayStudent: { select: { fullName: true } }, court: { include: { venue: true } }, officials: { include: { staff: { select: { name: true } } } } } });
  const heats = await prisma.heat.findMany({ where: { eventId }, include: { lanes: true }, orderBy: [{ round: "asc" }, { number: "asc" }] });
  return [
    ...ms.map((m) => ({ type: "match", number: m.matchNumber, round: m.roundLabel, group: m.group, home: m.homeTeam?.name ?? m.homeStudent?.fullName ?? null, away: m.awayTeam?.name ?? m.awayStudent?.fullName ?? null, bye: m.bye, status: m.status, scheduledAt: m.scheduledAt, court: m.court ? `${m.court.venue.name} · ${m.court.name}` : null, officials: m.officials.map((o) => `${o.staff.name} (${o.duty})`), publishedAt: m.publishedAt })),
    ...heats.map((h) => ({ type: "heat", number: h.number, round: h.roundLabel, division: h.division, lanes: h.lanes.map((l) => `${l.lane}: ${l.name}`), scheduledAt: h.scheduledAt, publishedAt: h.publishedAt })),
  ];
}

/**
 * Makes a new draw version from the ready entrants. Refused once any match has been played. Replacing a LOCKED draw
 * needs it unlocked first; replacing a PUBLISHED one needs fixtures.approve and a reason, keeps the old version (with a
 * snapshot of its fixtures) and tells the affected entrants. The new draw starts as a DRAFT: unpublished.
 */
export async function createDraw(eventId: string, input: DrawInput, actor: Actor, ip: string | null, perms: { canApprove: boolean }) {
  const ev = await prisma.event.findUnique({ where: { id: eventId }, include: { sport: true } });
  if (!ev) throw new ApiError(404, "Event not found");
  if (await playedCount(eventId)) throw new ApiError(409, "Matches have already been played, so the draw can't be redone. Change individual fixtures instead.");
  const prev = await currentDraw(eventId);
  const reason = input.reason?.trim() || null;
  if (prev?.status === "LOCKED") throw new ApiError(409, "The draw is locked. A tournament administrator must unlock it (with a reason) before it can be redrawn.");
  if (prev?.status === "PUBLISHED") {
    if (!perms.canApprove) throw new ApiError(403, "Only a tournament administrator can redraw a published draw.");
    if (!reason || reason.length < 10) throw new ApiError(400, "Explain why the published draw is being replaced (at least 10 characters). Teams and athletes are told.", { reason: "At least 10 characters" });
  }
  const method: DrawMethod = input.method ?? defaultMethod(ev.seeding);
  const { ready, excluded } = await drawReadiness(eventId);
  const byDiv = new Map<string, ReadyEntrant[]>();
  for (const e of ready) byDiv.set(e.division ?? "", [...(byDiv.get(e.division ?? "") ?? []), e]);
  const problems = validateFormat(ev, [...byDiv.values()].map((l) => l.length));
  if (problems.length) throw new ApiError(400, problems.map((p) => p.text).join(" "), Object.fromEntries(problems.map((p) => [p.field, p.text])));
  if ((method === "SEEDED" || method === "INSTITUTION_AWARE") && !ready.some((e) => e.seed != null)) {
    throw new ApiError(400, "No seeds have been set. Set seeds for the entrants first, or choose a random draw. Seeds are never made up.", { method: "No seeds set" });
  }
  if (method === "MANUAL") {
    if (input.order) {
      const keys = new Set(ready.map((e) => e.key));
      const given = new Set(input.order);
      if (given.size !== input.order.length || given.size !== keys.size || [...keys].some((k) => !given.has(k))) throw new ApiError(400, "The manual order must list every ready entrant exactly once.", { order: "Incomplete" });
    } else if (ready.some((e) => e.seed == null)) {
      throw new ApiError(400, "A manual draw needs the order: give every entrant a position (seed), or enter the order.", { order: "Required" });
    }
  }
  const rngSeed = input.rngSeed?.trim() || randomBytes(8).toString("hex");
  const rng = rngFromSeed(rngSeed);
  const ordered = new Map<string, ReadyEntrant[]>();
  for (const d of [...byDiv.keys()].sort()) ordered.set(d, orderDivision(byDiv.get(d)!, method, rng, input.order ?? null));
  const built = buildPlan(ev, ordered, method, input.groups ?? null);
  const fo = formatOptionsOf(ev.formatOptions);
  const config = { format: ev.format, seeding: ev.seeding, groupCount: ev.groupCount, qualifiersPerGroup: ev.qualifiersPerGroup, swissRounds: ev.swissRounds, pointsWin: ev.pointsWin, pointsDraw: ev.pointsDraw, tieBreakers: ev.tieBreakers, options: fo, manualGroups: input.groups ?? null, manualOrder: input.order ?? null };

  // The unique (eventId, version) row is the guard against two organisers drawing at once.
  const version = ((await prisma.draw.aggregate({ where: { eventId }, _max: { version: true } }))._max.version ?? 0) + 1;
  let draw;
  try {
    draw = await prisma.draw.create({
      data: { eventId, version, status: "DRAFT", method, rngSeed, format: ev.format!, config: JSON.stringify(config), entrants: JSON.stringify(built.entrants), excluded: JSON.stringify(excluded), notes: JSON.stringify(built.notes), reason, createdById: actorId(actor), createdByName: actorName(actor) },
    });
  } catch {
    throw new ApiError(409, "Someone else made a draw for this event at the same moment. Refresh and check it.");
  }
  // Replace the previous version's fixtures (none played: checked above). Keep its record and a snapshot.
  const wasPublished = prev?.status === "PUBLISHED";
  const affected = wasPublished ? await affectedOfEvent(eventId) : null;
  if (prev) await prisma.draw.update({ where: { id: prev.id }, data: { status: "SUPERSEDED", supersededAt: new Date(), fixtures: JSON.stringify(await fixturesSnapshot(eventId)) } });
  await prisma.match.deleteMany({ where: { eventId } });
  await prisma.heat.deleteMany({ where: { eventId } });
  await createPlanned(eventId, built.planned, ev.venue, { drawId: draw.id, createdById: actorId(actor) });
  for (const h of built.heats) {
    await prisma.heat.create({ data: { eventId, drawId: draw.id, division: h.division, number: h.number, roundLabel: h.division ? `Heats · ${h.division}` : "Heats", lanes: { create: h.lanes.map((l) => ({ lane: l.lane, studentId: l.e.studentId, teamId: l.e.teamId, name: l.e.name })) } } });
  }
  if (ev.sport.isTeam) for (const e of built.entrants) if (e.key.startsWith("t:")) await prisma.team.update({ where: { id: e.key.slice(2) }, data: { group: e.group } });
  await prisma.event.update({ where: { id: eventId }, data: { resultsFinal: false } });
  await prisma.placing.deleteMany({ where: { eventId } });
  const real = built.planned.filter((m) => !m.bye).length;
  await audit({
    actor, action: "DRAW_CREATED", entityType: "Draw", entityId: draw.id,
    summary: `Draw v${version} for ${ev.sport.name} · ${ev.name}: ${DRAW_METHOD_LABEL[method]}, seed ${rngSeed}, ${built.entrants.length} entrants (${excluded.length} not ready), ${ev.format === "RACE" ? `${built.heats.length} heats` : `${real} matches`}${prev ? `; replaces v${prev.version} (${DRAW_STATUS_LABEL[prev.status]})` : ""}${reason ? `. Reason: ${reason}` : ""}`,
    after: { drawId: draw.id, version, method, rngSeed }, ip,
  });
  if (wasPublished && affected) {
    await tellAffected(affected, { title: `Draw redone: ${ev.sport.name} · ${ev.name}`, body: `The published draw was replaced. New fixtures will be published after approval. Reason: ${reason}`, tournamentId: ev.tournamentId });
  }
  return { draw, matches: real, heats: built.heats.length, excluded: excluded.length, notes: built.notes };
}

async function loadDraw(drawId: string, eventId?: string) {
  const d = await prisma.draw.findUnique({ where: { id: drawId }, include: { event: { include: { sport: true } } } });
  if (!d || (eventId && d.eventId !== eventId)) throw new ApiError(404, "Draw not found in this event");
  return d;
}

/**
 * Edits a DRAFT (or APPROVED, which goes back to draft) draw in place: move an entrant to another group, or set the
 * manual order. The fixtures are rebuilt from the same entrants; the change is recorded in the audit log.
 */
export async function editDraft(drawId: string, edit: { move?: { key: string; group: string }; order?: string[] }, reason: string | null, actor: StaffActor, ip: string | null, eventId?: string) {
  const d = await loadDraw(drawId, eventId);
  if (!["DRAFT", "APPROVED"].includes(d.status)) throw new ApiError(409, d.status === "SUPERSEDED" ? "This draw has been replaced." : "The draw is locked or published. Unlock it (tournament administrator) or redraw.");
  if (await playedCount(d.eventId)) throw new ApiError(409, "Matches have already been played.");
  const p = parseDraw(d);
  const ev = d.event;
  let entrants = p.entrants;
  let summary = "";
  if (edit.move) {
    if (ev.format !== "GROUPS_KNOCKOUT") throw new ApiError(400, "Only group draws have groups to move between.");
    const e = entrants.find((x) => x.key === edit.move!.key);
    if (!e) throw new ApiError(404, "Entrant not in this draw");
    const names = groupNamesOf(ev.groupCount ?? 2, formatOptionsOf(ev.formatOptions));
    if (!names.includes(edit.move.group)) throw new ApiError(400, "Unknown group", { group: "Unknown" });
    summary = `${e.name} moved from group ${e.group} to group ${edit.move.group}`;
    entrants = entrants.map((x) => (x.key === e.key ? { ...x, group: edit.move!.group } : x));
  } else if (edit.order) {
    const keys = new Set(entrants.map((e) => e.key));
    if (edit.order.length !== keys.size || edit.order.some((k) => !keys.has(k)) || new Set(edit.order).size !== edit.order.length) throw new ApiError(400, "List every entrant of the draw exactly once.");
    const idx = new Map(edit.order.map((k, i) => [k, i]));
    entrants = [...entrants].sort((a, b) => idx.get(a.key)! - idx.get(b.key)!);
    summary = "Draw order set by hand";
  } else throw new ApiError(400, "Nothing to change");
  // Rebuild from the draw's own entrants (still the same people; readiness isn't re-run for an edit).
  const byDiv = new Map<string, ReadyEntrant[]>();
  for (const e of entrants) byDiv.set(e.division ?? "", [...(byDiv.get(e.division ?? "") ?? []), { teamId: e.key.startsWith("t:") ? e.key.slice(2) : null, studentId: e.key.startsWith("s:") ? e.key.slice(2) : null, name: e.name, institution: e.institution, division: e.division, seed: e.seed, key: e.key, overridden: !!e.overridden }]);
  const manualGroups = ev.format === "GROUPS_KNOCKOUT" ? entrants.reduce<Record<string, string[]>>((acc, e) => { if (e.group) (acc[e.group] ??= []).push(e.key); return acc; }, {}) : null;
  const built = buildPlan(ev, byDiv, (edit.order ? "MANUAL" : d.method) as DrawMethod, manualGroups);
  await prisma.match.deleteMany({ where: { eventId: d.eventId } });
  await prisma.heat.deleteMany({ where: { eventId: d.eventId } });
  await createPlanned(d.eventId, built.planned, ev.venue, { drawId: d.id, createdById: actor.id });
  for (const h of built.heats) await prisma.heat.create({ data: { eventId: d.eventId, drawId: d.id, division: h.division, number: h.number, roundLabel: h.division ? `Heats · ${h.division}` : "Heats", lanes: { create: h.lanes.map((l) => ({ lane: l.lane, studentId: l.e.studentId, teamId: l.e.teamId, name: l.e.name })) } } });
  if (ev.sport.isTeam) for (const e of built.entrants) if (e.key.startsWith("t:")) await prisma.team.update({ where: { id: e.key.slice(2) }, data: { group: e.group } });
  const config = { ...p.config, manualGroups, manualOrder: edit.order ?? p.config.manualOrder ?? null };
  await prisma.draw.update({ where: { id: d.id }, data: { status: "DRAFT", approvedAt: null, approvedById: null, entrants: JSON.stringify(built.entrants), notes: JSON.stringify(built.notes), config: JSON.stringify(config), ...(edit.order ? { method: "MANUAL" } : {}) } });
  await audit({ actor, action: "DRAW_CHANGED", entityType: "Draw", entityId: d.id, summary: `Draw v${d.version} (${ev.name}): ${summary}${d.status === "APPROVED" ? " — approval cleared, needs approving again" : ""}${reason ? `. Reason: ${reason}` : ""}`, ip });
}

/** DRAFT → APPROVED (tournament administrator). */
export async function approveDraw(drawId: string, actor: StaffActor, ip: string | null, eventId?: string) {
  const d = await loadDraw(drawId, eventId);
  if (d.status !== "DRAFT") throw new ApiError(409, `Only a draft draw can be approved (this one is ${DRAW_STATUS_LABEL[d.status].toLowerCase()}).`);
  const n = await prisma.match.count({ where: { drawId } }) + (await prisma.heat.count({ where: { drawId } }));
  if (!n) throw new ApiError(409, "This draw has no fixtures.");
  await prisma.draw.update({ where: { id: d.id }, data: { status: "APPROVED", approvedAt: new Date(), approvedById: actor.id } });
  await audit({ actor, action: "DRAW_APPROVED", entityType: "Draw", entityId: d.id, summary: `Draw v${d.version} approved: ${d.event.sport.name} · ${d.event.name}`, ip });
}

/** APPROVED → LOCKED: no more edits or redraws until a tournament administrator unlocks it. */
export async function lockDraw(drawId: string, actor: StaffActor, ip: string | null, eventId?: string) {
  const d = await loadDraw(drawId, eventId);
  if (d.status !== "APPROVED") throw new ApiError(409, d.status === "DRAFT" ? "Approve the draw before locking it." : `This draw is ${DRAW_STATUS_LABEL[d.status].toLowerCase()}.`);
  await prisma.draw.update({ where: { id: d.id }, data: { status: "LOCKED", lockedAt: new Date(), lockedById: actor.id } });
  await audit({ actor, action: "DRAW_LOCKED", entityType: "Draw", entityId: d.id, summary: `Draw v${d.version} locked: ${d.event.sport.name} · ${d.event.name}`, ip });
}

/** LOCKED → APPROVED, with a reason. A published draw can't be unlocked: it can only be replaced (with history). */
export async function unlockDraw(drawId: string, reason: string, actor: StaffActor, ip: string | null, eventId?: string) {
  const d = await loadDraw(drawId, eventId);
  if (d.status !== "LOCKED") throw new ApiError(409, d.status === "PUBLISHED" ? "A published draw can't be unlocked. Redraw it instead (the published version is kept)." : "Only a locked draw can be unlocked.");
  if (reason.trim().length < 10) throw new ApiError(400, "Explain why the draw is being unlocked (at least 10 characters).", { reason: "At least 10 characters" });
  await prisma.draw.update({ where: { id: d.id }, data: { status: "APPROVED", lockedAt: null, lockedById: null } });
  await audit({ actor, action: "DRAW_UNLOCKED", entityType: "Draw", entityId: d.id, summary: `Draw v${d.version} unlocked: ${d.event.name}. Reason: ${reason.trim()}`, ip });
}

/**
 * Publishes an approved or locked draw: its fixtures (and any unpublished later-stage fixtures of a published draw)
 * become visible to the public, teams and athletes, and each affected entrant is told once.
 */
export async function publishDraw(drawId: string, actor: StaffActor, ip: string | null, eventId?: string) {
  const d = await loadDraw(drawId, eventId);
  if (!["APPROVED", "LOCKED", "PUBLISHED"].includes(d.status)) throw new ApiError(409, d.status === "DRAFT" ? "The draw must be approved by a tournament administrator before it is published." : "This draw has been replaced.");
  const now = new Date();
  const pending = await prisma.match.findMany({ where: { drawId, publishedAt: null }, select: { id: true } });
  const pendingHeats = await prisma.heat.findMany({ where: { drawId, publishedAt: null }, select: { id: true } });
  if (d.status === "PUBLISHED" && !pending.length && !pendingHeats.length) throw new ApiError(409, "Everything in this draw is already published.");
  await prisma.match.updateMany({ where: { id: { in: pending.map((m) => m.id) } }, data: { publishedAt: now, publishedById: actor.id } });
  await prisma.heat.updateMany({ where: { id: { in: pendingHeats.map((h) => h.id) } }, data: { publishedAt: now } });
  const first = d.status !== "PUBLISHED";
  await prisma.draw.update({ where: { id: d.id }, data: { status: "PUBLISHED", ...(first ? { publishedAt: now, publishedById: actor.id, lockedAt: d.lockedAt ?? now, lockedById: d.lockedById ?? actor.id } : {}) } });
  const affected = await affectedOf({ matchIds: pending.map((m) => m.id), heatIds: pendingHeats.map((h) => h.id) });
  const sent = await tellAffected(affected, { title: `Fixtures published: ${d.event.sport.name} · ${d.event.name}`, body: first ? "Your fixtures for this event are now published. Check the day, time and venue in your portal." : "New fixtures for the next stage are published.", tournamentId: d.event.tournamentId });
  await audit({ actor, action: "DRAW_PUBLISHED", entityType: "Draw", entityId: d.id, summary: `${first ? "Draw" : "Next-stage fixtures of draw"} v${d.version} published: ${d.event.sport.name} · ${d.event.name} (${pending.length} fixtures${pendingHeats.length ? `, ${pendingHeats.length} heats` : ""}; ${sent} people told)`, ip });
  return { published: pending.length + pendingHeats.length, notified: sent };
}

// ---------------------------------------------------------------- who is affected

export type Affected = { students: Set<string>; managers: Set<string> };

/** Athletes (individual entrants and team members) and team managers in the given fixtures. */
export async function affectedOf(where: { matchIds?: string[]; heatIds?: string[] }): Promise<Affected> {
  const out: Affected = { students: new Set(), managers: new Set() };
  const teamIds = new Set<string>();
  if (where.matchIds?.length) {
    const ms = await prisma.match.findMany({ where: { id: { in: where.matchIds }, bye: false }, select: { homeTeamId: true, awayTeamId: true, homeStudentId: true, awayStudentId: true } });
    for (const m of ms) {
      for (const s of [m.homeStudentId, m.awayStudentId]) if (s) out.students.add(s);
      for (const t of [m.homeTeamId, m.awayTeamId]) if (t) teamIds.add(t);
    }
  }
  if (where.heatIds?.length) {
    const lanes = await prisma.heatLane.findMany({ where: { heatId: { in: where.heatIds } }, select: { studentId: true, teamId: true } });
    for (const l of lanes) { if (l.studentId) out.students.add(l.studentId); if (l.teamId) teamIds.add(l.teamId); }
  }
  if (teamIds.size) {
    const teams = await prisma.team.findMany({ where: { id: { in: [...teamIds] } }, select: { managerId: true, members: { select: { studentId: true } } } });
    for (const t of teams) { if (t.managerId) out.managers.add(t.managerId); for (const m of t.members) out.students.add(m.studentId); }
  }
  return out;
}
async function affectedOfEvent(eventId: string) {
  const [ms, hs] = await Promise.all([prisma.match.findMany({ where: { eventId, publishedAt: { not: null } }, select: { id: true } }), prisma.heat.findMany({ where: { eventId, publishedAt: { not: null } }, select: { id: true } })]);
  return affectedOf({ matchIds: ms.map((m) => m.id), heatIds: hs.map((h) => h.id) });
}

/** One notice per affected person (athletes in their portal/email, team managers in the staff inbox). */
export async function tellAffected(a: Affected, m: { title: string; body: string; tournamentId?: string | null; link?: string; matchId?: string | null }) {
  for (const s of a.students) await notifyStudent(s, "SCHEDULE_CHANGE", { title: m.title, body: m.body, link: m.link ?? "/status", tournamentId: m.tournamentId ?? null, matchId: m.matchId ?? null });
  if (a.managers.size) await notifyStaff(a.managers, { kind: "FIXTURES", title: m.title, body: m.body, link: "/portal/fixtures", tournamentId: m.tournamentId ?? null });
  return a.students.size + a.managers.size;
}

/** Unresolved ties at the qualification boundaries of a finished group stage (empty if none or not finished). */
export async function unresolvedTies(eventId: string) {
  const ev = await prisma.event.findUnique({ where: { id: eventId } });
  if (!ev || ev.format !== "GROUPS_KNOCKOUT") return [];
  const { matchesFor, groupQualifiers } = await import("./competition");
  const { countsInStandings } = await import("./result-status");
  const ms = (await matchesFor(eventId)).filter((m) => m.group);
  if (!ms.length || ms.some((m) => !m.bye && !countsInStandings(m) && m.status !== "CANCELLED")) return [];
  return groupQualifiers(ms, ev, formatOptionsOf(ev.formatOptions).bestThirdPlaces ?? 0).ties;
}

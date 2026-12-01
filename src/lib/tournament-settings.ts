// Tournament settings & rules (Part 4): sections, governing bodies, rulebooks, written rules, eligibility criteria,
// document requirements, deadlines, co-hosts and event configuration. Every change is permission-checked for THIS
// tournament, validated, recorded (TournamentActivity), and marks the settings as having unpublished changes.
// Nothing here invents rules: a governing body (AIU or any other) implies no requirement by itself.
// (Relative imports only.)
import { createHash } from "node:crypto";
import { z } from "zod";
import { prisma } from "./prisma";
import { ApiError } from "./api";
import { audit, type Actor } from "./audit";
import { can, isGlobalAdmin, type Permission } from "./permissions";
import { DOC_TYPES } from "./constants";
import { EXTERNAL_SCOPES, TOURNAMENT_SCOPES } from "./tournaments";
import { fromLegacyStatus, phaseOf } from "./tournament-lifecycle";
import { logActivity, parseLocalInZone } from "./tournament-workflows";

export type StaffActor = Extract<Actor, { type: "STAFF" }>;

// ---------------------------------------------------------------- lists (extend here)
const L = <T extends string>(o: Record<T, string>) => o;
export const GOVERNING_BODY_TYPES = L({ UNIVERSITY_AUTHORITY: "University-level authority", NATIONAL_FEDERATION: "National sports federation", STATE_ASSOCIATION: "State sports association", INTERNATIONAL_FEDERATION: "International federation", ORGANISER: "Tournament organiser", OTHER: "Other" });
export const GOVERNING_ROLES = L({ PRIMARY: "Governing body", SANCTIONING: "Sanctioning body", CO_GOVERNING: "Co-governing", RULES_SOURCE: "Rules source only" });
export const RULEBOOK_STATUSES = L({ DRAFT: "Draft", UPLOADED: "Uploaded", UNDER_REVIEW: "Under review", VERIFIED: "Verified", APPROVED: "Approved for tournament use", SUPERSEDED: "Superseded", ARCHIVED: "Archived" });
export const RULEBOOK_DOC_TYPES = L({ OFFICIAL_RULEBOOK: "Official rulebook", REGULATIONS: "Regulations", CIRCULAR: "Circular / notice", ORGANISER_RULES: "Organiser's rules", OTHER: "Other" });
export const RULE_CATEGORIES = L({ COMPETITION: "Competition", PARTICIPATION: "Participation", ELIGIBILITY: "Eligibility", REGISTRATION: "Registration", TEAM_COMPOSITION: "Team composition", SUBSTITUTION: "Substitution", MATCH: "Match", SCORING: "Scoring", DISQUALIFICATION: "Disqualification", CONDUCT: "Conduct", PROTEST: "Protest / appeal", MEDICAL: "Medical / safety", OTHER: "Other" });
export const CRITERION_CATEGORIES = L({ STUDENT_STATUS: "Student status", AGE: "Age", ACADEMIC: "Academic", INSTITUTION: "Institution", PARTICIPATION: "Participation", PHYSICAL: "Physical category", IDENTITY: "Identity", OTHER: "Other" });
/** How a criterion is checked: the first three are evaluated by the platform from the athlete's record. */
export const CRITERION_KINDS = L({ AGE_RANGE: "Age on a cut-off date (checked automatically)", PROFILE_FIELD: "An ID / number on the athlete's profile (checked automatically)", INSTITUTION_VERIFIED: "Athlete's institution is verified in the registry (checked automatically)", MANUAL: "Checked by a person (evidence / confirmation)" });
/** Identifiers an athlete profile can hold; criteria may require one (e.g. a governing body's student ID, if its rules say so). */
export const PROFILE_FIELDS = L({ aiuStudentId: "AIU Student ID", nsrsId: "NSRS ID", apaarId: "APAAR ID", prn: "University PRN" });
export const VALIDATION_METHODS = L({ AUTOMATIC: "Automatic", DOCUMENT_CHECK: "Document check", OFFICIAL_CHECK: "Checked by an official", INSTITUTION_CONFIRMATION: "Institution confirmation", SELF_DECLARATION: "Self-declaration" });
export const VERIFIERS = L({ VERIFICATION_OFFICER: "Verification officer", INSTITUTION_REPRESENTATIVE: "Institution representative", ORGANISER: "Organiser", MEDICAL: "Medical staff" });
export const PARTICIPANT_CATEGORIES = L({ ALL: "All participants", HOST_STUDENTS: "Host-university students", EXTERNAL_STUDENTS: "Students of other institutions", INTERNATIONAL: "International students" });
export const FAILURE_HANDLING = L({ BLOCK: "Not eligible (blocks the entry)", FLAG: "Flag for review", WARN: "Warning only" });
export const REQUIREMENT_KINDS = L({ DOCUMENT: "Document", DECLARATION: "Declaration", CONSENT: "Consent", FORM: "Form" });
export const DEADLINE_KINDS = L({ INVITATION: "Institution invitation response", DELEGATION: "Delegation submission", LATE_REGISTRATION: "Late registration", DOCUMENTS: "Document submission", TEAM_SUBMISSION: "Team submission", SQUAD_FINAL: "Squad finalisation", REPLACEMENT: "Replacements", CAPTAIN_SELECTION: "Captain selection", MATCH_LINEUP: "Match-day lineup (used by match operations)", APPEAL: "Appeals", CUSTOM: "Other" });
/** Expected order of deadlines (earlier first); APPEAL and CUSTOM are not ordered. */
const DEADLINE_ORDER = ["INVITATION", "DELEGATION", "DOCUMENTS", "TEAM_SUBMISSION", "SQUAD_FINAL", "REPLACEMENT"];
export const REGISTRATION_MODES = L({ INDIVIDUAL: "Individual registration", TEAM: "Team registration", DELEGATION: "Through institution delegations", INVITATION: "Invited institutions only", OPEN: "Open (public) registration" });
export const COMPETITION_FORMATS = L({ KNOCKOUT: "Knockout", ROUND_ROBIN: "Round robin", LEAGUE: "League", GROUP_STAGE: "Group stage", GROUPS_KNOCKOUT: "Groups, then knockout", BEST_OF: "Best-of series", POINTS: "Points-based", TIME: "Time-based", DISTANCE: "Distance-based", JUDGED: "Judge-based", CUSTOM: "Custom" });
export const APPROVAL_STEPS = L({ DOCUMENTS: "Document review", INSTITUTION: "Institution confirmation", ELIGIBILITY: "Eligibility verification (athlete profile verified)", ORGANISER: "Organiser approval" });
export const WAITLIST_PROMOTION = L({ MANUAL: "An organiser promotes from the waitlist", AUTO_IN_ORDER: "Automatically, in waitlist order, when a place frees" });
export const WITHDRAWAL_RULES = L({ ALLOWED: "Applicants may withdraw at any time", BEFORE_APPROVAL: "Only before approval", NEEDS_APPROVAL: "Withdrawal needs an organiser's approval", NOT_ALLOWED: "Applicants can't withdraw (ask the organiser)" });
export const INSTITUTION_CONFIRMATION = L({ REQUIRED: "Mandatory", OPTIONAL: "Optional (shown, doesn't block)", NOT_REQUIRED: "Not required" });
export const INSTITUTION_TYPES_ALLOWED = L({ UNIVERSITY: "Universities", COLLEGE: "Colleges", INSTITUTE: "Institutes", SCHOOL: "Schools", OTHER: "Other institutions" });
const keys = <T extends Record<string, string>>(o: T) => Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];

// ---------------------------------------------------------------- section schemas
const optStr = (max = 300) => z.string().trim().max(max).optional().nullable().transform((v) => v || null);
const optInt = (min: number, max: number) => z.union([z.literal(""), z.null(), z.coerce.number().int().min(min).max(max)]).optional().transform((v) => (v === "" || v === undefined ? null : v));
export const SECTION_SCHEMAS = {
  participation: z.object({
    customScopeLabel: optStr(80),
    eligibleInstitutionTypes: z.array(z.enum(keys(INSTITUTION_TYPES_ALLOWED))).max(10).default([]),
    allowedInstitutionIds: z.array(z.string().max(64)).max(500).default([]),
    invitationRequired: z.boolean().default(false),
    publicRegistration: z.boolean().default(false),
    institutionApprovalRequired: z.boolean().default(false),
    delegationRequired: z.boolean().default(false),
    separateWorkflows: z.boolean().default(false),
    notes: optStr(2000),
  }),
  host: z.object({
    organiserName: optStr(120), organiserEmail: optStr(160), organiserPhone: optStr(30),
    sportsDeptContactName: optStr(120), sportsDeptContactEmail: optStr(160), sportsDeptContactPhone: optStr(30), hostNotes: optStr(2000),
  }),
  registration: z.object({
    modes: z.array(z.enum(keys(REGISTRATION_MODES))).max(5).default([]),
    lateRegistrationAllowed: z.boolean().default(false),
    lateRegistrationDeadline: optStr(20), // local "YYYY-MM-DDTHH:mm" in the tournament zone
    registrationCapacity: optInt(1, 100000), participantCapacity: optInt(1, 100000), teamCapacity: optInt(1, 10000), institutionCapacity: optInt(1, 10000),
    waitlistEnabled: z.boolean().default(false),
    paymentRequired: z.boolean().default(false), // configuration only: no payment integration exists
    notes: optStr(2000),
    // Part 5: how registrations are reviewed and limited. Empty / unset keeps the behaviour tournaments had before.
    /** Ordered review steps a registration must pass before approval. Empty = the tournament's earlier behaviour. */
    approvalSteps: z.array(z.enum(keys(APPROVAL_STEPS))).max(4).default([]),
    perInstitutionParticipants: optInt(1, 10000), perInstitutionTeams: optInt(1, 1000), maxEventsPerParticipant: optInt(1, 50),
    /** MANUAL: an organiser promotes waitlisted registrations. AUTO_IN_ORDER: the first in line moves up when a place frees. */
    waitlistPromotion: z.enum(keys(WAITLIST_PROMOTION)).default("MANUAL"),
    waitlistExpiryDays: optInt(1, 365),
    withdrawal: z.enum(keys(WITHDRAWAL_RULES)).default("ALLOWED"),
    correctionDays: optInt(1, 60),
    // Part 6: verification. Unset institution confirmation = required exactly when "Institution confirmation" is a review step.
    institutionConfirmation: z.enum(keys(INSTITUTION_CONFIRMATION)).optional().nullable(),
    appealsEnabled: z.boolean().default(false),
    appealDays: optInt(1, 60),
  }),
  teams: z.object({
    minTeamSize: optInt(1, 200), maxTeamSize: optInt(1, 200), starters: optInt(1, 100), substitutes: optInt(0, 100), squadSize: optInt(1, 300),
    managerRequired: z.boolean().default(false), captainRequired: z.boolean().default(false),
    sameInstitution: z.boolean().default(true),
    compositionRules: optStr(3000), replacementRules: optStr(3000), substitutionRules: optStr(3000),
    // Part 7: squad rules. Nothing set = not configured (the squad screens say so; nothing is invented).
    minStarters: optInt(1, 100), maxStarters: optInt(1, 100), maxReserves: optInt(0, 100), matchSheetMax: optInt(1, 300),
    viceCaptainRequired: z.boolean().default(false),
    positions: optStr(500), // allowed positions, comma-separated (e.g. "Goalkeeper, Defender")
    mandatoryPositions: optStr(500), // positions that must be filled, comma-separated
    minPerGender: optInt(1, 100), // mixed events: at least this many players of each gender
    replacementLimit: optInt(0, 100),
    replacementsAfterLock: z.boolean().default(true),
    changesAfterApproval: z.enum(["NONE", "REOPEN"]).default("NONE"),
    multipleTeamsPerEvent: z.boolean().default(false), // may a player be in two teams of the same event?
    overridesAllowed: z.boolean().default(false), // may an authorised organiser approve a squad that breaks a rule (with a reason)?
  }),
  competition: z.object({
    format: z.enum(keys(COMPETITION_FORMATS)).optional().nullable(),
    customFormat: optStr(200),
    bestOf: optInt(1, 99), groups: optInt(1, 64), qualifiersPerGroup: optInt(1, 32),
    /** When no official rulebook is available for a linked governing body, the organiser must say so and why. */
    rulebookUnavailableReason: optStr(1000),
    notes: optStr(2000),
  }),
} as const;
export type Section = keyof typeof SECTION_SCHEMAS;
export const SECTIONS = Object.keys(SECTION_SCHEMAS) as Section[];
const SECTION_PERM: Record<Section, Permission> = { participation: "tournament_settings.update", host: "tournament_settings.update", registration: "tournament_settings.manage_registration", teams: "tournament_settings.manage_team_rules", competition: "tournament_settings.update" };

// ---------------------------------------------------------------- helpers
async function deny(actor: StaffActor, perm: string, tournamentId: string | undefined, ip: string | null): Promise<never> {
  await audit({ actor, action: "ACCESS_DENIED", outcome: "DENIED", entityType: "TournamentSettings", entityId: tournamentId, summary: `Access denied: ${perm}`, details: { permission: perm }, ip }).catch(() => {});
  throw new ApiError(403, "You do not have permission to do this.");
}
/** Loads the tournament for an edit: permission for THIS tournament, not closed, settings not waiting for approval. */
export async function editable(tournamentId: string, perm: Permission, actor: StaffActor, ip: string | null) {
  const t = await prisma.tournament.findUnique({ where: { id: tournamentId } });
  if (!t || !(await can(actor, "tournament_settings.view", { tournamentId }))) throw new ApiError(404, "Tournament not found.");
  if (!(await can(actor, perm, { tournamentId }))) await deny(actor, perm, tournamentId, ip);
  const phase = phaseOf(fromLegacyStatus(t.status, t.registrationClosesAt));
  if (["COMPLETED", "CANCELLED", "ARCHIVED"].includes(phase)) throw new ApiError(409, "The tournament is closed; its settings are kept as they were.");
  const s = await ensureSettings(tournamentId);
  if (s.state === "PENDING_APPROVAL") throw new ApiError(409, "The settings are waiting for approval. Withdraw the submission (or wait for the decision) before changing them.");
  return { t, s };
}
export async function ensureSettings(tournamentId: string) {
  return prisma.tournamentSettings.upsert({ where: { tournamentId }, create: { tournamentId }, update: {} });
}
/** Any change makes the draft differ from the published version (and invalidates an approval). */
async function touched(tournamentId: string) {
  await prisma.tournamentSettings.update({ where: { tournamentId }, data: { state: "DRAFT" } });
}
async function record(tournamentId: string, action: string, field: string | null, oldValue: unknown, newValue: unknown, actor: StaffActor, reason?: string | null) {
  await logActivity(tournamentId, { category: "SETTINGS", action, field: field ?? undefined, oldValue, newValue, reason }, actor);
  await touched(tournamentId);
}
/** Records a settings change on the timeline and returns the settings to draft (used by the registration form builder). */
export const recordSettingChange = record;
export function readSection<S extends Section>(settings: { [K in Section]: string }, section: S): z.infer<(typeof SECTION_SCHEMAS)[S]> {
  try {
    return SECTION_SCHEMAS[section].parse(JSON.parse(settings[section] || "{}")) as z.infer<(typeof SECTION_SCHEMAS)[S]>;
  } catch {
    return SECTION_SCHEMAS[section].parse({}) as z.infer<(typeof SECTION_SCHEMAS)[S]>;
  }
}
async function eventOrSportOfTournament(tournamentId: string, eventId?: string | null, sportId?: string | null) {
  if (eventId && !(await prisma.event.findFirst({ where: { id: eventId, tournamentId }, select: { id: true } }))) throw new ApiError(400, "That event isn't in this tournament.", { eventId: "Not in this tournament" });
  if (sportId) {
    const inT = await prisma.tournamentSport.findFirst({ where: { tournamentId, sportId } }) || (await prisma.event.findFirst({ where: { tournamentId, sportId }, select: { id: true } }));
    if (!inT) throw new ApiError(400, "That sport isn't part of this tournament.", { sportId: "Not in this tournament" });
  }
}

// ---------------------------------------------------------------- sections
/** Validates a section against the schema and against the tournament (scope, dates). */
export async function saveSection(tournamentId: string, section: Section, raw: unknown, actor: StaffActor, ip: string | null) {
  if (!SECTION_SCHEMAS[section]) throw new ApiError(400, "Unknown settings section.");
  const { t, s } = await editable(tournamentId, SECTION_PERM[section], actor, ip);
  const parsed = SECTION_SCHEMAS[section].safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new ApiError(400, `${issue?.path.join(".") || section}: ${issue?.message ?? "invalid"}`, { [String(issue?.path[0] ?? section)]: issue?.message ?? "Invalid" });
  }
  const v = parsed.data as Record<string, unknown>;
  const internal = !(EXTERNAL_SCOPES as readonly string[]).includes(t.scope);
  if (section === "participation") {
    if (internal && (v.invitationRequired || v.delegationRequired || v.institutionApprovalRequired || (v.allowedInstitutionIds as string[]).length || (v.eligibleInstitutionTypes as string[]).length)) {
      throw new ApiError(409, "This tournament is MIT-WPU internal, so other institutions can't take part. Change the participation scope first.", { scope: "Internal" });
    }
    if (t.scope === "INVITATIONAL") v.invitationRequired = true;
    if (t.scope === "OTHER" && !v.customScopeLabel) throw new ApiError(400, "Describe the participation scope.", { customScopeLabel: "Required for “Other”" });
    const ids = v.allowedInstitutionIds as string[];
    if (ids.length && (await prisma.institution.count({ where: { id: { in: ids }, status: { notIn: ["MERGED", "ARCHIVED", "REJECTED"] } } })) !== new Set(ids).size) throw new ApiError(400, "Choose institutions from the registry.", { allowedInstitutionIds: "Unknown institution" });
  }
  if (section === "host") for (const k of ["organiserEmail", "sportsDeptContactEmail"]) if (v[k] && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(v[k]))) throw new ApiError(400, "Enter a valid email.", { [k]: "Invalid email" });
  if (section === "registration") {
    const modes = v.modes as string[];
    if (internal && modes.some((m) => m === "DELEGATION" || m === "INVITATION")) throw new ApiError(409, "MIT-WPU internal tournaments can't use delegations or invitations.", { modes: "Internal tournament" });
    if (modes.includes("OPEN") && modes.includes("INVITATION")) throw new ApiError(400, "Registration can't be both open and invitation-only.", { modes: "Conflicting modes" });
    if (v.lateRegistrationAllowed) {
      const late = parseLocalInZone(v.lateRegistrationDeadline as string | null, t.timezone, "lateRegistrationDeadline");
      if (!late) throw new ApiError(400, "Set the late-registration deadline.", { lateRegistrationDeadline: "Required" });
      if (t.registrationClosesAt && late <= t.registrationClosesAt) throw new ApiError(400, "Late registration must end after the normal deadline.", { lateRegistrationDeadline: "Before the normal deadline" });
      if (t.endDate && late > parseLocalInZone(`${t.endDate}T23:59`, t.timezone)!) throw new ApiError(400, "Late registration can't end after the tournament.", { lateRegistrationDeadline: "After the tournament" });
    } else v.lateRegistrationDeadline = null;
    const steps = v.approvalSteps as string[];
    if (new Set(steps).size !== steps.length) throw new ApiError(400, "Each review step can appear only once.", { approvalSteps: "Duplicate step" });
    if (internal && steps.includes("INSTITUTION")) throw new ApiError(409, "Internal tournaments have no institution confirmation step.", { approvalSteps: "Internal tournament" });
    if (internal && v.institutionConfirmation === "REQUIRED") throw new ApiError(409, "Internal tournaments have no institution confirmation.", { institutionConfirmation: "Internal tournament" });
    if (v.waitlistPromotion === "AUTO_IN_ORDER" && !v.waitlistEnabled) throw new ApiError(400, "Turn the waitlist on before choosing automatic promotion.", { waitlistPromotion: "Waitlist is off" });
  }
  if (section === "teams") {
    const n = (k: string) => v[k] as number | null;
    if (n("minTeamSize") && n("maxTeamSize") && n("minTeamSize")! > n("maxTeamSize")!) throw new ApiError(400, "The minimum team size can't be above the maximum.", { minTeamSize: "Above the maximum" });
    if (n("starters") && n("maxTeamSize") && n("starters")! > n("maxTeamSize")!) throw new ApiError(400, "Starting players can't exceed the maximum team size.", { starters: "Too many" });
    if (n("squadSize") && n("starters") && n("squadSize")! < n("starters")! + (n("substitutes") ?? 0)) throw new ApiError(400, "The squad must hold the starters plus substitutes.", { squadSize: "Too small" });
    if (n("minStarters") && n("maxStarters") && n("minStarters")! > n("maxStarters")!) throw new ApiError(400, "The minimum lineup can't be above the maximum.", { minStarters: "Above the maximum" });
    const list = (k: string) => String(v[k] ?? "").split(",").map((x) => x.trim()).filter(Boolean);
    if (list("mandatoryPositions").some((p) => list("positions").length && !list("positions").includes(p))) throw new ApiError(400, "Mandatory positions must be among the allowed positions.", { mandatoryPositions: "Not an allowed position" });
  }
  if (section === "competition" && v.format === "CUSTOM" && !v.customFormat) throw new ApiError(400, "Describe the custom format.", { customFormat: "Required" });
  const old = readSection(s, section) as Record<string, unknown>;
  const changed = Object.keys(v).filter((k) => JSON.stringify(old[k] ?? null) !== JSON.stringify(v[k] ?? null));
  if (!changed.length) return { changed };
  await prisma.tournamentSettings.update({ where: { tournamentId }, data: { [section]: JSON.stringify(v) } });
  for (const k of changed) await record(tournamentId, `Settings: ${section}`, `${section}.${k}`, old[k] ?? null, v[k] ?? null, actor);
  return { changed };
}

// ---------------------------------------------------------------- co-hosts / organising institutions
export async function setInstitutionRole(tournamentId: string, institutionId: string, role: "CO_HOST" | "ORGANISING", add: boolean, actor: StaffActor, ip: string | null) {
  await editable(tournamentId, "tournament_settings.update", actor, ip);
  const inst = await prisma.institution.findUnique({ where: { id: institutionId }, select: { officialName: true, status: true } });
  if (!inst || ["MERGED", "ARCHIVED", "REJECTED"].includes(inst.status)) throw new ApiError(400, "Choose an institution from the registry.", { institutionId: "Not available" });
  if (add) await prisma.tournamentInstitutionRole.upsert({ where: { tournamentId_institutionId_role: { tournamentId, institutionId, role } }, create: { tournamentId, institutionId, role }, update: {} });
  else await prisma.tournamentInstitutionRole.deleteMany({ where: { tournamentId, institutionId, role } }); // a link, not a record: history is in the activity log
  await record(tournamentId, add ? `${role === "CO_HOST" ? "Co-host" : "Organising institution"} added` : `${role === "CO_HOST" ? "Co-host" : "Organising institution"} removed`, role, add ? null : inst.officialName, add ? inst.officialName : null, actor);
}

// ---------------------------------------------------------------- governing bodies
export type GoverningBodyInput = { name: string; shortName?: string | null; orgType: string; website?: string | null; contactEmail?: string | null; contactPhone?: string | null; reference?: string | null; notes?: string | null };
function checkGb(i: GoverningBodyInput) {
  if (!i.name || i.name.trim().length < 2) throw new ApiError(400, "Enter the name.", { name: "Required" });
  if (!(i.orgType in GOVERNING_BODY_TYPES)) throw new ApiError(400, "Choose the type of organisation.", { orgType: "Required" });
  if (i.website && !/^https?:\/\/\S+\.\S+/.test(i.website)) throw new ApiError(400, "Website must start with http(s)://", { website: "Invalid" });
  if (i.contactEmail && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(i.contactEmail)) throw new ApiError(400, "Enter a valid email.", { contactEmail: "Invalid" });
}
const clean = <T extends Record<string, unknown>>(o: T) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === "string" ? v.trim() || null : v])) as T;
/** Catalogue entry. Platform administrators (or anyone with the rulebook-library permission). */
export async function saveGoverningBody(id: string | null, input: GoverningBodyInput, actor: StaffActor, ip: string | null) {
  if (!(await can(actor, "tournament_settings.manage_rulebooks"))) await deny(actor, "tournament_settings.manage_rulebooks", undefined, ip);
  checkGb(input);
  const data = clean({ ...input, name: input.name.trim() });
  const dup = await prisma.governingBody.findFirst({ where: { name: data.name, ...(id ? { id: { not: id } } : {}) } });
  if (dup) throw new ApiError(409, "A governing body with this name already exists.", { name: "Already exists" });
  const gb = id ? await prisma.governingBody.update({ where: { id }, data }) : await prisma.governingBody.create({ data: { ...data, createdById: actor.id } as never });
  await audit({ actor, action: "SETTINGS_CHANGED", entityType: "GoverningBody", entityId: gb.id, summary: `Governing body ${id ? "updated" : "added"}: ${gb.name}`, ip });
  return gb;
}

export async function linkGoverningBody(tournamentId: string, governingBodyId: string, input: { role: string; reference?: string | null; notes?: string | null }, link: boolean, actor: StaffActor, ip: string | null) {
  await editable(tournamentId, "tournament_settings.update", actor, ip);
  const gb = await prisma.governingBody.findUnique({ where: { id: governingBodyId } });
  if (!gb || !gb.active) throw new ApiError(400, "Choose a governing body from the list.", { governingBodyId: "Not available" });
  if (link) {
    if (!(input.role in GOVERNING_ROLES)) throw new ApiError(400, "Choose the role.", { role: "Required" });
    await prisma.tournamentGoverningBody.upsert({ where: { tournamentId_governingBodyId: { tournamentId, governingBodyId } }, create: { tournamentId, governingBodyId, role: input.role, reference: input.reference?.trim() || null, notes: input.notes?.trim() || null }, update: { role: input.role, reference: input.reference?.trim() || null, notes: input.notes?.trim() || null } });
  } else await prisma.tournamentGoverningBody.deleteMany({ where: { tournamentId, governingBodyId } });
  await record(tournamentId, link ? "Governing body linked" : "Governing body removed", "governingBody", link ? null : gb.name, link ? `${gb.name} (${GOVERNING_ROLES[input.role as keyof typeof GOVERNING_ROLES] ?? input.role})` : null, actor);
}

// ---------------------------------------------------------------- rulebook library
export type RulebookInput = { title: string; governingBodyId?: string | null; sportId?: string | null; competitionType?: string | null; edition?: string | null; version: string; effectiveDate?: string | null; expiryDate?: string | null; sourceUrl?: string | null; documentType: string; applicability?: string | null; notes?: string | null };
const FROZEN = ["VERIFIED", "APPROVED", "SUPERSEDED", "ARCHIVED"];
function checkRb(i: RulebookInput) {
  if (!i.title || i.title.trim().length < 3) throw new ApiError(400, "Enter the rulebook's title.", { title: "Required" });
  if (!i.version || !i.version.trim()) throw new ApiError(400, "Enter the version.", { version: "Required" });
  if (!(i.documentType in RULEBOOK_DOC_TYPES)) throw new ApiError(400, "Choose the document type.", { documentType: "Required" });
  for (const k of ["effectiveDate", "expiryDate"] as const) if (i[k] && !/^\d{4}-\d{2}-\d{2}$/.test(i[k]!)) throw new ApiError(400, "Use a date.", { [k]: "Invalid date" });
  if (i.effectiveDate && i.expiryDate && i.expiryDate <= i.effectiveDate) throw new ApiError(400, "The expiry must be after the effective date.", { expiryDate: "Before the effective date" });
  if (i.sourceUrl && !/^https?:\/\/\S+\.\S+/.test(i.sourceUrl)) throw new ApiError(400, "The source must be a web address (http/https).", { sourceUrl: "Invalid" });
}
/**
 * Adds a rulebook (or a new version of one). Platform administrators manage the library; a tournament's organisers may
 * also add one while configuring their tournament (it starts unverified).
 */
export async function createRulebook(input: RulebookInput & { previousVersionId?: string | null; forTournamentId?: string | null }, actor: StaffActor, ip: string | null) {
  const lib = await can(actor, "tournament_settings.manage_rulebooks");
  if (!lib && !(input.forTournamentId && (await can(actor, "tournament_settings.manage_rules", { tournamentId: input.forTournamentId })))) await deny(actor, "tournament_settings.manage_rulebooks", input.forTournamentId ?? undefined, ip);
  checkRb(input);
  if (input.governingBodyId && !(await prisma.governingBody.findUnique({ where: { id: input.governingBodyId } }))) throw new ApiError(400, "Unknown governing body.", { governingBodyId: "Unknown" });
  if (input.previousVersionId) {
    const prev = await prisma.rulebook.findUnique({ where: { id: input.previousVersionId } });
    if (!prev) throw new ApiError(404, "Previous version not found.");
    if (prev.supersededById) throw new ApiError(409, "That version already has a newer version.");
    if (prev.version.trim() === input.version.trim()) throw new ApiError(400, "Give the new version a different version label.", { version: "Same as the previous one" });
  }
  const { forTournamentId: _f, ...data } = input;
  const rb = await prisma.rulebook.create({ data: { ...clean(data), title: input.title.trim(), version: input.version.trim(), status: "DRAFT", uploadedById: actor.id } as never });
  await audit({ actor, action: "SETTINGS_CHANGED", entityType: "Rulebook", entityId: rb.id, summary: `Rulebook added: ${rb.title} v${rb.version}${input.previousVersionId ? " (new version)" : ""}`, ip });
  return rb;
}

export async function updateRulebook(id: string, input: RulebookInput, actor: StaffActor, ip: string | null) {
  const rb = await prisma.rulebook.findUnique({ where: { id } });
  if (!rb) throw new ApiError(404, "Rulebook not found.");
  if (!(await can(actor, "tournament_settings.manage_rulebooks")) && rb.uploadedById !== actor.id) await deny(actor, "tournament_settings.manage_rulebooks", undefined, ip);
  if (FROZEN.includes(rb.status)) throw new ApiError(409, "This version is verified or closed, so it can't be edited. Create a new version instead.");
  checkRb(input);
  await prisma.rulebook.update({ where: { id }, data: { ...clean(input), title: input.title.trim(), version: input.version.trim() } as never });
}

/** Attaches the official document (PDF / image, private storage, fingerprinted). Only while not yet verified. */
export async function uploadRulebookFile(id: string, file: { data: Uint8Array; name: string }, actor: StaffActor, ip: string | null) {
  const rb = await prisma.rulebook.findUnique({ where: { id } });
  if (!rb) throw new ApiError(404, "Rulebook not found.");
  if (!(await can(actor, "tournament_settings.manage_rulebooks")) && rb.uploadedById !== actor.id) await deny(actor, "tournament_settings.manage_rulebooks", undefined, ip);
  if (FROZEN.includes(rb.status)) throw new ApiError(409, "This version is verified or closed; upload the new document as a new version.");
  if (!file.data.length) throw new ApiError(400, "The file is empty.");
  if (file.data.length > 15 * 1024 * 1024) throw new ApiError(413, "The file is larger than 15 MB.");
  const { saveFile, sniffMime, StorageError } = await import("./storage");
  const mime = sniffMime(file.data);
  if (!mime) throw new ApiError(415, "Upload a PDF or an image.");
  let key: string;
  try { key = await saveFile(file.data, mime); } catch (e) { if (e instanceof StorageError) throw new ApiError(503, "File storage is unavailable, so nothing was saved."); throw e; }
  await prisma.rulebook.update({ where: { id }, data: { fileKey: key, fileName: file.name.replace(/[^\w.\- ]/g, "_").slice(0, 100), fileMime: mime, fileSize: file.data.length, fileSha256: createHash("sha256").update(file.data).digest("hex"), status: rb.status === "DRAFT" ? "UPLOADED" : rb.status } });
  await audit({ actor, action: "SETTINGS_CHANGED", entityType: "Rulebook", entityId: id, summary: `Rulebook document uploaded: ${rb.title} v${rb.version}`, ip });
}

const RB_MOVES: Record<string, string[]> = { DRAFT: ["UNDER_REVIEW", "ARCHIVED"], UPLOADED: ["UNDER_REVIEW", "VERIFIED", "ARCHIVED"], UNDER_REVIEW: ["VERIFIED", "UPLOADED", "ARCHIVED"], VERIFIED: ["APPROVED", "ARCHIVED"], APPROVED: ["ARCHIVED"], SUPERSEDED: ["ARCHIVED"], ARCHIVED: [] };
/** Review statuses (library permission). Verifying or approving a new version supersedes the one before it. */
export async function setRulebookStatus(id: string, to: string, notes: string | null, actor: StaffActor, ip: string | null) {
  const rb = await prisma.rulebook.findUnique({ where: { id } });
  if (!rb) throw new ApiError(404, "Rulebook not found.");
  if (to === "UNDER_REVIEW" && rb.uploadedById === actor.id && !(await can(actor, "tournament_settings.manage_rulebooks"))) {
    // the uploader may send their own rulebook for review
  } else if (!(await can(actor, "tournament_settings.manage_rulebooks"))) await deny(actor, "tournament_settings.manage_rulebooks", undefined, ip);
  if (!RB_MOVES[rb.status]?.includes(to)) throw new ApiError(409, `A ${rb.status.toLowerCase().replace("_", " ")} rulebook can't become ${to.toLowerCase().replace("_", " ")}.`);
  if ((to === "VERIFIED" || to === "UNDER_REVIEW") && !rb.fileKey && !rb.sourceUrl) throw new ApiError(409, "Upload the official document or give its source before review.");
  if (to === "VERIFIED" && rb.uploadedById === actor.id && !isGlobalAdmin(actor)) throw new ApiError(403, "Someone other than the uploader must verify it.");
  await prisma.$transaction([
    prisma.rulebook.update({ where: { id }, data: { status: to, ...(to === "VERIFIED" ? { verifiedById: actor.id, verifiedAt: new Date() } : {}), ...(notes ? { notes: [rb.notes, `${new Date().toISOString().slice(0, 10)} ${to}: ${notes}`].filter(Boolean).join("\n") } : {}) } }),
    ...((to === "VERIFIED" || to === "APPROVED") && rb.previousVersionId ? [prisma.rulebook.updateMany({ where: { id: rb.previousVersionId, status: { in: ["VERIFIED", "APPROVED", "UPLOADED", "UNDER_REVIEW"] } }, data: { status: "SUPERSEDED", supersededById: id } })] : []),
  ]);
  await audit({ actor, action: "SETTINGS_CHANGED", entityType: "Rulebook", entityId: id, summary: `Rulebook ${rb.title} v${rb.version}: ${rb.status} → ${to}`, reason: notes, ip });
}

/** Applies a specific rulebook version to a tournament, keeping a snapshot (title, version, edition, file fingerprint). */
export async function attachRulebook(tournamentId: string, rulebookId: string, sportId: string | null, actor: StaffActor, ip: string | null) {
  await editable(tournamentId, "tournament_settings.manage_rules", actor, ip);
  const rb = await prisma.rulebook.findUnique({ where: { id: rulebookId } });
  if (!rb || ["DRAFT", "ARCHIVED"].includes(rb.status)) throw new ApiError(409, "Only uploaded rulebooks can be applied (not drafts or archived ones).");
  if (rb.status === "SUPERSEDED") throw new ApiError(409, "This version was superseded. Apply the current version, or confirm with the governing body which one applies.");
  await eventOrSportOfTournament(tournamentId, null, sportId);
  if (await prisma.tournamentRulebook.findFirst({ where: { tournamentId, rulebookId, detachedAt: null, sportId } })) throw new ApiError(409, "This rulebook is already applied.");
  await prisma.tournamentRulebook.create({ data: { tournamentId, rulebookId, sportId, snapshotTitle: rb.title, snapshotVersion: rb.version, snapshotEdition: rb.edition, snapshotSha256: rb.fileSha256, snapshotStatus: rb.status, attachedById: actor.id } });
  await record(tournamentId, "Rulebook applied", "rulebook", null, `${rb.title} v${rb.version}${rb.edition ? ` (${rb.edition})` : ""} — ${rb.status.toLowerCase()}`, actor);
}
export async function confirmRulebook(tournamentId: string, linkId: string, actor: StaffActor, ip: string | null) {
  await editable(tournamentId, "tournament_settings.manage_rules", actor, ip);
  const l = await prisma.tournamentRulebook.findUnique({ where: { id: linkId } });
  if (!l || l.tournamentId !== tournamentId || l.detachedAt) throw new ApiError(404, "Rulebook link not found.");
  await prisma.tournamentRulebook.update({ where: { id: linkId }, data: { confirmedAt: new Date(), confirmedById: actor.id } });
  await record(tournamentId, "Rulebook confirmed as the applicable version", "rulebook", null, `${l.snapshotTitle} v${l.snapshotVersion}`, actor);
}
export async function detachRulebook(tournamentId: string, linkId: string, reason: string, actor: StaffActor, ip: string | null) {
  await editable(tournamentId, "tournament_settings.manage_rules", actor, ip);
  if (reason.trim().length < 3) throw new ApiError(400, "Give a reason.", { reason: "Required" });
  const l = await prisma.tournamentRulebook.findUnique({ where: { id: linkId } });
  if (!l || l.tournamentId !== tournamentId || l.detachedAt) throw new ApiError(404, "Rulebook link not found.");
  await prisma.tournamentRulebook.update({ where: { id: linkId }, data: { detachedAt: new Date(), detachedReason: reason.trim() } });
  await record(tournamentId, "Rulebook removed", "rulebook", `${l.snapshotTitle} v${l.snapshotVersion}`, null, actor, reason);
}

// ---------------------------------------------------------------- written rules
export type RuleInput = { category: string; title: string; body: string; mandatory?: boolean; published?: boolean; rulebookId?: string | null; rulebookSection?: string | null; sportId?: string | null; eventId?: string | null };
export async function saveRule(tournamentId: string, id: string | null, input: RuleInput, actor: StaffActor, ip: string | null) {
  await editable(tournamentId, "tournament_settings.manage_rules", actor, ip);
  if (!(input.category in RULE_CATEGORIES)) throw new ApiError(400, "Choose the category.", { category: "Required" });
  if (!input.title?.trim()) throw new ApiError(400, "Give the rule a title.", { title: "Required" });
  if (!input.body?.trim()) throw new ApiError(400, "Write the rule.", { body: "Required" });
  await eventOrSportOfTournament(tournamentId, input.eventId, input.sportId);
  if (input.rulebookId && !(await prisma.tournamentRulebook.findFirst({ where: { tournamentId, rulebookId: input.rulebookId, detachedAt: null } }))) throw new ApiError(400, "Apply that rulebook to the tournament first.", { rulebookId: "Not applied" });
  const data = { category: input.category, title: input.title.trim(), body: input.body.trim(), mandatory: !!input.mandatory, published: input.published !== false, rulebookId: input.rulebookId || null, rulebookSection: input.rulebookSection?.trim() || null, sportId: input.sportId || null, eventId: input.eventId || null };
  if (id) {
    const old = await prisma.tournamentRule.findUnique({ where: { id } });
    if (!old || old.tournamentId !== tournamentId || !old.active) throw new ApiError(404, "Rule not found.");
    await prisma.tournamentRule.update({ where: { id }, data });
    await record(tournamentId, "Rule edited", `rule:${old.title}`, { title: old.title, body: old.body, mandatory: old.mandatory }, { title: data.title, body: data.body, mandatory: data.mandatory }, actor);
  } else {
    const max = await prisma.tournamentRule.aggregate({ where: { tournamentId }, _max: { sortOrder: true } });
    await prisma.tournamentRule.create({ data: { ...data, tournamentId, sortOrder: (max._max.sortOrder ?? 0) + 1, createdById: actor.id } });
    await record(tournamentId, "Rule added", `rule:${data.title}`, null, data.title, actor);
  }
}
export async function removeRule(tournamentId: string, id: string, actor: StaffActor, ip: string | null) {
  await editable(tournamentId, "tournament_settings.manage_rules", actor, ip);
  const r = await prisma.tournamentRule.findUnique({ where: { id } });
  if (!r || r.tournamentId !== tournamentId || !r.active) throw new ApiError(404, "Rule not found.");
  await prisma.tournamentRule.update({ where: { id }, data: { active: false } });
  await record(tournamentId, "Rule removed", `rule:${r.title}`, r.title, null, actor);
}
export async function moveRule(tournamentId: string, id: string, dir: "up" | "down", actor: StaffActor, ip: string | null) {
  await editable(tournamentId, "tournament_settings.manage_rules", actor, ip);
  const rules = await prisma.tournamentRule.findMany({ where: { tournamentId, active: true }, orderBy: { sortOrder: "asc" } });
  const i = rules.findIndex((r) => r.id === id);
  const j = dir === "up" ? i - 1 : i + 1;
  if (i < 0) throw new ApiError(404, "Rule not found.");
  if (j < 0 || j >= rules.length) return;
  await prisma.$transaction([prisma.tournamentRule.update({ where: { id: rules[i].id }, data: { sortOrder: rules[j].sortOrder } }), prisma.tournamentRule.update({ where: { id: rules[j].id }, data: { sortOrder: rules[i].sortOrder } })]);
  await touched(tournamentId);
}

// ---------------------------------------------------------------- eligibility criteria
export type CriterionInput = { name: string; description?: string | null; category: string; kind: string; params?: Record<string, unknown>; mandatory?: boolean; validationMethod: string; evidence?: string | null; verifier: string; participantCategory?: string; sportId?: string | null; eventId?: string | null; failureHandling?: string; ruleSource?: string | null; rulebookId?: string | null; notes?: string | null };
/** Validates the parameters of structured criteria. Nothing is assumed: every limit comes from what the organiser enters. */
export function checkCriterionParams(kind: string, params: Record<string, unknown>) {
  if (kind === "AGE_RANGE") {
    const min = params.minAge === "" || params.minAge == null ? null : Number(params.minAge);
    const max = params.maxAge === "" || params.maxAge == null ? null : Number(params.maxAge);
    if (min == null && max == null) throw new ApiError(400, "Enter a minimum or a maximum age (from the applicable rules).", { minAge: "Required" });
    for (const [k, n] of [["minAge", min], ["maxAge", max]] as const) if (n != null && (!Number.isInteger(n) || n < 0 || n > 120)) throw new ApiError(400, "Ages are whole numbers of years.", { [k]: "Invalid" });
    if (min != null && max != null && min > max) throw new ApiError(400, "The minimum age can't be above the maximum.", { minAge: "Above the maximum" });
    const cutoff = String(params.cutoffDate ?? "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(cutoff) || Number.isNaN(new Date(`${cutoff}T00:00:00Z`).getTime()) || new Date(`${cutoff}T00:00:00Z`).toISOString().slice(0, 10) !== cutoff) throw new ApiError(400, "Enter the date on which age is calculated (from the rules).", { cutoffDate: "Invalid date" });
    return { minAge: min, maxAge: max, cutoffDate: cutoff };
  }
  if (kind === "PROFILE_FIELD") {
    if (!(String(params.field) in PROFILE_FIELDS)) throw new ApiError(400, "Choose which ID is required.", { field: "Required" });
    return { field: String(params.field) };
  }
  if (kind === "INSTITUTION_VERIFIED" || kind === "MANUAL") return {};
  throw new ApiError(400, "Choose how the criterion is checked.", { kind: "Required" });
}
export async function saveCriterion(tournamentId: string, id: string | null, input: CriterionInput, actor: StaffActor, ip: string | null) {
  await editable(tournamentId, "tournament_settings.manage_eligibility", actor, ip);
  if (!input.name?.trim()) throw new ApiError(400, "Name the criterion.", { name: "Required" });
  for (const [k, list] of [["category", CRITERION_CATEGORIES], ["kind", CRITERION_KINDS], ["validationMethod", VALIDATION_METHODS], ["verifier", VERIFIERS]] as const) if (!((input as Record<string, unknown>)[k] as string in list)) throw new ApiError(400, `Choose the ${k}.`, { [k]: "Required" });
  if (input.participantCategory && !(input.participantCategory in PARTICIPANT_CATEGORIES)) throw new ApiError(400, "Choose who it applies to.", { participantCategory: "Invalid" });
  if (input.failureHandling && !(input.failureHandling in FAILURE_HANDLING)) throw new ApiError(400, "Choose what happens on failure.", { failureHandling: "Invalid" });
  if (input.kind !== "MANUAL" && input.validationMethod !== "AUTOMATIC") input.validationMethod = "AUTOMATIC";
  if (input.kind === "MANUAL" && input.validationMethod === "AUTOMATIC") throw new ApiError(400, "A criterion checked by a person needs a validation method other than automatic.", { validationMethod: "Choose how it is checked" });
  const params = checkCriterionParams(input.kind, input.params ?? {});
  await eventOrSportOfTournament(tournamentId, input.eventId, input.sportId);
  const data = {
    name: input.name.trim(), description: input.description?.trim() || null, category: input.category, kind: input.kind, params: JSON.stringify(params), mandatory: input.mandatory !== false, validationMethod: input.validationMethod,
    evidence: input.evidence?.trim() || null, verifier: input.verifier, participantCategory: input.participantCategory ?? "ALL", sportId: input.sportId || null, eventId: input.eventId || null,
    failureHandling: input.failureHandling ?? "BLOCK", ruleSource: input.ruleSource?.trim() || null, rulebookId: input.rulebookId || null, notes: input.notes?.trim() || null, needsConfirmation: false,
  };
  // The same structured check twice for the same scope would conflict.
  const dup = await prisma.tournamentCriterion.findFirst({ where: { tournamentId, active: true, kind: data.kind, eventId: data.eventId, sportId: data.sportId, participantCategory: data.participantCategory, params: data.params, ...(id ? { id: { not: id } } : {}), NOT: { kind: "MANUAL" } } });
  if (dup) throw new ApiError(409, `The same check already exists: “${dup.name}”.`);
  if (data.kind === "AGE_RANGE") {
    const other = await prisma.tournamentCriterion.findFirst({ where: { tournamentId, active: true, kind: "AGE_RANGE", eventId: data.eventId, sportId: data.sportId, participantCategory: data.participantCategory, ...(id ? { id: { not: id } } : {}) } });
    if (other) throw new ApiError(409, `Another age rule (“${other.name}”) already applies to the same participants. Edit that one, or narrow this one to an event or sport.`);
  }
  if (id) {
    const old = await prisma.tournamentCriterion.findUnique({ where: { id } });
    if (!old || old.tournamentId !== tournamentId || !old.active) throw new ApiError(404, "Criterion not found.");
    await prisma.tournamentCriterion.update({ where: { id }, data });
    await record(tournamentId, old.needsConfirmation ? "Criterion confirmed / edited" : "Criterion edited", `criterion:${old.name}`, { params: JSON.parse(old.params), mandatory: old.mandatory, failureHandling: old.failureHandling }, { params, mandatory: data.mandatory, failureHandling: data.failureHandling }, actor);
  } else {
    await prisma.tournamentCriterion.create({ data: { ...data, tournamentId, createdById: actor.id } });
    await record(tournamentId, "Criterion added", `criterion:${data.name}`, null, { kind: data.kind, params }, actor);
  }
}
export async function removeCriterion(tournamentId: string, id: string, actor: StaffActor, ip: string | null) {
  await editable(tournamentId, "tournament_settings.manage_eligibility", actor, ip);
  const c = await prisma.tournamentCriterion.findUnique({ where: { id } });
  if (!c || c.tournamentId !== tournamentId || !c.active) throw new ApiError(404, "Criterion not found.");
  await prisma.tournamentCriterion.update({ where: { id }, data: { active: false } });
  await record(tournamentId, "Criterion removed", `criterion:${c.name}`, c.name, null, actor);
}

// ---------------------------------------------------------------- documents & declarations
export type RequirementInput = { kind: string; name: string; description?: string | null; docType?: string | null; appliesTo?: string; participantCategory?: string; sportId?: string | null; eventId?: string | null; mandatory?: boolean; deadline?: string | null; formats?: string | null; verification?: string; ruleSource?: string | null; version?: string | null };
export async function saveRequirement(tournamentId: string, id: string | null, input: RequirementInput, actor: StaffActor, ip: string | null) {
  const { t } = await editable(tournamentId, "tournament_settings.manage_registration", actor, ip);
  if (!(input.kind in REQUIREMENT_KINDS)) throw new ApiError(400, "Choose the kind.", { kind: "Required" });
  if (!input.name?.trim()) throw new ApiError(400, "Name the requirement.", { name: "Required" });
  if (input.docType && !(DOC_TYPES as readonly string[]).includes(input.docType)) throw new ApiError(400, "Unknown document type.", { docType: "Unknown" });
  if (!["PARTICIPANT", "INSTITUTION", "TEAM"].includes(input.appliesTo ?? "PARTICIPANT")) throw new ApiError(400, "Choose who provides it.", { appliesTo: "Invalid" });
  if ((input.appliesTo ?? "PARTICIPANT") === "INSTITUTION" && !(EXTERNAL_SCOPES as readonly string[]).includes(t.scope)) throw new ApiError(409, "This tournament is MIT-WPU internal: institution documents don't apply.");
  await eventOrSportOfTournament(tournamentId, input.eventId, input.sportId);
  const deadline = input.deadline ? parseLocalInZone(input.deadline, t.timezone, "deadline") : null;
  if (deadline && t.endDate && deadline > parseLocalInZone(`${t.endDate}T23:59`, t.timezone)!) throw new ApiError(400, "The deadline can't be after the tournament.", { deadline: "After the tournament" });
  const data = { kind: input.kind, name: input.name.trim(), description: input.description?.trim() || null, docType: input.docType || null, appliesTo: input.appliesTo ?? "PARTICIPANT", participantCategory: input.participantCategory ?? "ALL", sportId: input.sportId || null, eventId: input.eventId || null, mandatory: input.mandatory !== false, deadline, formats: input.formats?.trim() || null, verification: input.verification === "NONE" ? "NONE" : "CHECK", ruleSource: input.ruleSource?.trim() || null, version: input.version?.trim() || null, needsConfirmation: false };
  const dup = await prisma.tournamentRequirement.findFirst({ where: { tournamentId, active: true, name: data.name, eventId: data.eventId, participantCategory: data.participantCategory, ...(id ? { id: { not: id } } : {}) } });
  if (dup) throw new ApiError(409, "This requirement already exists for the same participants.", { name: "Duplicate" });
  if (id) {
    const old = await prisma.tournamentRequirement.findUnique({ where: { id } });
    if (!old || old.tournamentId !== tournamentId || !old.active) throw new ApiError(404, "Requirement not found.");
    await prisma.tournamentRequirement.update({ where: { id }, data });
    await record(tournamentId, "Requirement edited", `requirement:${old.name}`, { mandatory: old.mandatory, deadline: old.deadline }, { mandatory: data.mandatory, deadline: data.deadline }, actor);
  } else {
    await prisma.tournamentRequirement.create({ data: { ...data, tournamentId, createdById: actor.id } });
    await record(tournamentId, "Requirement added", `requirement:${data.name}`, null, data.name, actor);
  }
}
export async function removeRequirement(tournamentId: string, id: string, actor: StaffActor, ip: string | null) {
  await editable(tournamentId, "tournament_settings.manage_registration", actor, ip);
  const r = await prisma.tournamentRequirement.findUnique({ where: { id } });
  if (!r || r.tournamentId !== tournamentId || !r.active) throw new ApiError(404, "Requirement not found.");
  await prisma.tournamentRequirement.update({ where: { id }, data: { active: false } });
  await record(tournamentId, "Requirement removed", `requirement:${r.name}`, r.name, null, actor);
}

// ---------------------------------------------------------------- deadlines
/** Sets a deadline (or changes it, keeping the old value and the reason). Order and the tournament dates are checked. */
export async function saveDeadline(tournamentId: string, id: string | null, input: { kind: string; label?: string | null; at: string; eventId?: string | null; reason?: string | null }, actor: StaffActor, ip: string | null) {
  const { t, s } = await editable(tournamentId, "tournament_settings.manage_deadlines", actor, ip);
  if (!(input.kind in DEADLINE_KINDS)) throw new ApiError(400, "Choose the deadline.", { kind: "Required" });
  if (input.kind === "CUSTOM" && !input.label?.trim()) throw new ApiError(400, "Name the deadline.", { label: "Required" });
  if (input.kind === "LATE_REGISTRATION") throw new ApiError(400, "Late registration is set in the Registration settings.", { kind: "Use Registration" });
  const at = parseLocalInZone(input.at, t.timezone, "at");
  if (!at) throw new ApiError(400, "Set the date and time.", { at: "Required" });
  await eventOrSportOfTournament(tournamentId, input.eventId, null);
  const end = t.endDate ? parseLocalInZone(`${t.endDate}T23:59`, t.timezone)! : null;
  const start = t.startDate ? parseLocalInZone(`${t.startDate}T00:00`, t.timezone)! : null;
  if (input.kind !== "APPEAL" && end && at > end) throw new ApiError(400, "This deadline can't be after the tournament ends.", { at: "After the tournament" });
  if (["INVITATION", "DELEGATION"].includes(input.kind) && start && at > start) throw new ApiError(400, "Invitation and delegation deadlines must be before the tournament starts.", { at: "After the start" });
  if (input.kind === "APPEAL" && start && at < start) throw new ApiError(400, "Appeals can't close before the tournament starts.", { at: "Before the start" });
  if (input.kind === "INVITATION" && t.registrationClosesAt && at > t.registrationClosesAt) throw new ApiError(400, "Invitations should be answered before registration closes.", { at: "After registration closes" });
  // Order against the other deadlines of the same event (or tournament-wide).
  const others = await prisma.tournamentDeadline.findMany({ where: { tournamentId, active: true, eventId: input.eventId || null, ...(id ? { id: { not: id } } : {}) } });
  const pos = DEADLINE_ORDER.indexOf(input.kind);
  if (pos >= 0) for (const o of others) {
    const op = DEADLINE_ORDER.indexOf(o.kind);
    if (op < 0) continue;
    if (op < pos && o.at > at) throw new ApiError(400, `This must be after the ${DEADLINE_KINDS[o.kind as keyof typeof DEADLINE_KINDS].toLowerCase()} deadline.`, { at: "Out of order" });
    if (op > pos && o.at < at) throw new ApiError(400, `This must be before the ${DEADLINE_KINDS[o.kind as keyof typeof DEADLINE_KINDS].toLowerCase()} deadline.`, { at: "Out of order" });
    if (op === pos && !id) throw new ApiError(409, "This deadline is already set; change it instead.", { kind: "Already set" });
  }
  const label = input.label?.trim() || null;
  if (id) {
    const old = await prisma.tournamentDeadline.findUnique({ where: { id } });
    if (!old || old.tournamentId !== tournamentId || !old.active) throw new ApiError(404, "Deadline not found.");
    const published = s.publishedVersion != null;
    if (published && (!input.reason || input.reason.trim().length < 5)) throw new ApiError(400, "The settings are published: give a reason for changing the deadline.", { reason: "Required" });
    await prisma.tournamentDeadline.update({ where: { id }, data: { at, label } });
    await logActivity(tournamentId, { category: "DEADLINE", action: `Deadline changed: ${DEADLINE_KINDS[old.kind as keyof typeof DEADLINE_KINDS]}`, field: old.kind, oldValue: old.at, newValue: at, reason: input.reason ?? null }, actor);
    await touched(tournamentId);
    if (published) {
      const { notifyTournament } = await import("./tournament-workflows");
      await notifyTournament(tournamentId, "DEADLINE_CHANGED", `${t.name}: deadline changed`, `${label ?? DEADLINE_KINDS[old.kind as keyof typeof DEADLINE_KINDS]} is now ${at.toLocaleString("en-IN", { timeZone: t.timezone })}. ${input.reason ?? ""}`, actor);
    }
  } else {
    await prisma.tournamentDeadline.create({ data: { tournamentId, kind: input.kind, label, at, eventId: input.eventId || null } });
    await logActivity(tournamentId, { category: "DEADLINE", action: `Deadline set: ${label ?? DEADLINE_KINDS[input.kind as keyof typeof DEADLINE_KINDS]}`, field: input.kind, newValue: at }, actor);
    await touched(tournamentId);
  }
}
export async function removeDeadline(tournamentId: string, id: string, reason: string, actor: StaffActor, ip: string | null) {
  await editable(tournamentId, "tournament_settings.manage_deadlines", actor, ip);
  if (reason.trim().length < 3) throw new ApiError(400, "Give a reason.", { reason: "Required" });
  const d = await prisma.tournamentDeadline.findUnique({ where: { id } });
  if (!d || d.tournamentId !== tournamentId || !d.active) throw new ApiError(404, "Deadline not found.");
  await prisma.tournamentDeadline.update({ where: { id }, data: { active: false } });
  await logActivity(tournamentId, { category: "DEADLINE", action: "Deadline removed", field: d.kind, oldValue: d.at, reason }, actor);
  await touched(tournamentId);
}

// ---------------------------------------------------------------- events
/** Event configuration (capacity, category, age group, team sizes). Duplicate events are refused. */
export async function updateEventConfig(tournamentId: string, eventId: string, input: { name?: string; gender?: string; ageCategoryId?: string | null; maxEntries?: number | null; rosterMin?: number | null; rosterMax?: number | null; substitutesMax?: number | null; active?: boolean }, actor: StaffActor, ip: string | null) {
  await editable(tournamentId, "tournament_settings.manage_events", actor, ip);
  const ev = await prisma.event.findUnique({ where: { id: eventId }, include: { sport: true, _count: { select: { registrations: true, teams: true } } } });
  if (!ev || ev.tournamentId !== tournamentId) throw new ApiError(404, "Event not found.");
  if (input.gender && !["MALE", "FEMALE", "MIXED"].includes(input.gender)) throw new ApiError(400, "Choose the category.", { gender: "Invalid" });
  const name = input.name?.trim() ?? ev.name;
  if (!name || name.length < 2) throw new ApiError(400, "Name the event.", { name: "Required" });
  const gender = input.gender ?? ev.gender;
  if (await prisma.event.findFirst({ where: { tournamentId, sportId: ev.sportId, name, gender, id: { not: ev.id } } })) throw new ApiError(409, "This sport already has an event with the same name and category.", { name: "Duplicate" });
  if (input.ageCategoryId && !(await prisma.ageCategory.findUnique({ where: { id: input.ageCategoryId } }))) throw new ApiError(400, "Unknown age group.", { ageCategoryId: "Unknown" });
  const n = (v: number | null | undefined) => (v === undefined ? undefined : v === null ? null : Number(v));
  const rMin = n(input.rosterMin), rMax = n(input.rosterMax);
  if (rMin != null && rMax != null && rMin > rMax) throw new ApiError(400, "Minimum squad can't be above the maximum.", { rosterMin: "Above the maximum" });
  if (input.maxEntries != null && input.maxEntries < 1) throw new ApiError(400, "Capacity must be at least 1.", { maxEntries: "Too small" });
  const taken = ev.sport.isTeam ? ev._count.teams : ev._count.registrations;
  const warning = input.maxEntries != null && input.maxEntries < taken ? `${taken} ${ev.sport.isTeam ? "teams" : "entries"} already exist; nobody is removed, but no new ones are accepted.` : null;
  const data = { name, gender, ...(input.ageCategoryId !== undefined ? { ageCategoryId: input.ageCategoryId || null } : {}), ...(input.maxEntries !== undefined ? { maxEntries: n(input.maxEntries) } : {}), ...(rMin !== undefined ? { rosterMin: rMin } : {}), ...(rMax !== undefined ? { rosterMax: rMax } : {}), ...(input.substitutesMax !== undefined ? { substitutesMax: n(input.substitutesMax) } : {}), ...(input.active !== undefined ? { active: input.active } : {}) };
  await prisma.event.update({ where: { id: ev.id }, data });
  await record(tournamentId, "Event configured", `event:${ev.sport.name} · ${ev.name}`, { name: ev.name, gender: ev.gender, maxEntries: ev.maxEntries, rosterMin: ev.rosterMin, rosterMax: ev.rosterMax }, { name, gender, maxEntries: data.maxEntries ?? ev.maxEntries, rosterMin: rMin ?? ev.rosterMin, rosterMax: rMax ?? ev.rosterMax }, actor);
  return { warning };
}

export const SCOPES = TOURNAMENT_SCOPES;

/** The tournament's default age cut-off date, entered from its own rules (never assumed). */
export async function setAgeCutoff(tournamentId: string, date: string | null, actor: StaffActor, ip: string | null) {
  const { t } = await editable(tournamentId, "tournament_settings.manage_eligibility", actor, ip);
  if (date && (!/^\d{4}-\d{2}-\d{2}$/.test(date) || new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date)) throw new ApiError(400, "Enter a valid date.", { ageCutoffDate: "Invalid date" });
  if (date === t.ageCutoffDate) return;
  await prisma.tournament.update({ where: { id: tournamentId }, data: { ageCutoffDate: date } });
  await record(tournamentId, "Age cut-off date changed", "ageCutoffDate", t.ageCutoffDate, date, actor);
}
/** Entry fee (rupees). Configuration only: payments are recorded by hand; no payment integration exists. */
export async function setEntryFee(tournamentId: string, fee: number | null, actor: StaffActor, ip: string | null) {
  const { t } = await editable(tournamentId, "tournament_settings.manage_registration", actor, ip);
  if (fee != null && (!Number.isInteger(fee) || fee < 0 || fee > 100000)) throw new ApiError(400, "Fee: a whole number of rupees from 0 to 1,00,000.", { entryFee: "0–100000" });
  if (fee === t.entryFee) return;
  await prisma.tournament.update({ where: { id: tournamentId }, data: { entryFee: fee } });
  await record(tournamentId, "Entry fee changed", "entryFee", t.entryFee, fee, actor);
}

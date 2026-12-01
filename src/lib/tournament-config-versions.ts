// Tournament configuration versions (Part 4): snapshot, compare, impact, readiness, publish (with optional approval),
// the published configuration that other modules read, the eligibility checklist generated from it, and automatic
// evaluation of structured criteria. Published versions are frozen: later edits never change them.
// (Relative imports only.)
import { prisma } from "./prisma";
import { toFormField } from "./registration-forms";
import { ApiError } from "./api";
import { audit, type Actor } from "./audit";
import { can, isGlobalAdmin } from "./permissions";
import { ageOn } from "./age";
import { EXTERNAL_SCOPES } from "./tournaments";
import { CRITERION_CATEGORIES, PROFILE_FIELDS, SECTIONS, ensureSettings, readSection, type Section } from "./tournament-settings";
import { logActivity } from "./tournament-workflows";

type StaffActor = Extract<Actor, { type: "STAFF" }>;

// ---------------------------------------------------------------- snapshot
export type ConfigSnapshot = Awaited<ReturnType<typeof buildSnapshot>>;
/** The whole configuration as plain data (what gets frozen on publish). */
export async function buildSnapshot(tournamentId: string) {
  const t = await prisma.tournament.findUniqueOrThrow({ where: { id: tournamentId } });
  const s = await ensureSettings(tournamentId);
  const [gbs, rbs, rules, criteria, reqs, deadlines, roles, events, fields] = await Promise.all([
    prisma.tournamentGoverningBody.findMany({ where: { tournamentId }, include: { governingBody: { select: { name: true, shortName: true } } }, orderBy: { createdAt: "asc" } }),
    prisma.tournamentRulebook.findMany({ where: { tournamentId, detachedAt: null }, orderBy: { attachedAt: "asc" } }),
    prisma.tournamentRule.findMany({ where: { tournamentId, active: true }, orderBy: { sortOrder: "asc" } }),
    prisma.tournamentCriterion.findMany({ where: { tournamentId, active: true }, orderBy: { createdAt: "asc" } }),
    prisma.tournamentRequirement.findMany({ where: { tournamentId, active: true }, orderBy: { createdAt: "asc" } }),
    prisma.tournamentDeadline.findMany({ where: { tournamentId, active: true }, orderBy: { at: "asc" } }),
    prisma.tournamentInstitutionRole.findMany({ where: { tournamentId } }),
    prisma.event.findMany({ where: { tournamentId }, include: { sport: { select: { name: true, isTeam: true } }, ageCategory: { select: { name: true, maxAge: true } } }, orderBy: { createdAt: "asc" } }),
    prisma.registrationFormField.findMany({ where: { tournamentId, active: true }, orderBy: { sortOrder: "asc" } }),
  ]);
  const sections = Object.fromEntries(SECTIONS.map((k) => [k, readSection(s, k)])) as { [K in Section]: ReturnType<typeof readSection<K>> };
  return {
    scope: t.scope, hostInstitutionId: t.hostInstitutionId, visibility: t.visibility, ageCutoffDate: t.ageCutoffDate, entryFee: t.entryFee, hasRegistration: t.hasRegistration,
    registrationOpensAt: t.registrationOpensAt?.toISOString() ?? null, registrationClosesAt: t.registrationClosesAt?.toISOString() ?? null,
    sections,
    institutionRoles: roles.map((r) => ({ id: `${r.institutionId}:${r.role}`, institutionId: r.institutionId, role: r.role })),
    governingBodies: gbs.map((g) => ({ id: g.governingBodyId, name: g.governingBody.name, shortName: g.governingBody.shortName, role: g.role, reference: g.reference })),
    rulebooks: rbs.map((r) => ({ id: r.id, rulebookId: r.rulebookId, sportId: r.sportId, title: r.snapshotTitle, version: r.snapshotVersion, edition: r.snapshotEdition, sha256: r.snapshotSha256, status: r.snapshotStatus, confirmed: !!r.confirmedAt })),
    rules: rules.map((r) => ({ id: r.id, category: r.category, title: r.title, body: r.body, mandatory: r.mandatory, published: r.published, rulebookId: r.rulebookId, rulebookSection: r.rulebookSection, sportId: r.sportId, eventId: r.eventId })),
    criteria: criteria.map((c) => ({ id: c.id, name: c.name, description: c.description, category: c.category, kind: c.kind, params: JSON.parse(c.params) as Record<string, unknown>, mandatory: c.mandatory, validationMethod: c.validationMethod, evidence: c.evidence, verifier: c.verifier, participantCategory: c.participantCategory, sportId: c.sportId, eventId: c.eventId, failureHandling: c.failureHandling, ruleSource: c.ruleSource, rulebookId: c.rulebookId, needsConfirmation: c.needsConfirmation })),
    requirements: reqs.map((r) => ({ id: r.id, kind: r.kind, name: r.name, description: r.description, docType: r.docType, appliesTo: r.appliesTo, participantCategory: r.participantCategory, sportId: r.sportId, eventId: r.eventId, mandatory: r.mandatory, deadline: r.deadline?.toISOString() ?? null, formats: r.formats, verification: r.verification, ruleSource: r.ruleSource, version: r.version, needsConfirmation: r.needsConfirmation })),
    deadlines: deadlines.map((d) => ({ id: d.id, kind: d.kind, label: d.label, at: d.at.toISOString(), eventId: d.eventId })),
    formFields: fields.map(toFormField),
    events: events.map((e) => ({ id: e.id, sportId: e.sportId, sport: e.sport.name, team: e.sport.isTeam, name: e.name, gender: e.gender, ageCategory: e.ageCategory ? `${e.ageCategory.name}${e.ageCategory.maxAge != null ? ` (under ${e.ageCategory.maxAge})` : ""}` : null, maxEntries: e.maxEntries, rosterMin: e.rosterMin, rosterMax: e.rosterMax, substitutesMax: e.substitutesMax, format: e.format, active: e.active })),
  };
}

// ---------------------------------------------------------------- compare
export type Change = { area: string; item: string; field: string; old: unknown; new: unknown };
const LISTS = ["institutionRoles", "governingBodies", "rulebooks", "rules", "criteria", "requirements", "deadlines", "events", "formFields"] as const;
/** Field-by-field differences between two snapshots (null `a` = first version). */
export function diffSnapshots(a: ConfigSnapshot | null, b: ConfigSnapshot): Change[] {
  const out: Change[] = [];
  const same = (x: unknown, y: unknown) => JSON.stringify(x ?? null) === JSON.stringify(y ?? null);
  for (const k of ["scope", "hostInstitutionId", "visibility", "ageCutoffDate", "entryFee", "hasRegistration", "registrationOpensAt", "registrationClosesAt"] as const) if (!same(a?.[k], b[k])) out.push({ area: "tournament", item: k, field: k, old: a?.[k] ?? null, new: b[k] });
  for (const sec of SECTIONS) {
    const oa = (a?.sections[sec] ?? {}) as Record<string, unknown>, ob = b.sections[sec] as Record<string, unknown>;
    for (const f of new Set([...Object.keys(oa), ...Object.keys(ob)])) if (!same(oa[f], ob[f])) out.push({ area: sec, item: sec, field: f, old: oa[f] ?? null, new: ob[f] ?? null });
  }
  for (const list of LISTS) {
    const xa = (a?.[list] ?? []) as Array<Record<string, unknown>>, xb = b[list] as Array<Record<string, unknown>>;
    const label = (x: Record<string, unknown>) => String(x.name ?? x.title ?? x.label ?? x.kind ?? x.id);
    for (const x of xb) {
      const prev = xa.find((y) => y.id === x.id);
      if (!prev) { out.push({ area: list, item: label(x), field: "(added)", old: null, new: x }); continue; }
      for (const f of Object.keys(x)) if (f !== "id" && !same(prev[f], x[f])) out.push({ area: list, item: label(x), field: f, old: prev[f], new: x[f] });
    }
    for (const y of xa) if (!xb.some((x) => x.id === y.id)) out.push({ area: list, item: label(y), field: "(removed)", old: y, new: null });
  }
  return out;
}
/** Changes that can affect people who already registered or submitted. */
const IMPACTFUL_AREAS = new Set(["criteria", "requirements", "teams", "registration", "participation", "events", "deadlines", "tournament"]);

export async function configImpact(tournamentId: string) {
  const [entries, approved, delegations, teams, invitations] = await Promise.all([
    prisma.registration.count({ where: { event: { tournamentId }, status: { notIn: ["DRAFT", "STARTED", "CANCELLED"] } } }),
    prisma.registration.count({ where: { event: { tournamentId }, status: "APPROVED" } }),
    prisma.delegation.count({ where: { tournamentId, status: { notIn: ["WITHDRAWN", "CANCELLED", "REJECTED"] } } }),
    prisma.team.count({ where: { event: { tournamentId }, status: { notIn: ["INCOMPLETE", "DRAFT", "STARTED", "CANCELLED"] } } }),
    prisma.tournamentInvitation.count({ where: { tournamentId, status: { in: ["INVITED", "ACCEPTED"] } } }),
  ]);
  return { entries, approved, delegations, submittedTeams: teams, invitations, anyone: entries + delegations + teams > 0 };
}

// ---------------------------------------------------------------- readiness
/** Problems that block publishing the settings, and warnings that don't. Conflicts are never ignored. */
export async function configProblems(tournamentId: string): Promise<{ errors: string[]; warnings: string[] }> {
  const snap = await buildSnapshot(tournamentId);
  const errors: string[] = [], warnings: string[] = [];
  const external = (EXTERNAL_SCOPES as readonly string[]).includes(snap.scope);
  const p = snap.sections.participation, reg = snap.sections.registration;
  if (!snap.hostInstitutionId) warnings.push("No host institution is selected from the registry.");
  if (!external && (p.invitationRequired || p.delegationRequired || reg.modes.some((m) => m === "DELEGATION" || m === "INVITATION"))) errors.push("The tournament is MIT-WPU internal but external participation (invitations / delegations) is switched on.");
  if (snap.scope === "INVITATIONAL" || p.invitationRequired) {
    const invited = await prisma.tournamentInvitation.count({ where: { tournamentId, status: { in: ["INVITED", "ACCEPTED"] } } });
    if (!invited) warnings.push("Participation is by invitation, but no institutions are invited yet.");
  }
  if (snap.hasRegistration && !reg.modes.length) errors.push("Choose at least one registration mode (or switch registration off for this tournament).");
  // Governing bodies imply nothing; their rules must be applied explicitly.
  if (snap.governingBodies.length && !snap.rulebooks.length && !snap.sections.competition.rulebookUnavailableReason) {
    errors.push(`${snap.governingBodies.map((g) => g.shortName ?? g.name).join(", ")} ${snap.governingBodies.length > 1 ? "are" : "is"} linked, but no rulebook is applied. Apply the applicable official rulebook, or record why it isn't available (Format tab). The platform never assumes a governing body's rules.`);
  }
  if (snap.sections.competition.rulebookUnavailableReason && snap.governingBodies.length && !snap.rulebooks.length) warnings.push("No official rulebook is applied: the configured rules rest on the organiser's own information.");
  for (const r of snap.rulebooks) {
    if (!r.confirmed) errors.push(`Confirm that “${r.title} v${r.version}” is the applicable version (Rules tab).`);
    if (!["VERIFIED", "APPROVED"].includes(r.status)) warnings.push(`“${r.title} v${r.version}” hasn't been verified by a platform administrator yet.`);
    const rb = await prisma.rulebook.findUnique({ where: { id: r.rulebookId }, select: { status: true, expiryDate: true } });
    if (rb?.status === "SUPERSEDED") warnings.push(`“${r.title} v${r.version}” has since been superseded by a newer version. This tournament keeps the version it applied unless you change it.`);
    if (rb?.expiryDate && rb.expiryDate < new Date().toISOString().slice(0, 10)) warnings.push(`“${r.title} v${r.version}” expired on ${rb.expiryDate}.`);
  }
  for (const c of snap.criteria.filter((c) => c.needsConfirmation)) errors.push(`Confirm or remove “${c.name}”: it was carried over from older built-in rules and must be checked against the applicable official rules.`);
  for (const r of snap.requirements.filter((r) => r.needsConfirmation)) errors.push(`Confirm or remove the document “${r.name}” (carried over from older built-in rules).`);
  const t = snap.sections.teams;
  const teamEvents = snap.events.filter((e) => e.team && e.active);
  for (const e of teamEvents) {
    if (t.maxTeamSize && e.rosterMax && e.rosterMax > t.maxTeamSize) warnings.push(`${e.sport} · ${e.name}: its squad maximum (${e.rosterMax}) is above the tournament-wide maximum team size (${t.maxTeamSize}); the event's own value applies.`);
  }
  const ages = snap.criteria.filter((c) => c.kind === "AGE_RANGE");
  for (const e of snap.events.filter((e) => e.ageCategory)) if (ages.length) warnings.push(`${e.sport} · ${e.name} also has an age group (${e.ageCategory}); both the age group and the age criteria apply.`);
  if (!snap.events.length) warnings.push("No events yet.");
  return { errors, warnings };
}

// ---------------------------------------------------------------- publish & approval
async function nextVersion(tournamentId: string) {
  const max = await prisma.tournamentConfigRevision.aggregate({ where: { tournamentId }, _max: { version: true } });
  return (max._max.version ?? 0) + 1;
}
export async function latestPublished(tournamentId: string) {
  return prisma.tournamentConfigRevision.findFirst({ where: { tournamentId, kind: "PUBLISHED" }, orderBy: { version: "desc" } });
}
async function needView(actor: StaffActor, tournamentId: string) {
  if (!(await can(actor, "tournament_settings.view", { tournamentId }))) throw new ApiError(404, "Tournament not found.");
}

/**
 * Publishes the current settings as a new frozen version. Requires: no blocking problems; approval when the tournament
 * requires it; a reason once a version exists; and explicit confirmation when people already registered / submitted and
 * impactful settings changed. Nothing about existing entries or delegations is changed by publishing.
 */
export async function publishConfig(tournamentId: string, input: { reason?: string | null; confirmImpact?: boolean }, actor: StaffActor, ip: string | null) {
  await needView(actor, tournamentId);
  if (!(await can(actor, "tournament_settings.publish", { tournamentId }))) throw new ApiError(403, "You do not have permission to do this.");
  const s = await ensureSettings(tournamentId);
  if (s.state === "PENDING_APPROVAL") throw new ApiError(409, "The settings are waiting for approval.");
  if (s.requiresApproval && s.state !== "APPROVED") throw new ApiError(409, "These settings need approval before they can be published. Submit them for approval.");
  const { errors } = await configProblems(tournamentId);
  if (errors.length) throw new ApiError(409, `Not ready to publish: ${errors.join(" ")}`);
  const snap = await buildSnapshot(tournamentId);
  const prev = await latestPublished(tournamentId);
  const changes = diffSnapshots(prev ? (JSON.parse(prev.snapshot) as ConfigSnapshot) : null, snap);
  if (prev && !changes.length) throw new ApiError(409, "Nothing changed since the published version.");
  const reason = input.reason?.trim() || null;
  if (prev && (!reason || reason.length < 5)) throw new ApiError(400, "Say why the settings change (at least 5 characters). People affected see it.", { reason: "Required" });
  const impact = await configImpact(tournamentId);
  const impactful = changes.filter((c) => IMPACTFUL_AREAS.has(c.area));
  if (prev && impact.anyone && impactful.length && !input.confirmImpact) {
    throw Object.assign(new ApiError(409, `${impact.entries} entr${impact.entries === 1 ? "y" : "ies"}, ${impact.delegations} delegation(s) and ${impact.submittedTeams} submitted team(s) exist. Existing entries are not changed or invalidated automatically; review the impact and confirm.`), { impact, changes: impactful });
  }
  const version = await nextVersion(tournamentId);
  await prisma.$transaction([
    prisma.tournamentConfigRevision.create({ data: { tournamentId, version, kind: "PUBLISHED", snapshot: JSON.stringify(snap), changes: JSON.stringify(changes), reason, impact: JSON.stringify(impact), actorId: actor.id, actorName: actor.name } }),
    prisma.tournamentSettings.update({ where: { tournamentId }, data: { state: "PUBLISHED", publishedVersion: version } }),
  ]);
  await logActivity(tournamentId, { category: "SETTINGS", action: `Settings published (version ${version})`, reason, details: { changes: changes.length, impact } }, actor);
  await audit({ actor, action: "SETTINGS_CHANGED", entityType: "Tournament", entityId: tournamentId, reason, summary: `Tournament settings version ${version} published (${changes.length} change(s))`, ip });
  let notification = null;
  if (prev && impactful.length && impact.anyone) {
    const { notifyTournament } = await import("./tournament-workflows");
    const t = await prisma.tournament.findUniqueOrThrow({ where: { id: tournamentId }, select: { name: true } });
    notification = await notifyTournament(tournamentId, "SETTINGS_CHANGED", `${t.name}: rules or requirements updated`, `The tournament's settings changed (version ${version}). ${reason ?? ""} Your existing entry is not changed automatically; check the requirements.`, actor);
  }
  // Part 6: verification cases are rebuilt from the new version; affected ones are flagged, earlier decisions kept.
  const reverification = await (await import("./verification")).reverifyTournament(tournamentId, version, actor);
  return { version, changes: changes.length, impact, notification, reverification };
}

export async function setRequiresApproval(tournamentId: string, on: boolean, actor: StaffActor, ip: string | null) {
  if (!(await can(actor, "tournament_settings.approve"))) throw new ApiError(403, "Only platform administrators decide whether settings need approval.");
  const s = await ensureSettings(tournamentId);
  if (s.state === "PENDING_APPROVAL" && !on) throw new ApiError(409, "Decide the pending submission first.");
  await prisma.tournamentSettings.update({ where: { tournamentId }, data: { requiresApproval: on } });
  await logActivity(tournamentId, { category: "SETTINGS", action: on ? "Settings now need approval" : "Settings no longer need approval" }, actor);
  void ip;
}

export async function submitConfig(tournamentId: string, note: string | null, actor: StaffActor, ip: string | null) {
  await needView(actor, tournamentId);
  if (!(await can(actor, "tournament_settings.submit_approval", { tournamentId }))) throw new ApiError(403, "You do not have permission to do this.");
  const s = await ensureSettings(tournamentId);
  if (!s.requiresApproval) throw new ApiError(409, "These settings don't need approval; publish them directly.");
  if (s.state === "PENDING_APPROVAL") throw new ApiError(409, "Already waiting for approval.");
  if (s.state === "APPROVED") throw new ApiError(409, "Already approved: publish them.");
  const { errors } = await configProblems(tournamentId);
  if (errors.length) throw new ApiError(409, `Fix these first: ${errors.join(" ")}`);
  const version = await nextVersion(tournamentId);
  await prisma.$transaction([
    prisma.tournamentConfigRevision.create({ data: { tournamentId, version, kind: "SUBMITTED", snapshot: JSON.stringify(await buildSnapshot(tournamentId)), comments: note?.trim() || null, actorId: actor.id, actorName: actor.name } }),
    prisma.tournamentSettings.update({ where: { tournamentId }, data: { state: "PENDING_APPROVAL", submittedById: actor.id, submittedAt: new Date() } }),
  ]);
  await logActivity(tournamentId, { category: "SETTINGS", action: `Settings submitted for approval (version ${version})`, notes: note }, actor);
  void ip;
}
export async function withdrawConfig(tournamentId: string, actor: StaffActor) {
  await needView(actor, tournamentId);
  const s = await ensureSettings(tournamentId);
  if (s.state !== "PENDING_APPROVAL") throw new ApiError(409, "Nothing is waiting for approval.");
  if (s.submittedById !== actor.id && !(await can(actor, "tournament_settings.approve"))) throw new ApiError(403, "Only the person who submitted can withdraw.");
  await prisma.tournamentSettings.update({ where: { tournamentId }, data: { state: "DRAFT" } });
  await logActivity(tournamentId, { category: "SETTINGS", action: "Approval request withdrawn" }, actor);
}
/** Approve / reject / ask for corrections. The submitter can't decide their own submission. */
export async function decideConfig(tournamentId: string, decision: "APPROVED" | "REJECTED" | "CHANGES_REQUESTED", comments: string | null, actor: StaffActor, ip: string | null) {
  if (!(await can(actor, "tournament_settings.approve"))) throw new ApiError(403, "You do not have permission to do this.");
  const s = await ensureSettings(tournamentId);
  if (s.state !== "PENDING_APPROVAL") throw new ApiError(409, "Nothing is waiting for approval.");
  if (s.submittedById === actor.id) throw new ApiError(403, "You submitted these settings; someone else must decide.");
  if (decision !== "APPROVED" && (!comments || comments.trim().length < 5)) throw new ApiError(400, "Explain what needs to change.", { comments: "Required" });
  const submitted = await prisma.tournamentConfigRevision.findFirst({ where: { tournamentId, kind: "SUBMITTED" }, orderBy: { version: "desc" } });
  await prisma.$transaction([
    prisma.tournamentConfigRevision.create({ data: { tournamentId, version: submitted?.version ?? (await nextVersion(tournamentId)), kind: decision, snapshot: submitted?.snapshot ?? "{}", comments: comments?.trim() || null, actorId: actor.id, actorName: actor.name } }),
    prisma.tournamentSettings.update({ where: { tournamentId }, data: { state: decision === "APPROVED" ? "APPROVED" : "DRAFT" } }),
  ]);
  await logActivity(tournamentId, { category: "SETTINGS", action: decision === "APPROVED" ? "Settings approved" : decision === "REJECTED" ? "Settings rejected" : "Corrections requested", reason: comments }, actor);
  void ip;
}

// ---------------------------------------------------------------- what other modules read
/** The published configuration (frozen), or — for a tournament whose settings were never published — the current draft. */
export async function effectiveConfig(tournamentId: string): Promise<{ config: ConfigSnapshot; version: number | null; published: boolean }> {
  const p = await latestPublished(tournamentId);
  if (p) {
    const config = JSON.parse(p.snapshot) as ConfigSnapshot;
    config.formFields ??= []; // versions published before Part 5 had no form fields
    return { config, version: p.version, published: true };
  }
  return { config: await buildSnapshot(tournamentId), version: null, published: false };
}
export async function configAtVersion(tournamentId: string, version: number) {
  const r = await prisma.tournamentConfigRevision.findFirst({ where: { tournamentId, version, kind: "PUBLISHED" } });
  return r ? (JSON.parse(r.snapshot) as ConfigSnapshot) : null;
}

export type Participant = { isHost: boolean; studentType?: string | null; dob?: string | null; institutionId?: string | null; profile?: Record<string, string | null | undefined>; eventIds?: string[] };
export const requirementApplies = (x: { participantCategory: string; eventId: string | null; sportId: string | null }, who: Participant, events: Array<{ id: string; sportId: string }>) => applies(x, who, events as ConfigSnapshot["events"]);
const applies = (x: { participantCategory: string; eventId: string | null; sportId: string | null }, who: Participant, events: ConfigSnapshot["events"]) => {
  const cat = x.participantCategory;
  if (cat === "HOST_STUDENTS" && !who.isHost) return false;
  if (cat === "EXTERNAL_STUDENTS" && who.isHost) return false;
  if (cat === "INTERNATIONAL" && who.studentType !== "INTERNATIONAL") return false;
  if (!who.eventIds) return true; // no events given: everything that could apply
  if (x.eventId) return who.eventIds.includes(x.eventId);
  if (x.sportId) return events.some((e) => e.sportId === x.sportId && who.eventIds!.includes(e.id));
  return true;
};

export type ChecklistItem = { key: string; label: string; source: "CRITERION" | "REQUIREMENT"; category: string; mandatory: boolean; automatic: boolean; verifier: string; evidence: string | null; ruleSource: string | null; failureHandling: string; docType: string | null };
/**
 * The verification checklist generated from the configuration: only what this tournament (and this participant's
 * category and events) actually requires. Empty configuration → empty checklist: nothing is invented.
 */
export function checklistFrom(config: ConfigSnapshot, who: Participant | null): ChecklistItem[] {
  const anyone: Participant = { isHost: true };
  const out: ChecklistItem[] = [];
  for (const c of config.criteria) {
    if (who && !applies(c, who, config.events)) continue;
    if (!who && !applies(c, anyone, config.events) && !applies(c, { isHost: false }, config.events)) continue;
    out.push({ key: `C:${c.id}`, label: c.name, source: "CRITERION", category: CRITERION_CATEGORIES[c.category as keyof typeof CRITERION_CATEGORIES] ?? c.category, mandatory: c.mandatory, automatic: c.kind !== "MANUAL", verifier: c.verifier, evidence: c.evidence ?? (c.kind === "PROFILE_FIELD" ? PROFILE_FIELDS[String(c.params.field) as keyof typeof PROFILE_FIELDS] ?? null : null), ruleSource: c.ruleSource, failureHandling: c.failureHandling, docType: null });
  }
  for (const r of config.requirements) {
    if (r.appliesTo !== "PARTICIPANT") continue;
    if (who && !applies(r, who, config.events)) continue;
    out.push({ key: `R:${r.id}`, label: r.name, source: "REQUIREMENT", category: r.kind, mandatory: r.mandatory, automatic: false, verifier: r.verification === "NONE" ? "NONE" : "VERIFICATION_OFFICER", evidence: r.formats, ruleSource: r.ruleSource, failureHandling: r.mandatory ? "BLOCK" : "WARN", docType: r.docType });
  }
  return out;
}

/** Automatic checks (age range, required profile ID, verified institution). Returns failures with how to handle them. */
export async function evaluateAutomatic(config: ConfigSnapshot, who: Participant): Promise<Array<{ criterion: string; message: string; handling: string }>> {
  const out: Array<{ criterion: string; message: string; handling: string }> = [];
  for (const c of config.criteria) {
    if (c.kind === "MANUAL" || !applies(c, who, config.events)) continue;
    if (c.kind === "AGE_RANGE" && who.dob) {
      const age = ageOn(who.dob, String(c.params.cutoffDate));
      const min = c.params.minAge as number | null, max = c.params.maxAge as number | null;
      if ((min != null && age < min) || (max != null && age > max)) out.push({ criterion: c.name, handling: c.failureHandling, message: `${c.name}: age on ${c.params.cutoffDate} must be ${min != null && max != null ? `${min}–${max}` : min != null ? `at least ${min}` : `at most ${max}`} (it is ${age}).` });
    }
    if (c.kind === "PROFILE_FIELD" && c.mandatory) {
      const f = String(c.params.field);
      if (!who.profile?.[f]) out.push({ criterion: c.name, handling: c.failureHandling, message: `${c.name}: enter your ${PROFILE_FIELDS[f as keyof typeof PROFILE_FIELDS] ?? f}.` });
    }
    if (c.kind === "INSTITUTION_VERIFIED" && !who.isHost) {
      const inst = who.institutionId ? await prisma.institution.findUnique({ where: { id: who.institutionId }, select: { status: true } }) : null;
      if (inst?.status !== "VERIFIED") out.push({ criterion: c.name, handling: c.failureHandling, message: `${c.name}: your institution must be verified in the MIT-WPU registry.` });
    }
  }
  return out;
}

// ---------------------------------------------------------------- migration of existing tournaments
/**
 * Part 4 upgrade (safe to re-run): settings row for every tournament; old comma-separated required documents become
 * requirement rows; the removed "AIU" participation scope becomes "Inter-university" with AIU linked as governing body
 * and its old built-in requirements carried over as explicit items marked "needs confirmation" (so behaviour doesn't
 * change silently, and nothing passes as an official AIU rule until an organiser confirms it from the rulebook).
 */
export async function upgradeSettings(log: (s: string) => void = () => {}) {
  let created = 0, docs = 0, aiu = 0;
  const system = "Upgrade (Part 4)";
  for (const t of await prisma.tournament.findMany()) {
    const had = await prisma.tournamentSettings.findUnique({ where: { tournamentId: t.id } });
    if (!had) {
      const external = (EXTERNAL_SCOPES as readonly string[]).includes(t.scope) || t.scope === "AIU";
      await prisma.tournamentSettings.create({ data: { tournamentId: t.id, registration: JSON.stringify({ modes: external ? ["INDIVIDUAL", "TEAM", "DELEGATION"] : ["INDIVIDUAL", "TEAM"] }) } });
      created++;
    }
    if (t.requiredDocs && !(await prisma.tournamentRequirement.count({ where: { tournamentId: t.id } }))) {
      const { DOC_LABEL } = await import("./constants");
      for (const d of t.requiredDocs.split(",").map((x) => x.trim()).filter(Boolean)) {
        await prisma.tournamentRequirement.create({ data: { tournamentId: t.id, kind: "DOCUMENT", name: DOC_LABEL[d as keyof typeof DOC_LABEL] ?? d, docType: d, createdById: "system", ruleSource: "Copied from the earlier required-documents setting" } });
        docs++;
      }
    }
    if (t.scope === "AIU") {
      const gb = (await prisma.governingBody.findFirst({ where: { OR: [{ shortName: "AIU" }, { name: { contains: "Association of Indian Universities" } }] } })) ?? (await prisma.governingBody.create({ data: { name: "Association of Indian Universities", shortName: "AIU", orgType: "UNIVERSITY_AUTHORITY", website: "https://aiu.ac.in", notes: "Added by the Part 4 upgrade for a tournament that used the old “AIU” scope. No rules are implied." } }));
      await prisma.$transaction([
        prisma.tournament.update({ where: { id: t.id }, data: { scope: "INTER_UNIVERSITY" } }),
        prisma.tournamentGoverningBody.upsert({ where: { tournamentId_governingBodyId: { tournamentId: t.id, governingBodyId: gb.id } }, create: { tournamentId: t.id, governingBodyId: gb.id, role: "PRIMARY", notes: "Linked automatically from the old “AIU” scope" }, update: {} }),
        prisma.tournamentCriterion.create({ data: { tournamentId: t.id, name: "AIU Student ID", category: "IDENTITY", kind: "PROFILE_FIELD", params: JSON.stringify({ field: "aiuStudentId" }), validationMethod: "AUTOMATIC", verifier: "VERIFICATION_OFFICER", needsConfirmation: true, ruleSource: "Carried over from the earlier built-in “AIU” scope — confirm against the applicable official rulebook", createdById: "system" } }),
        prisma.tournamentRequirement.create({ data: { tournamentId: t.id, kind: "DOCUMENT", name: "AIU Sports ID card / Student Certificate", docType: "AIU_CARD", needsConfirmation: true, ruleSource: "Carried over from the earlier built-in “AIU” scope — confirm against the applicable official rulebook", createdById: "system" } }),
      ]);
      await logActivity(t.id, { category: "SETTINGS", action: "Upgrade: “AIU” scope replaced by Inter-university + AIU as governing body; old requirements kept as items to confirm" }, { type: "SYSTEM" });
      aiu++;
    }
  }
  void system;
  log(`Tournament settings: ${created} settings record(s) created, ${docs} required document(s) copied, ${aiu} tournament(s) moved off the old “AIU” scope (requirements kept, marked to confirm)`);
}

export const _internal = { isGlobalAdmin };

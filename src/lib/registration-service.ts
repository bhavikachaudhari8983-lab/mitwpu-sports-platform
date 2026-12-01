// Registration management, applicant side (Part 5): athletes registering themselves, institution representatives
// entering their own athletes and teams (through their delegation), and team managers registering their institution's
// teams. Every function re-checks on the server who may act; institution ids always come from the database (the
// athlete's record, the delegation, the manager's account), never from the browser.
// (Relative imports only.)
import { createHash } from "node:crypto";
import { prisma } from "./prisma";
import { ApiError } from "./api";
import { audit, type Actor } from "./audit";
import { can } from "./permissions";
import { getSettings } from "./settings";
import { eventIneligibility } from "./eligibility";
import { DOC_LABEL, DOC_TYPES, type DocType } from "./constants";
import { evaluateAutomatic, requirementApplies, type ConfigSnapshot, type Participant } from "./tournament-config-versions";
import { checkValue, fieldsFor, missingAnswers, type FormField } from "./registration-forms";
import {
  CLOSED, DRAFTS, HOLDING, announce, assertApplicant, label, loadSubject, findSubject, notifyReviewers, subjectKey, transition, updateSubject, viewerActor,
  type Kind, type RegStatus, type Subject, type Viewer,
} from "./registration-workflow";
import { assertMode, assertOpen, capacityProblem, contextOf, eventsPerParticipantProblem, institutionCheck, lockTournament, tournamentClosedProblem, windowState, type Context } from "./registration-rules";
import { newRegNumber } from "./entries";

const MAX_FILE = 10 * 1024 * 1024;
const ALLOWED_MIME = ["application/pdf", "image/jpeg", "image/png", "image/webp"];
const FORMAT_MIME: Record<string, string[]> = { PDF: ["application/pdf"], JPG: ["image/jpeg"], JPEG: ["image/jpeg"], PNG: ["image/png"], WEBP: ["image/webp"], IMAGE: ["image/jpeg", "image/png", "image/webp"] };

// ---------------------------------------------------------------- what applies to a registration
export function participantOf(s: Subject, ctx: Pick<Context, "t">): Participant {
  const host = ctx.t.hostInstitutionId;
  if (s.kind === "entry" && s.student) {
    const st = s.student;
    return { isHost: st.isOurUniversity || (!!s.institutionId && s.institutionId === host), studentType: st.studentType, dob: st.dob, institutionId: s.institutionId, profile: { aiuStudentId: st.aiuStudentId, nsrsId: st.nsrsId, apaarId: st.apaarId, prn: st.prn }, eventIds: [s.eventId] };
  }
  return { isHost: !!s.institutionId && s.institutionId === host, institutionId: s.institutionId, eventIds: [s.eventId] };
}
type Req = ConfigSnapshot["requirements"][number];
export function requirementsFor(s: Subject, ctx: Context): { uploads: Req[]; declarations: Req[] } {
  const who = participantOf(s, ctx);
  const target = s.kind === "entry" ? "PARTICIPANT" : "TEAM";
  const list = ctx.config.requirements.filter((r) => r.appliesTo === target && requirementApplies(r, who, ctx.config.events));
  return { uploads: list.filter((r) => r.kind === "DOCUMENT" || r.kind === "FORM"), declarations: list.filter((r) => r.kind === "DECLARATION" || r.kind === "CONSENT") };
}
export function formFor(s: Subject, ctx: Context, who: "APPLICANT" | "REVIEWERS" | "ALL" = "APPLICANT"): FormField[] {
  return fieldsFor(ctx.config.formFields ?? [], s.kind, { id: s.eventId, sportId: s.event.sportId, gender: s.event.gender }, who);
}

export type DocLine = { key: string; label: string; requirementId: string | null; fieldKey: string | null; mandatory: boolean; formats: string | null; fromProfile: boolean; doc: { id: string; originalName: string; status: string; reviewNote: string | null; createdAt: Date; expiresAt: Date | null } | null; history: number };
/** Every document this registration needs (tournament requirements + file fields) and what has been provided. */
export async function documentChecklist(s: Subject, ctx: Context): Promise<DocLine[]> {
  const { uploads } = requirementsFor(s, ctx);
  const fileFields = formFor(s, ctx).filter((f) => f.fieldType === "FILE");
  const docs = await prisma.registrationDocument.findMany({ where: subjectKey(s), orderBy: { createdAt: "desc" } });
  const profile = s.kind === "entry" && s.studentId ? await prisma.document.findMany({ where: { studentId: s.studentId }, select: { type: true } }) : [];
  const out: DocLine[] = [];
  for (const r of uploads) {
    const mine = docs.filter((d) => d.requirementId === r.id);
    const cur = mine.find((d) => d.status !== "REPLACED") ?? null;
    const fromProfile = !cur && !!r.docType && (DOC_TYPES as readonly string[]).includes(r.docType) && profile.some((p) => p.type === r.docType);
    out.push({ key: `R:${r.id}`, label: r.name, requirementId: r.id, fieldKey: null, mandatory: r.mandatory, formats: r.formats, fromProfile, doc: cur && { id: cur.id, originalName: cur.originalName, status: cur.status, reviewNote: cur.reviewNote, createdAt: cur.createdAt, expiresAt: cur.expiresAt }, history: mine.length });
  }
  for (const f of fileFields) {
    const mine = docs.filter((d) => d.fieldKey === f.key);
    const cur = mine.find((d) => d.status !== "REPLACED") ?? null;
    out.push({ key: `F:${f.key}`, label: f.label, requirementId: null, fieldKey: f.key, mandatory: f.required, formats: null, fromProfile: false, doc: cur && { id: cur.id, originalName: cur.originalName, status: cur.status, reviewNote: cur.reviewNote, createdAt: cur.createdAt, expiresAt: cur.expiresAt }, history: mine.length });
  }
  return out;
}
export const docProvided = (d: DocLine) => d.fromProfile || (!!d.doc && d.doc.status !== "REJECTED" && d.doc.status !== "NEEDS_CORRECTION" && !(d.doc.expiresAt && d.doc.expiresAt < new Date()));
export const missingDocs = (lines: DocLine[]) => lines.filter((d) => d.mandatory && !docProvided(d));

export async function answersOf(s: Pick<Subject, "kind" | "id">): Promise<Map<string, unknown>> {
  const rows = await prisma.registrationResponse.findMany({ where: subjectKey(s) });
  return new Map(rows.map((r) => [r.fieldKey, JSON.parse(r.value) as unknown]));
}

// ---------------------------------------------------------------- editing rules
async function openCorrection(s: Pick<Subject, "kind" | "id">) {
  return prisma.registrationCorrection.findFirst({ where: { ...subjectKey(s), status: { in: ["OPEN", "EXPIRED"] } }, orderBy: { createdAt: "desc" } });
}
type EditScope = { all: boolean; fields: Set<string>; documents: Set<string>; anyDocument: boolean };
/** What the applicant may change right now: everything in a draft; only the named items during a correction; only
 *  documents while documents are pending; nothing otherwise. */
async function editScope(s: Subject): Promise<EditScope> {
  if (DRAFTS.includes(s.status)) return { all: true, fields: new Set(), documents: new Set(), anyDocument: true };
  if (s.status === "PENDING_DOCUMENTS") return { all: false, fields: new Set(), documents: new Set(), anyDocument: true };
  if (s.status === "CORRECTION_REQUESTED") {
    const c = await openCorrection(s);
    if (!c || c.status !== "OPEN") throw new ApiError(409, "The correction deadline has passed. Contact the organiser.");
    return { all: false, fields: new Set(JSON.parse(c.fields) as string[]), documents: new Set(JSON.parse(c.documents) as string[]), anyDocument: false };
  }
  throw new ApiError(409, `This registration is ${label(s.status).toLowerCase()}, so it can't be changed.`);
}
function assertNotClosed(s: Subject) {
  const p = s.event.tournament ? tournamentClosedProblem(s.event.tournament) : null;
  if (p) throw new ApiError(409, p);
}

// ---------------------------------------------------------------- available tournaments (athletes)
/** Tournaments an athlete could register for now or soon, with what each requires and why an event isn't open to them. */
export async function availableForStudent(studentId: string) {
  const st = await prisma.student.findUnique({ where: { id: studentId }, select: { id: true, status: true, gender: true, dob: true, institutionId: true, isOurUniversity: true } });
  if (!st) throw new ApiError(404, "Profile not found.");
  const settings = await getSettings();
  const tournaments = await prisma.tournament.findMany({
    where: { hasRegistration: true, visibility: { not: "PRIVATE" }, status: { in: ["PUBLISHED", "REGISTRATION_OPEN", "REGISTRATION_CLOSED", "ACTIVE"] } },
    include: { events: { where: { active: true }, include: { sport: true, ageCategory: true }, orderBy: [{ sport: { name: "asc" } }, { name: "asc" }] } },
    orderBy: { startDate: "asc" },
  });
  const mine = await prisma.registration.findMany({ where: { studentId }, select: { id: true, eventId: true, status: true } });
  const out = [];
  for (const t of tournaments) {
    const ctx = await contextOf(t.id);
    const w = windowState(ctx);
    const inst = await institutionCheck(ctx, st.institutionId, st.isOurUniversity);
    const individual = ctx.modes.includes("INDIVIDUAL");
    const { uploads, declarations } = { uploads: ctx.config.requirements.filter((r) => r.appliesTo === "PARTICIPANT" && (r.kind === "DOCUMENT" || r.kind === "FORM")), declarations: ctx.config.requirements.filter((r) => r.appliesTo === "PARTICIPANT" && (r.kind === "DECLARATION" || r.kind === "CONSENT")) };
    const events = t.events.map((e) => {
      const existing = mine.find((m) => m.eventId === e.id);
      const why = e.sport.isTeam ? "Team event: entered by your team manager or institution" : eventIneligibility(e, { gender: st.gender, dob: st.dob, cutoff: t.ageCutoffDate || settings.ageCutoffDate });
      return { id: e.id, name: e.name, sport: e.sport.name, gender: e.gender, ageCategory: e.ageCategory?.name ?? null, team: e.sport.isTeam, unavailable: why, registration: existing ? { id: existing.id, status: existing.status } : null };
    });
    out.push({
      id: t.id, name: t.name, slug: t.slug, startDate: t.startDate, endDate: t.endDate, opensAt: t.registrationOpensAt, closesAt: t.registrationClosesAt, lateUntil: w.lateUntil, late: w.late,
      problem: w.problem ?? (individual ? null : "This tournament takes registrations through teams or institutions only.") ?? inst.problem,
      institutionProblem: inst.problem, individual,
      requirements: uploads.map((r) => ({ name: r.name, mandatory: r.mandatory })), declarations: declarations.map((r) => r.name),
      criteria: ctx.config.criteria.map((c) => ({ name: c.name, ruleSource: c.ruleSource })), deadlines: ctx.config.deadlines,
      formFields: (ctx.config.formFields ?? []).filter((f) => f.visibility === "APPLICANT" && f.appliesTo !== "TEAM").length,
      events,
    });
  }
  return { profileReady: !["DRAFT", "REJECTED"].includes(st.status), profileStatus: st.status, tournaments: out };
}

// ---------------------------------------------------------------- starting registrations
async function recordStart(s: { kind: Kind; id: string }, actor: Actor, summary: string, studentId: string | null, ip: string | null) {
  await prisma.registrationHistory.create({ data: { ...subjectKey(s), fromStatus: "NONE", toStatus: "DRAFT", reason: "Registration started", actorId: actor.type === "SYSTEM" ? null : actor.id, actorName: actor.type === "SYSTEM" ? "System" : actor.name, actorType: actor.type } });
  await audit({ actor, action: s.kind === "entry" ? "REGISTRATION_CHANGED" : "TEAM_CHANGED", studentId, entityType: s.kind === "entry" ? "Registration" : "Team", entityId: s.id, summary, ip });
}
async function eventOf(eventId: string) {
  const ev = await prisma.event.findUnique({ where: { id: eventId }, include: { sport: true, tournament: true, ageCategory: true } });
  if (!ev || !ev.tournamentId || !ev.tournament) throw new ApiError(404, "Event not found.");
  if (!ev.active || !ev.sport.active) throw new ApiError(409, "This event is no longer available.");
  return ev as typeof ev & { tournamentId: string; tournament: NonNullable<typeof ev.tournament> };
}
async function eligibleForEvent(ev: Awaited<ReturnType<typeof eventOf>>, st: { gender: string | null; dob: string | null }) {
  const why = eventIneligibility(ev, { gender: st.gender, dob: st.dob, cutoff: ev.tournament.ageCutoffDate || (await getSettings()).ageCutoffDate });
  if (why) throw new ApiError(409, why);
}

/** An athlete starts (or continues) their own registration for an individual event. Repeating it returns the same draft. */
export async function startEntry(studentId: string, eventId: string, viewer: Viewer & { type: "STUDENT" }, ip: string | null) {
  const st = await prisma.student.findUnique({ where: { id: studentId }, select: { id: true, status: true, gender: true, dob: true, institutionId: true, isOurUniversity: true, accountStatus: true } });
  if (!st || st.id !== viewer.id) throw new ApiError(404, "Profile not found.");
  if (st.accountStatus !== "ACTIVE") throw new ApiError(403, "Your account is not active.");
  if (st.status === "DRAFT") throw new ApiError(409, "Finish and submit your athlete profile first: identity and documents are checked once for every tournament.");
  if (st.status === "REJECTED") throw new ApiError(409, "Your athlete profile was rejected. Contact the sports office.");
  const ev = await eventOf(eventId);
  if (ev.sport.isTeam) throw new ApiError(409, "Team events are entered by your team manager or your institution.");
  const existing = await prisma.registration.findUnique({ where: { studentId_eventId: { studentId, eventId } }, select: { id: true, status: true } });
  if (existing) {
    if ((DRAFTS as readonly string[]).includes(existing.status)) return { id: existing.id, resumed: true };
    throw new ApiError(409, `You already have a registration for this event (${label(existing.status).toLowerCase()}).${existing.status === "WITHDRAWN" || existing.status === "CANCELLED" ? " Ask the organiser if you want to enter again." : ""}`);
  }
  const ctx = await contextOf(ev.tournamentId);
  assertOpen(ctx);
  assertMode(ctx, "INDIVIDUAL");
  const inst = await institutionCheck(ctx, st.institutionId, st.isOurUniversity);
  if (inst.problem) throw new ApiError(409, inst.problem);
  await eligibleForEvent(ev, st);
  const many = await eventsPerParticipantProblem(ctx, studentId);
  if (many) throw new ApiError(409, many);
  try {
    const r = await prisma.registration.create({ data: { studentId, eventId, tournamentId: ev.tournamentId, type: "INDIVIDUAL", status: "DRAFT", institutionId: st.institutionId, delegationId: inst.delegationId } });
    await recordStart({ kind: "entry", id: r.id }, viewerActor(viewer), `Registration started: ${ev.sport.name} · ${ev.name}`, studentId, ip);
    return { id: r.id, resumed: false };
  } catch (e) {
    // Two clicks at once: the unique (athlete, event) index keeps one; return it.
    const again = await prisma.registration.findUnique({ where: { studentId_eventId: { studentId, eventId } }, select: { id: true, status: true } });
    if (again && (DRAFTS as readonly string[]).includes(again.status)) return { id: again.id, resumed: true };
    throw e;
  }
}

async function delegationForRep(delegationId: string, v: Viewer, perm: "registrations.create" | "registrations.view") {
  if (v.type !== "STAFF") throw new ApiError(404, "Delegation not found.");
  const d = await prisma.delegation.findUnique({ where: { id: delegationId }, include: { institution: { select: { officialName: true, status: true } }, events: true } });
  if (!d || !(await can({ id: v.id, role: v.role }, "registrations.view", { institutionId: d.institutionId }))) throw new ApiError(404, "Delegation not found.");
  if (!(await can({ id: v.id, role: v.role }, perm, { institutionId: d.institutionId }))) throw new ApiError(403, "Your institution can't make registrations right now (it must be verified and you must be an approved representative).");
  return d;
}
const DELEGATION_LIVE = ["INVITATION_ACCEPTED", "REGISTRATION_IN_PROGRESS", "SUBMITTED", "PENDING_VERIFICATION", "CORRECTION_REQUESTED", "INCOMPLETE", "APPROVED"];

/** An institution's representative enters one of the institution's own athletes into an individual event. */
export async function startInstitutionEntry(delegationId: string, studentId: string, eventId: string, v: Viewer, ip: string | null) {
  const d = await delegationForRep(delegationId, v, "registrations.create");
  if (!DELEGATION_LIVE.includes(d.status)) throw new ApiError(409, `The delegation is ${d.status.toLowerCase().replace(/_/g, " ")}, so it can't add registrations.`);
  const st = await prisma.student.findUnique({ where: { id: studentId }, select: { id: true, status: true, gender: true, dob: true, institutionId: true, fullName: true } });
  // The athlete must belong to THIS institution (from the athlete's record): never trust the institution in the request.
  if (!st || st.institutionId !== d.institutionId) throw new ApiError(404, "No athlete of your institution has this record.");
  if (st.status === "DRAFT" || st.status === "REJECTED") throw new ApiError(409, `${st.fullName ?? "This athlete"} must have a submitted athlete profile first.`);
  const ev = await eventOf(eventId);
  if (ev.tournamentId !== d.tournamentId) throw new ApiError(404, "Event not found.");
  if (ev.sport.isTeam) throw new ApiError(409, "Team events are entered as teams.");
  if (d.events.length && !d.events.some((e) => e.eventId === ev.id)) throw new ApiError(409, "Add this event to your delegation first.");
  const existing = await prisma.registration.findUnique({ where: { studentId_eventId: { studentId, eventId } }, select: { id: true, status: true, type: true } });
  if (existing) {
    if ((DRAFTS as readonly string[]).includes(existing.status) && existing.type === "DELEGATION") return { id: existing.id, resumed: true };
    throw new ApiError(409, `${st.fullName ?? "This athlete"} already has a registration for this event (${label(existing.status).toLowerCase()}).`);
  }
  const ctx = await contextOf(ev.tournamentId);
  assertOpen(ctx);
  assertMode(ctx, "DELEGATION");
  const inst = await institutionCheck(ctx, d.institutionId, false);
  if (inst.problem) throw new ApiError(409, inst.problem);
  await eligibleForEvent(ev, st);
  const many = await eventsPerParticipantProblem(ctx, studentId);
  if (many) throw new ApiError(409, many);
  const r = await prisma.registration.create({ data: { studentId, eventId, tournamentId: ev.tournamentId, type: "DELEGATION", status: "DRAFT", institutionId: d.institutionId, delegationId: d.id, createdById: v.id } });
  await recordStart({ kind: "entry", id: r.id }, viewerActor(v), `Registration started by ${d.institution.officialName}: ${st.fullName} · ${ev.name}`, studentId, ip);
  return { id: r.id, resumed: false };
}

/** Athletes of the representative's institution (minimal details) — the only people they can enter. */
export async function institutionAthletes(delegationId: string, v: Viewer) {
  const d = await delegationForRep(delegationId, v, "registrations.view");
  return prisma.student.findMany({ where: { institutionId: d.institutionId, status: { notIn: ["DRAFT", "REJECTED"] } }, select: { id: true, fullName: true, sportsId: true, gender: true, status: true }, orderBy: { fullName: "asc" }, take: 500 });
}

/** A team manager (their own institution) or an institution representative (through the delegation) registers a team. */
export async function registerTeam(input: { eventId: string; name: string; shortName: string; delegationId?: string | null; coachName?: string | null; contactPhone?: string | null }, v: Viewer, ip: string | null) {
  if (v.type !== "STAFF") throw new ApiError(403, "Teams are registered by team managers or institution representatives.");
  let institutionId: string, delegationId: string | null = null, managerId: string | null = null, instName = "";
  if (!input.delegationId) {
    if (v.role !== "TEAM_MANAGER") throw new ApiError(400, "Choose your delegation.", { delegationId: "Required" });
    const u = await prisma.staffUser.findUnique({ where: { id: v.id }, select: { active: true, institutionId: true, institutionRef: { select: { officialName: true } } } });
    if (!u?.active) throw new ApiError(403, "Your account is not active.");
    if (!u.institutionId) throw new ApiError(409, "Your team-manager account isn't linked to an institution record yet. Ask the organiser to link it.");
    institutionId = u.institutionId; managerId = v.id; instName = u.institutionRef?.officialName ?? "";
  } else {
    const d = await delegationForRep(input.delegationId, v, "registrations.create");
    if (!DELEGATION_LIVE.includes(d.status)) throw new ApiError(409, `The delegation is ${d.status.toLowerCase().replace(/_/g, " ")}, so it can't add teams.`);
    institutionId = d.institutionId; delegationId = d.id; instName = d.institution.officialName;
    if (d.events.length && !d.events.some((e) => e.eventId === input.eventId)) throw new ApiError(409, "Add this event to your delegation first.");
  }
  const ev = await eventOf(input.eventId);
  if (!ev.sport.isTeam) throw new ApiError(409, `${ev.sport.name} is an individual sport: athletes are entered one by one.`);
  const ctx = await contextOf(ev.tournamentId);
  if (input.delegationId && (await prisma.delegation.findUnique({ where: { id: input.delegationId }, select: { tournamentId: true } }))?.tournamentId !== ev.tournamentId) throw new ApiError(404, "Event not found.");
  assertOpen(ctx);
  assertMode(ctx, "TEAM");
  const inst = await institutionCheck(ctx, institutionId, false);
  if (inst.problem) throw new ApiError(409, inst.problem);
  delegationId ??= inst.delegationId;
  const name = input.name.trim();
  if (await prisma.team.findFirst({ where: { eventId: ev.id, name } })) throw new ApiError(409, "A team with this name is already in the event.", { name: "Already used" });
  const t = await prisma.team.create({
    data: { eventId: ev.id, tournamentId: ev.tournamentId, name, shortName: input.shortName.trim().toUpperCase(), institutionId, collegeName: instName || null, managerId, delegationId, createdById: v.id, coachName: input.coachName?.trim() || null, contactPhone: input.contactPhone?.trim() || null, status: "DRAFT", regNumber: await newRegNumber("TEAM") },
  });
  await recordStart({ kind: "team", id: t.id }, viewerActor(v), `Team registration started: ${t.name} (${instName}) for ${ev.sport.name} · ${ev.name}`, null, ip);
  const { notifyStaff: ns, reviewersOf: ro } = await import("./staff-notifications");
  await ns(await ro(ev.tournamentId), { kind: "TEAM", title: `Team created: ${t.name}`, body: `${instName} — ${ev.sport.name} · ${ev.name}`, link: `/admin/tournaments/${ev.tournamentId}/teams/${t.id}`, tournamentId: ev.tournamentId });
  return { id: t.id };
}

// ---------------------------------------------------------------- editing
/** Saves answers (partial saves are fine in a draft; required ones are checked on submission). */
export async function saveAnswers(kind: Kind, id: string, answers: Record<string, unknown>, v: Viewer, ip: string | null) {
  const s = await loadSubject(kind, id);
  await assertApplicant(s, v, "registrations.edit");
  assertNotClosed(s);
  const scope = await editScope(s);
  const ctx = await contextOf(s.tournamentId!);
  const fields = formFor(s, ctx);
  const byKey = new Map(fields.map((f) => [f.key, f]));
  const keys = Object.keys(answers);
  if (keys.length > 100) throw new ApiError(400, "Too many answers.");
  const writes: Array<{ f: FormField; value: unknown }> = [];
  for (const k of keys) {
    const f = byKey.get(k);
    if (!f) throw new ApiError(400, "That question isn't part of this registration form.", { [k]: "Unknown question" });
    if (f.fieldType === "FILE") throw new ApiError(400, `${f.label}: upload the file instead.`, { [k]: "Upload" });
    if (!scope.all && !scope.fields.has(k)) throw new ApiError(409, `${f.label} can't be changed now${s.status === "CORRECTION_REQUESTED" ? ": the reviewer didn't ask for it" : ""}.`, { [k]: "Locked" });
    writes.push({ f, value: checkValue(f, answers[k]) });
  }
  const who = v.id;
  await prisma.$transaction(writes.map(({ f, value }) => {
    const where = s.kind === "entry" ? { registrationId_fieldId: { registrationId: s.id, fieldId: f.id } } : { teamId_fieldId: { teamId: s.id, fieldId: f.id } };
    return prisma.registrationResponse.upsert({ where, create: { ...subjectKey(s), fieldId: f.id, fieldKey: f.key, value: JSON.stringify(value), updatedById: who }, update: { value: JSON.stringify(value), updatedById: who } });
  }));
  if (s.status === "DRAFT" && writes.length) await transition(s, "STARTED", { actor: viewerActor(v), reason: null, notes: "Answers saved", quiet: true });
  if (writes.length) await audit({ actor: viewerActor(v), action: "REGISTRATION_CHANGED", studentId: s.studentId, entityType: s.kind === "entry" ? "Registration" : "Team", entityId: s.id, summary: `Answers saved (${writes.map((w) => w.f.key).join(", ")})`, ip });
  return { saved: writes.length };
}

export async function saveTeamDetails(teamId: string, input: { name?: string; shortName?: string; coachName?: string | null; contactPhone?: string | null }, v: Viewer, ip: string | null) {
  const s = await loadSubject("team", teamId);
  await assertApplicant(s, v, "registrations.edit");
  assertNotClosed(s);
  const scope = await editScope(s);
  if (!scope.all && !scope.fields.has("DETAILS")) throw new ApiError(409, "The team details can't be changed now.");
  const data: Record<string, string | null> = {};
  if (input.name !== undefined) {
    const name = input.name.trim();
    if (name.length < 2 || name.length > 60) throw new ApiError(400, "Enter the team name (2–60 characters).", { name: "Invalid" });
    if (name !== s.name && (await prisma.team.findFirst({ where: { eventId: s.eventId, name, NOT: { id: s.id } } }))) throw new ApiError(409, "A team with this name is already in the event.", { name: "Already used" });
    data.name = name;
  }
  if (input.shortName !== undefined) {
    if (!/^[A-Za-z0-9]{2,5}$/.test(input.shortName.trim())) throw new ApiError(400, "Short name: 2–5 letters or digits.", { shortName: "Invalid" });
    data.shortName = input.shortName.trim().toUpperCase();
  }
  if (input.coachName !== undefined) data.coachName = input.coachName?.trim().slice(0, 80) || null;
  if (input.contactPhone !== undefined) data.contactPhone = input.contactPhone?.trim().slice(0, 20) || null;
  await prisma.team.update({ where: { id: s.id }, data });
  if (s.status === "DRAFT") await transition(s, "STARTED", { actor: viewerActor(v), notes: "Team details saved", quiet: true });
  await audit({ actor: viewerActor(v), action: "TEAM_CHANGED", entityType: "Team", entityId: s.id, summary: `Team details changed: ${Object.keys(data).join(", ")}`, ip });
}


/** Adds, removes or names the captain of a team member — through the squad rules (Part 7). */
export async function teamMember(teamId: string, op: "add" | "remove" | "captain", target: { studentId?: string; sportsId?: string }, v: Viewer, ip: string | null) {
  const sq = await import("./squad-management");
  if (op === "add") { await sq.addPlayer(teamId, target, {}, v, ip); return; }
  const st = target.studentId ? { id: target.studentId } : target.sportsId ? await prisma.student.findUnique({ where: { sportsId: target.sportsId.trim().toUpperCase() }, select: { id: true } }) : null;
  if (!st) throw new ApiError(404, "No athlete has this record.", { sportsId: "Not found" });
  if (op === "remove") await sq.removePlayer(teamId, st.id, null, v, ip);
  else await sq.setLeader(teamId, "CAPTAIN", st.id, v, ip);
}

// ---------------------------------------------------------------- documents and declarations
export async function uploadRegistrationDocument(kind: Kind, id: string, target: { requirementId?: string | null; fieldKey?: string | null }, file: { data: Uint8Array; name: string }, v: Viewer, ip: string | null) {
  const s = await loadSubject(kind, id);
  await assertApplicant(s, v, "registrations.manage_documents");
  assertNotClosed(s);
  const ctx = await contextOf(s.tournamentId!);
  const lines = await documentChecklist(s, ctx);
  const line = lines.find((l) => (target.requirementId && l.requirementId === target.requirementId) || (target.fieldKey && l.fieldKey === target.fieldKey));
  if (!line) throw new ApiError(400, "This registration doesn't ask for that document.");
  // A file a reviewer sent back (rejected, needs correction) or one that has expired can always be replaced while the
  // registration is live (Part 6 correction workflow); otherwise the registration's edit rules apply.
  const sentBack = !!line.doc && (line.doc.status === "REJECTED" || line.doc.status === "NEEDS_CORRECTION" || (!!line.doc.expiresAt && line.doc.expiresAt < new Date())) && !CLOSED.includes(s.status);
  if (!sentBack) {
    const scope = await editScope(s);
    if (!scope.all && !scope.anyDocument && !scope.documents.has(line.requirementId ?? line.fieldKey ?? "")) throw new ApiError(409, `${line.label} can't be changed now: the reviewer didn't ask for it.`);
  }
  if (!file.data.length) throw new ApiError(400, "The file is empty.");
  if (file.data.length > MAX_FILE) throw new ApiError(413, "The file is larger than 10 MB.");
  const { saveFile, sniffMime, StorageError } = await import("./storage");
  const mime = sniffMime(file.data);
  if (!mime || !ALLOWED_MIME.includes(mime)) throw new ApiError(415, "Upload a PDF, JPG, PNG or WEBP file.");
  if (line.formats) {
    const allowed = line.formats.toUpperCase().split(/[^A-Z]+/).filter(Boolean).flatMap((f) => FORMAT_MIME[f] ?? []);
    if (allowed.length && !allowed.includes(mime)) throw new ApiError(415, `${line.label} must be: ${line.formats}.`);
  }
  let key: string;
  try { key = await saveFile(file.data, mime); } catch (e) { if (e instanceof StorageError) throw new ApiError(503, "File storage is unavailable, so the file wasn't saved. Try again later."); throw e; }
  const actor = viewerActor(v);
  const doc = await prisma.$transaction(async (tx) => {
    const created = await tx.registrationDocument.create({ data: { ...subjectKey(s), requirementId: line.requirementId, fieldKey: line.fieldKey, label: line.label, storageKey: key, originalName: file.name.replace(/[^\w.\- ]/g, "_").slice(0, 100) || "document", mimeType: mime, size: file.data.length, sha256: createHash("sha256").update(file.data).digest("hex"), uploadedById: v.id, uploadedByType: v.type, uploadedByName: v.name } });
    // Earlier versions stay (marked replaced) so the history of what was submitted is kept.
    if (line.doc) await tx.registrationDocument.updateMany({ where: { ...subjectKey(s), id: { not: created.id }, status: { not: "REPLACED" }, ...(line.requirementId ? { requirementId: line.requirementId } : { fieldKey: line.fieldKey }) }, data: { status: "REPLACED", replacedById: created.id } });
    if (line.fieldKey) {
      const f = formFor(s, ctx).find((x) => x.key === line.fieldKey)!;
      const where = s.kind === "entry" ? { registrationId_fieldId: { registrationId: s.id, fieldId: f.id } } : { teamId_fieldId: { teamId: s.id, fieldId: f.id } };
      await tx.registrationResponse.upsert({ where, create: { ...subjectKey(s), fieldId: f.id, fieldKey: f.key, value: JSON.stringify(created.id), updatedById: v.id }, update: { value: JSON.stringify(created.id), updatedById: v.id } });
    }
    return created;
  });
  await audit({ actor, action: "REGISTRATION_DOCUMENT_UPLOADED", studentId: s.studentId, entityType: "RegistrationDocument", entityId: doc.id, summary: `${line.label} uploaded for ${s.regNumber ?? s.name}`, ip });
  await (await import("./verification")).syncForRegistration(s.kind, s.id, { actor });
  if (s.status === "DRAFT") await transition(s, "STARTED", { actor, notes: "Document uploaded", quiet: true });
  // Pending documents: once nothing required is missing, it goes back to the reviewers.
  if (s.status === "PENDING_DOCUMENTS" && !missingDocs(await documentChecklist(s, ctx)).length) {
    await transition(s, "PENDING_REVIEW", { actor, notes: "Requested documents provided", ip });
    await notifyReviewers(s, `Documents provided: ${s.regNumber ?? s.name}`, `${s.name} (${s.event.name}) uploaded the missing documents.`);
  }
  return { id: doc.id };
}

export async function acceptDeclaration(kind: Kind, id: string, target: { requirementId?: string | null }, v: Viewer, ip: string | null) {
  const s = await loadSubject(kind, id);
  await assertApplicant(s, v, "registrations.edit");
  assertNotClosed(s);
  const scope = await editScope(s);
  if (!scope.all && !scope.fields.has(`DECLARATION:${target.requirementId}`)) throw new ApiError(409, "Declarations can't be changed now.");
  const ctx = await contextOf(s.tournamentId!);
  const r = requirementsFor(s, ctx).declarations.find((x) => x.id === target.requirementId);
  if (!r) throw new ApiError(400, "This registration doesn't ask for that declaration.");
  if (await prisma.registrationDeclaration.findFirst({ where: { ...subjectKey(s), requirementId: r.id } })) return { already: true };
  await prisma.registrationDeclaration.create({ data: { ...subjectKey(s), requirementId: r.id, text: `${r.name}${r.description ? `: ${r.description}` : ""}`.slice(0, 4000), acceptedById: v.id, acceptedByType: v.type, acceptedByName: v.name } });
  if (s.status === "DRAFT") await transition(s, "STARTED", { actor: viewerActor(v), notes: "Declaration accepted", quiet: true });
  await audit({ actor: viewerActor(v), action: "REGISTRATION_CHANGED", studentId: s.studentId, entityType: s.kind === "entry" ? "Registration" : "Team", entityId: s.id, summary: `Declaration accepted: ${r.name}`, ip });
  await (await import("./verification")).syncForRegistration(s.kind, s.id, { actor: viewerActor(v) });
  return { already: false };
}

// ---------------------------------------------------------------- readiness
/** Everything that stops submission, keyed for the form. Empty = ready. */
export async function submitProblems(s: Subject, ctx: Context): Promise<Record<string, string>> {
  const errors: Record<string, string> = {};
  const fields = formFor(s, ctx);
  const answers = await answersOf(s);
  for (const f of missingAnswers(fields, answers)) errors[f.key] = f.fieldType === "DECLARATION" ? `Accept: ${f.label}` : f.fieldType === "FILE" ? `Upload: ${f.label}` : `Answer: ${f.label}`;
  for (const d of missingDocs(await documentChecklist(s, ctx))) errors[d.key] = d.doc?.status === "REJECTED" ? `Replace the rejected file: ${d.label}` : `Upload: ${d.label}`;
  const declared = await prisma.registrationDeclaration.findMany({ where: subjectKey(s), select: { requirementId: true } });
  for (const r of requirementsFor(s, ctx).declarations) if (r.mandatory && !declared.some((d) => d.requirementId === r.id)) errors[`D:${r.id}`] = `Accept: ${r.name}`;
  if (s.kind === "entry" && s.student) {
    const why = eventIneligibility(s.event, { gender: s.student.gender, dob: s.student.dob, cutoff: s.event.tournament?.ageCutoffDate || (await getSettings()).ageCutoffDate });
    if (why) errors.event = why;
    // An age outside the configured range can't be fixed later, so it stops submission (with the cut-off explained).
    // Other gaps (e.g. an ID the rules ask for) are handled by verification as corrections (Part 6).
    for (const f of await evaluateAutomatic(ctx.config, participantOf(s, ctx))) if (f.handling === "BLOCK" && ctx.config.criteria.find((c) => c.name === f.criterion)?.kind === "AGE_RANGE") errors[`eligibility.${f.criterion}`] = f.message;
    if (["DRAFT", "REJECTED"].includes(s.student.status)) errors.profile = "The athlete profile must be submitted first.";
  }
  if (s.kind === "team") {
    // Part 7: the squad's own validation decides (sizes, placement, captaincy, positions, players, documents, deadline).
    const { validateSquad } = await import("./squad-management");
    for (const b of (await validateSquad(s.id)).blocking) errors[`squad.${b.key}`] = `${b.label}: ${b.detail}`;
  }
  return errors;
}

function snapshotOf(s: Subject, answers: Map<string, unknown>, docs: Array<{ id: string; label: string; status: string; sha256: string }>, decl: Array<{ requirementId: string | null; text: string; acceptedAt: Date }>) {
  return JSON.stringify({
    event: { id: s.eventId, name: s.event.name, sport: s.event.sport.name }, institutionId: s.institutionId, delegationId: s.delegationId,
    answers: Object.fromEntries(answers), documents: docs, declarations: decl,
    ...(s.kind === "team" ? { team: { name: s.name, shortName: s.shortName, coachName: s.coachName, contactPhone: s.contactPhone, captainId: s.captainId, members: s.members.map((m) => ({ studentId: m.studentId, name: m.student.fullName, sportsId: m.student.sportsId })) } } : { athlete: { studentId: s.studentId, name: s.student?.fullName } }),
  });
}
async function freezeSubmission(tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0], s: Subject, kind: "SUBMITTED" | "RESUBMITTED", v: Viewer) {
  const [answers, docs, decl] = await Promise.all([
    tx.registrationResponse.findMany({ where: subjectKey(s) }).then((rows) => new Map(rows.map((r) => [r.fieldKey, JSON.parse(r.value) as unknown]))),
    tx.registrationDocument.findMany({ where: { ...subjectKey(s), status: { not: "REPLACED" } }, select: { id: true, label: true, status: true, sha256: true } }),
    tx.registrationDeclaration.findMany({ where: subjectKey(s), select: { requirementId: true, text: true, acceptedAt: true } }),
  ]);
  const last = await tx.registrationSubmission.findFirst({ where: subjectKey(s), orderBy: { version: "desc" }, select: { version: true } });
  await tx.registrationSubmission.create({ data: { ...subjectKey(s), version: (last?.version ?? 0) + 1, kind, snapshot: snapshotOf(s, answers, docs, decl), submittedById: v.id, submittedByName: v.name } });
}

// ---------------------------------------------------------------- submit / resubmit / withdraw
/** Submits a draft. Capacity is checked under the tournament lock: when full, it is waitlisted (if the tournament has a
 *  waitlist) or refused. Submitting never approves anything: a reviewer or a verification step must act afterwards. */
export async function submitRegistration(kind: Kind, id: string, v: Viewer, ip: string | null) {
  const s = await loadSubject(kind, id);
  const role = await assertApplicant(s, v, "registrations.submit");
  if (!DRAFTS.includes(s.status)) throw new ApiError(409, `This registration has already been submitted (${label(s.status).toLowerCase()}).`);
  if (!s.tournamentId) throw new ApiError(409, "This event isn't part of a tournament.");
  const ctx = await contextOf(s.tournamentId);
  const w = assertOpen(ctx);
  assertMode(ctx, s.kind === "team" ? "TEAM" : s.type === "DELEGATION" ? "DELEGATION" : "INDIVIDUAL");
  const inst = await institutionCheck(ctx, s.institutionId, s.kind === "entry" ? !!s.student?.isOurUniversity : false);
  if (inst.problem) throw new ApiError(409, inst.problem);
  const errors = await submitProblems(s, ctx);
  if (Object.keys(errors).length) throw new ApiError(400, "Some required information is missing.", errors);
  const regNumber = s.regNumber ?? (await newRegNumber(s.kind === "team" ? "TEAM" : "REG"));
  const actor = viewerActor(v);
  const now = new Date();
  const expiry = ctx.reg.waitlistExpiryDays ? new Date(now.getTime() + ctx.reg.waitlistExpiryDays * 86_400_000) : null;
  const result = await prisma.$transaction(async (tx) => {
    await lockTournament(tx, ctx.t.id);
    const fresh = await findSubject(kind, id, tx);
    if (!fresh || !DRAFTS.includes(fresh.status)) throw new ApiError(409, "This registration has already been submitted.");
    const full = await capacityProblem(tx, ctx, fresh, fresh.event.maxEntries);
    if (full && !ctx.reg.waitlistEnabled) throw new ApiError(409, `${full} No more registrations can be accepted.`);
    const data = { submittedAt: now, late: w.late, configVersion: ctx.version, regNumber, delegationId: fresh.delegationId ?? inst.delegationId, ...(fresh.kind === "team" ? { lockedAt: now } : {}) };
    const steps: Array<[RegStatus, RegStatus]> = [];
    if (full) {
      const r = await transition(fresh, "WAITLISTED", { actor, reason: `${full} You're on the waitlist.`, data: { ...data, waitlistedAt: now, waitlistExpiresAt: expiry }, tx });
      if (r) steps.push([r.from, r.to]);
    } else {
      const a = await transition(fresh, "SUBMITTED", { actor, data, tx, notes: w.late ? "Late registration" : null });
      const b = await transition(fresh, "PENDING_REVIEW", { actor: { type: "SYSTEM" }, tx, notes: "Waiting for review" });
      if (a) steps.push([a.from, a.to]);
      if (b) steps.push([b.from, b.to]);
    }
    await freezeSubmission(tx, fresh, "SUBMITTED", v);
    // The institution itself made this registration, so its confirmation step is done.
    if (role === "INSTITUTION") await tx.registrationReview.create({ data: { ...subjectKey(fresh), stage: "INSTITUTION", decision: "PASSED", notes: "Submitted by the institution's representative", actorId: v.id, actorName: v.name, createdAt: new Date(now.getTime() + 1) } });
    return { fresh, steps, waitlisted: !!full };
  }, { timeout: 20_000 });
  const fresh = result.fresh;
  for (const [from, to] of result.steps) if (to !== "PENDING_REVIEW") await announce(fresh, from, to, { actor, ip });
  await audit({ actor, action: "REGISTRATION_SUBMITTED", studentId: fresh.studentId, entityType: kind === "entry" ? "Registration" : "Team", entityId: id, summary: `Registration ${regNumber} submitted (${fresh.event.sport.name} · ${fresh.event.name})${w.late ? " — late" : ""}${result.waitlisted ? " — waitlisted" : ""}`, ip });
  if (fresh.kind === "team") await (await import("./squad-management")).onTeamSubmitted(fresh.id, v);
  await notifyReviewers(fresh, `New registration: ${regNumber}`, `${fresh.name} — ${fresh.event.sport.name} · ${fresh.event.name}${result.waitlisted ? " (waitlisted: capacity reached)" : ""}.`);
  // Automatic eligibility results that don't block go to the reviewers as notes.
  if (fresh.kind === "entry") for (const f of await evaluateAutomatic(ctx.config, participantOf(fresh, ctx))) if (f.handling !== "BLOCK") await prisma.registrationReview.create({ data: { ...subjectKey(fresh), stage: "ELIGIBILITY", decision: "NOTE", notes: `${f.handling === "FLAG" ? "Flag" : "Warning"}: ${f.message}`, actorName: "System" } });
  return { status: fresh.status, regNumber, waitlisted: result.waitlisted };
}

/** Sends a corrected registration back to the reviewers (before the correction deadline). Earlier values are kept in
 *  the submission history; nothing is overwritten without a copy. */
export async function resubmitRegistration(kind: Kind, id: string, response: string, v: Viewer, ip: string | null) {
  const s = await loadSubject(kind, id);
  await assertApplicant(s, v, "registrations.resubmit");
  if (s.status !== "CORRECTION_REQUESTED") throw new ApiError(409, "Only registrations with a correction request can be resubmitted.");
  assertNotClosed(s);
  const c = await openCorrection(s);
  if (!c) throw new ApiError(409, "There is no open correction request.");
  if (c.status === "EXPIRED" || (c.deadline && c.deadline < new Date())) throw new ApiError(409, "The correction deadline has passed. Contact the organiser to extend it.");
  const text = response.trim();
  if (text.length < 2) throw new ApiError(400, "Say briefly what you changed.", { response: "Required" });
  const ctx = await contextOf(s.tournamentId!);
  const errors = await submitProblems(s, ctx);
  // Documents the reviewer asked for must be new uploads (after the request).
  const wanted = JSON.parse(c.documents) as string[];
  if (wanted.length) {
    const fresh = await prisma.registrationDocument.findMany({ where: { ...subjectKey(s), createdAt: { gt: c.createdAt }, status: { not: "REPLACED" } }, select: { requirementId: true, fieldKey: true } });
    for (const k of wanted) if (!fresh.some((d) => d.requirementId === k || d.fieldKey === k)) errors[`doc.${k}`] = "Upload the document the reviewer asked for.";
  }
  if (Object.keys(errors).length) throw new ApiError(400, "Some requested corrections are still missing.", errors);
  const actor = viewerActor(v);
  const now = new Date();
  await prisma.$transaction(async (tx) => {
    const fresh = await findSubject(kind, id, tx);
    if (!fresh || fresh.status !== "CORRECTION_REQUESTED") throw new ApiError(409, "This registration has already been resubmitted.");
    await transition(fresh, "RESUBMITTED", { actor, notes: text, data: { submittedAt: now, ...(fresh.kind === "team" ? { lockedAt: now } : {}) }, tx });
    await tx.registrationCorrection.update({ where: { id: c.id }, data: { status: "RESPONDED", response: text.slice(0, 2000), respondedAt: now, respondedByName: v.name } });
    await freezeSubmission(tx, fresh, "RESUBMITTED", v);
    if (fresh.type === "DELEGATION" || (fresh.kind === "team" && fresh.institutionId && !fresh.managerId)) await tx.registrationReview.create({ data: { ...subjectKey(fresh), stage: "INSTITUTION", decision: "PASSED", notes: "Resubmitted by the institution's representative", actorId: v.id, actorName: v.name, createdAt: new Date(now.getTime() + 1) } });
  });
  s.status = "RESUBMITTED"; s.rawStatus = "RESUBMITTED";
  await announce(s, "CORRECTION_REQUESTED", "RESUBMITTED", { actor, ip });
  await notifyReviewers(s, `Resubmitted: ${s.regNumber ?? s.name}`, `${s.name} answered the correction request: ${text.slice(0, 300)}`);
  return { status: "RESUBMITTED" as const };
}

/** Applicant withdraws (as the tournament allows), or discards a draft. Nothing is deleted. */
export async function withdrawRegistration(kind: Kind, id: string, reason: string, v: Viewer, ip: string | null) {
  const s = await loadSubject(kind, id);
  await assertApplicant(s, v, "registrations.withdraw");
  const why = reason.trim();
  if (why.length < 5) throw new ApiError(400, "Give a reason (at least 5 characters).", { reason: "Required" });
  const actor = viewerActor(v);
  if (DRAFTS.includes(s.status)) {
    await transition(s, "CANCELLED", { actor, reason: `Draft discarded: ${why}`, ip });
    return { status: "CANCELLED" as const };
  }
  if (CLOSED.includes(s.status)) throw new ApiError(409, `This registration is already ${label(s.status).toLowerCase()}.`);
  const ctx = await contextOf(s.tournamentId!);
  const rule = ctx.reg.withdrawal ?? "ALLOWED";
  if (rule === "NOT_ALLOWED") throw new ApiError(409, "This tournament doesn't let applicants withdraw. Contact the organiser.");
  if (rule === "BEFORE_APPROVAL" && s.status === "APPROVED") throw new ApiError(409, "Approved registrations can't be withdrawn by the applicant here. Contact the organiser.");
  if (rule === "NEEDS_APPROVAL" && s.status !== "WAITLISTED") {
    if (s.withdrawalRequestedAt) throw new ApiError(409, "You have already asked to withdraw. The organiser will decide.");
    await updateSubject(s, { withdrawalRequestedAt: new Date(), withdrawalReason: why.slice(0, 500) });
    await prisma.registrationReview.create({ data: { ...subjectKey(s), stage: "WITHDRAWAL", decision: "NOTE", notes: `Withdrawal requested: ${why}`, actorId: v.id, actorName: v.name } });
    await audit({ actor, action: "REGISTRATION_CHANGED", studentId: s.studentId, entityType: kind === "entry" ? "Registration" : "Team", entityId: id, summary: `Withdrawal requested: ${why}`, ip });
    await notifyReviewers(s, `Withdrawal requested: ${s.regNumber ?? s.name}`, `${s.name} asked to withdraw: ${why}`);
    return { status: s.status, requested: true };
  }
  await transition(s, "WITHDRAWN", { actor, reason: why, ip });
  await notifyReviewers(s, `Withdrawn: ${s.regNumber ?? s.name}`, `${s.name} withdrew from ${s.event.name}: ${why}`);
  return { status: "WITHDRAWN" as const };
}

// ---------------------------------------------------------------- reading (applicant side)
/** Everything the applicant side may see. Reviewer notes and staff-only fields are left out. */
export async function applicantDetail(kind: Kind, id: string, v: Viewer) {
  const s = await loadSubject(kind, id);
  const role = await assertApplicant(s, v, "registrations.view");
  const ctx = await contextOf(s.tournamentId!);
  const [answers, docs, declarations, corrections, history, submissions, canEdit] = await Promise.all([
    answersOf(s), documentChecklist(s, ctx), prisma.registrationDeclaration.findMany({ where: subjectKey(s) }),
    prisma.registrationCorrection.findMany({ where: subjectKey(s), orderBy: { createdAt: "desc" } }),
    prisma.registrationHistory.findMany({ where: subjectKey(s), orderBy: { createdAt: "asc" } }),
    prisma.registrationSubmission.findMany({ where: subjectKey(s), orderBy: { version: "desc" }, select: { version: true, kind: true, createdAt: true, submittedByName: true } }),
    applicantCan(s, v),
  ]);
  const { stepState, stepsFor } = await import("./registration-workflow");
  const st = await stepState(s, stepsFor(ctx.reg, s.kind));
  const { waitlistPosition } = await import("./registration-rules");
  return {
    s, role, ctx, fields: formFor(s, ctx), answers: Object.fromEntries(answers), docs, declarationsNeeded: requirementsFor(s, ctx).declarations, declarations,
    corrections, history: history.map((h) => ({ ...h, actorName: h.actorType === "STAFF" && role === "OWNER" ? "Reviewer" : h.actorName, notes: h.actorType === "STAFF" ? null : h.notes })),
    submissions, problems: DRAFTS.includes(s.status) || s.status === "CORRECTION_REQUESTED" ? await submitProblems(s, ctx) : {},
    steps: st, window: windowState(ctx), waitlistPosition: s.status === "WAITLISTED" ? await waitlistPosition(s) : null, can: canEdit,
    // Part 6: the athlete's verification case for this tournament (the participant's and institution's view).
    verification: s.kind === "entry" && s.studentId && s.tournamentId ? await (await import("./verification-actions")).caseForParticipant(s.tournamentId, s.studentId) : null,
    appealsEnabled: !!ctx.reg.appealsEnabled,
  };
}
async function applicantCan(s: Subject, v: Viewer) {
  const has = async (p: "registrations.edit" | "registrations.submit" | "registrations.resubmit" | "registrations.withdraw" | "registrations.manage_documents") => !!(await import("./registration-workflow").then((m) => m.applicantRole(s, v, p)));
  const [edit, submit, resubmit, withdraw, docs] = await Promise.all([has("registrations.edit"), has("registrations.submit"), has("registrations.resubmit"), has("registrations.withdraw"), has("registrations.manage_documents")]);
  return { edit, submit, resubmit, withdraw, docs };
}

/** Registrations visible to an athlete (their own entries, including ones their institution made). */
export async function myRegistrations(studentId: string) {
  return prisma.registration.findMany({ where: { studentId, tournamentId: { not: null } }, include: { event: { include: { sport: true, tournament: { select: { id: true, name: true, slug: true } } } } }, orderBy: { createdAt: "desc" } });
}

/** A representative's registrations for one delegation (entries and teams of their institution only). */
export async function delegationRegistrations(delegationId: string, v: Viewer) {
  const d = await delegationForRep(delegationId, v, "registrations.view");
  const [entries, teams] = await Promise.all([
    prisma.registration.findMany({ where: { tournamentId: d.tournamentId, institutionId: d.institutionId }, include: { student: { select: { fullName: true, sportsId: true } }, event: { include: { sport: true } } }, orderBy: { createdAt: "desc" } }),
    prisma.team.findMany({ where: { tournamentId: d.tournamentId, institutionId: d.institutionId }, include: { event: { include: { sport: true } }, _count: { select: { members: true } } }, orderBy: { createdAt: "desc" } }),
  ]);
  return { d, entries, teams };
}

export const HOLDING_STATUSES = HOLDING;
export { DOC_LABEL };
export type { DocType };

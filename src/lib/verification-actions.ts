// Verification actions (Part 6): officers' decisions on requirements, exemptions, assignment, institution
// confirmation, participants' responses to corrections, appeals, expiry, the dashboard and reports. Every action checks
// its permission in the case's tournament on the server; institution representatives act only for their institution.
// (Relative imports only.)
import type { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { ApiError } from "./api";
import { audit } from "./audit";
import { can, myInstitutionIds, type Permission } from "./permissions";
import { notifyStudent } from "./notifications";
import { notifyStaff, representativesOf, reviewersOf } from "./staff-notifications";
import { fromLegacyStatus } from "./tournament-lifecycle";
import { contextOf } from "./registration-rules";
import { viewerActor, type Viewer } from "./registration-workflow";
import { CASE_LABEL, ELIGIBILITY_LABEL, REQ_LABEL, syncCase, type ReqStatus } from "./verification";

const who = (v: Viewer) => ({ actorId: v.id, actorName: v.name, actorType: v.type });

async function loadCase(caseId: string) {
  const c = await prisma.verificationCase.findUnique({ where: { id: caseId }, include: { tournament: true, student: { select: { id: true, fullName: true, sportsId: true, status: true, institutionId: true } }, requirements: true } });
  if (!c) throw new ApiError(404, "Verification case not found.");
  return c;
}
type Case = Awaited<ReturnType<typeof loadCase>>;

/** Who the viewer is to this case. Unrelated people get 404 (nothing reveals that the case exists). */
export async function caseRole(c: Pick<Case, "tournamentId" | "studentId" | "institutionId">, v: Viewer): Promise<"STAFF" | "PARTICIPANT" | "INSTITUTION" | null> {
  if (v.type === "STUDENT") return v.id === c.studentId ? "PARTICIPANT" : null;
  if (await can({ id: v.id, role: v.role }, "verification.view", { tournamentId: c.tournamentId })) return "STAFF";
  if (c.institutionId && (await can({ id: v.id, role: v.role }, "registrations.view", { institutionId: c.institutionId }))) return "INSTITUTION";
  return null;
}
async function assertStaff(c: Case, v: Viewer, perm: Permission) {
  if (v.type !== "STAFF" || !(await can({ id: v.id, role: v.role }, "verification.view", { tournamentId: c.tournamentId }))) throw new ApiError(404, "Verification case not found.");
  if (!(await can({ id: v.id, role: v.role }, perm, { tournamentId: c.tournamentId }))) {
    await audit({ actor: viewerActor(v), action: "ACCESS_DENIED", outcome: "DENIED", entityType: "VerificationCase", entityId: c.id, summary: `Access denied: ${perm}`, details: { permission: perm } }).catch(() => {});
    throw new ApiError(403, "You do not have permission to do this.");
  }
}
/** Decisions are refused once the tournament is cancelled, archived or completed (the record stays readable). */
function assertOpen(c: Case) {
  const stage = fromLegacyStatus(c.tournament.status, c.tournament.registrationClosesAt);
  if (["CANCELLED", "ARCHIVED", "COMPLETED", "CERTIFICATES_ISSUED", "RESULTS_VERIFIED"].includes(stage)) throw new ApiError(409, `${c.tournament.name} is ${stage === "CANCELLED" ? "cancelled" : stage === "ARCHIVED" ? "archived" : "finished"}; its verification records are kept as they are.`);
}
const req = (c: Case, id: string) => {
  const r = c.requirements.find((x) => x.id === id && x.active);
  if (!r) throw new ApiError(404, "Requirement not found.");
  return r;
};

// ---------------------------------------------------------------- officer decisions
export const DECISIONS = ["VERIFIED", "REJECTED", "NEEDS_CORRECTION", "INELIGIBLE", "UNDER_REVIEW", "NOT_APPLICABLE", "EXEMPT"] as const;
export type Decision = (typeof DECISIONS)[number];

/**
 * An officer decides one requirement. Documents are decided on the document itself (the requirement follows it).
 * Overruling an automatic result, exempting or marking not applicable needs `verification.override` and a reason.
 * The desk's profile check and the registration check are decided at the desk / by the registration, not here.
 */
export async function decideRequirement(caseId: string, requirementId: string, decision: Decision, comments: string | null, v: Viewer, ip: string | null, opts: { expiresAt?: Date | null } = {}) {
  const c = await loadCase(caseId);
  await assertStaff(c, v, "verification.review");
  assertOpen(c);
  const r = req(c, requirementId);
  const note = comments?.trim() || null;
  if (decision !== "VERIFIED" && decision !== "UNDER_REVIEW" && (!note || note.length < 5)) throw new ApiError(400, "Explain the decision (at least 5 characters). The participant sees it.", { comments: "Required" });
  if (r.kind === "REGISTRATION" || r.kind === "PROFILE") throw new ApiError(409, r.kind === "PROFILE" ? "The athlete's identity and profile are verified at the sports office desk; this line follows that decision. To set it aside, exempt the participant (with a reason)." : "This line follows the registration itself.");
  if (r.source === "REQUIREMENT" && (r.kind === "DOCUMENT" || r.kind === "FORM") && ["VERIFIED", "REJECTED", "NEEDS_CORRECTION"].includes(decision)) {
    const doc = await currentDocument(c, r.key.slice(2));
    if (!doc) throw new ApiError(409, "Nothing has been uploaded for this requirement yet. Ask for it with “Needs correction”, or exempt it.");
    const { reviewDocument } = await import("./registration-review");
    await reviewDocument(doc.id, decision === "VERIFIED" ? "ACCEPTED" : decision === "REJECTED" ? "REJECTED" : "NEEDS_CORRECTION", note, v, ip, { expiresAt: opts.expiresAt ?? null });
    await prisma.verificationReview.create({ data: { caseId, requirementId, action: decision, fromStatus: r.status, toStatus: decision, method: r.method, comments: note, evidence: JSON.stringify([doc.id]), configVersion: c.configVersion, ...who(v) } });
    return syncCase(c.tournamentId, c.studentId, { actor: viewerActor(v) });
  }
  const overriding = decision === "EXEMPT" || decision === "NOT_APPLICABLE" || (r.method === "AUTOMATIC" && decision !== r.status);
  if (overriding && !(await can({ id: v.id, role: (v as Viewer & { type: "STAFF" }).role }, "verification.override", { tournamentId: c.tournamentId }))) throw new ApiError(403, r.method === "AUTOMATIC" ? "This result is calculated from the rules; only an authorised organiser can override it (with a reason)." : "Only an authorised organiser can exempt a requirement.");
  if (overriding && (!note || note.length < 5)) throw new ApiError(400, "Give the reason for the override.", { comments: "Required" });
  await prisma.$transaction([
    prisma.verificationRequirement.update({ where: { id: r.id }, data: { status: decision, manual: true, detail: note ?? (decision === "VERIFIED" ? `Verified by ${v.name}` : REQ_LABEL[decision as ReqStatus]), decidedById: v.id, decidedByName: v.name, decidedAt: new Date() } }),
    prisma.verificationReview.create({ data: { caseId, requirementId, action: overriding ? `OVERRIDE_${decision}` : decision, fromStatus: r.status, toStatus: decision, method: r.method, comments: overriding ? `Override of “${r.label}” (${r.ruleSource ?? "configured rule"}): ${note}` : note, configVersion: c.configVersion, ...who(v) } }),
  ]);
  await audit({ actor: viewerActor(v), action: "VERIFICATION_DECIDED", studentId: c.studentId, entityType: "VerificationRequirement", entityId: r.id, summary: `${r.label}: ${REQ_LABEL[r.status as ReqStatus]} → ${REQ_LABEL[decision as ReqStatus]}${overriding ? " (override)" : ""}`, reason: note ?? undefined, details: { tournamentId: c.tournamentId, rule: r.ruleSource, override: overriding }, ip });
  if (["REJECTED", "NEEDS_CORRECTION", "INELIGIBLE"].includes(decision)) await notifyStudent(c.studentId, "REGISTRATION_FLAGGED", { title: `${c.tournament.name}: ${r.label} — ${REQ_LABEL[decision as ReqStatus].toLowerCase()}`, body: note ?? "", link: "/registrations", tournamentId: c.tournamentId });
  return syncCase(c.tournamentId, c.studentId, { actor: viewerActor(v) });
}
async function currentDocument(c: Pick<Case, "tournamentId" | "studentId">, requirementId: string) {
  const regIds = (await prisma.registration.findMany({ where: { tournamentId: c.tournamentId, studentId: c.studentId }, select: { id: true } })).map((r) => r.id);
  return prisma.registrationDocument.findFirst({ where: { requirementId, status: { not: "REPLACED" }, registrationId: { in: regIds } }, orderBy: { createdAt: "desc" } });
}

/** Exempts the whole case (with a reason), or lifts the exemption. */
export async function setExemption(caseId: string, reason: string | null, v: Viewer, ip: string | null) {
  const c = await loadCase(caseId);
  await assertStaff(c, v, "verification.override");
  assertOpen(c);
  if (reason !== null && reason.trim().length < 5) throw new ApiError(400, "Give the reason for the exemption.", { reason: "Required" });
  await prisma.verificationCase.update({ where: { id: caseId }, data: { exemptReason: reason?.trim() ?? null, exemptById: reason ? v.id : null } });
  await prisma.verificationReview.create({ data: { caseId, action: reason ? "EXEMPTED" : "EXEMPTION_LIFTED", comments: reason ?? "Exemption lifted", configVersion: c.configVersion, ...who(v) } });
  await audit({ actor: viewerActor(v), action: "VERIFICATION_DECIDED", studentId: c.studentId, entityType: "VerificationCase", entityId: caseId, summary: reason ? `Participant exempted: ${reason}` : "Exemption lifted", ip });
  return syncCase(c.tournamentId, c.studentId, { actor: viewerActor(v) });
}
export async function assignCase(caseId: string, staffId: string | null, v: Viewer) {
  const c = await loadCase(caseId);
  await assertStaff(c, v, "verification.assign");
  let name = "nobody";
  if (staffId) {
    const u = await prisma.staffUser.findUnique({ where: { id: staffId }, select: { id: true, name: true, role: true, active: true } });
    if (!u?.active || !(await can({ id: u.id, role: u.role }, "verification.review", { tournamentId: c.tournamentId }))) throw new ApiError(400, "Choose someone who reviews verification in this tournament.", { staffId: "Not a reviewer here" });
    name = u.name;
  }
  await prisma.verificationCase.update({ where: { id: caseId }, data: { assignedToId: staffId } });
  await prisma.verificationReview.create({ data: { caseId, action: "ASSIGNED", comments: `Assigned to ${name}`, ...who(v) } });
  if (staffId && staffId !== v.id) await notifyStaff([staffId], { kind: "VERIFICATION", title: `Verification assigned to you: ${c.student.fullName}`, body: c.tournament.name, link: `/admin/tournaments/${c.tournamentId}/verification/${caseId}`, tournamentId: c.tournamentId });
}
export async function caseNote(caseId: string, text: string, v: Viewer, priority?: number) {
  const c = await loadCase(caseId);
  await assertStaff(c, v, "verification.review");
  if (priority !== undefined) await prisma.verificationCase.update({ where: { id: caseId }, data: { priority: Math.max(0, Math.min(3, Math.round(priority))) } });
  if (text.trim()) await prisma.verificationReview.create({ data: { caseId, action: "NOTE", comments: text.trim().slice(0, 2000), ...who(v) } });
}
/** Officer acknowledges a reverification after a rule change (the flag clears; each line keeps its own status). */
export async function clearReverification(caseId: string, v: Viewer) {
  const c = await loadCase(caseId);
  await assertStaff(c, v, "verification.review");
  await prisma.verificationCase.update({ where: { id: caseId }, data: { needsReverification: false } });
  await prisma.verificationReview.create({ data: { caseId, action: "REVERIFIED", comments: `Reverification after the rule change reviewed: ${c.reverifyReason ?? ""}`.slice(0, 2000), ...who(v) } });
}

// ---------------------------------------------------------------- institution confirmation
/** The athlete's institution confirms (or not) that the athlete represents it. Representatives see only their own
 *  institution's athletes; tournament officers may record it on the institution's behalf. */
export async function confirmInstitution(caseId: string, decision: "CONFIRMED" | "REJECTED" | "NEEDS_CORRECTION", reason: string | null, v: Viewer, ip: string | null) {
  const c = await loadCase(caseId);
  if (v.type !== "STAFF") throw new ApiError(404, "Verification case not found.");
  const staffRole = v.role;
  const rep = !!c.institutionId && (await can({ id: v.id, role: staffRole }, "registrations.confirm_institution", { institutionId: c.institutionId }));
  if (!rep) await assertStaff(c, v, "verification.review");
  assertOpen(c);
  const r = c.requirements.find((x) => x.key === "SYS:INSTITUTION" && x.active);
  if (!r) throw new ApiError(409, "This tournament doesn't ask for institution confirmation for this athlete.");
  if (decision !== "CONFIRMED" && (!reason || reason.trim().length < 5)) throw new ApiError(400, "Give the reason (the athlete sees it).", { reason: "Required" });
  const status: ReqStatus = decision === "CONFIRMED" ? "VERIFIED" : decision;
  await prisma.$transaction([
    prisma.verificationRequirement.update({ where: { id: r.id }, data: { status, manual: true, detail: decision === "CONFIRMED" ? `Confirmed by ${v.name}${rep ? " (institution)" : " (for the institution)"}` : reason!.trim(), decidedById: v.id, decidedByName: v.name, decidedAt: new Date() } }),
    prisma.verificationReview.create({ data: { caseId, requirementId: r.id, action: `INSTITUTION_${decision}`, fromStatus: r.status, toStatus: status, method: "INSTITUTION_CONFIRMATION", comments: reason?.trim() || null, ...who(v) } }),
  ]);
  await audit({ actor: viewerActor(v), action: "VERIFICATION_DECIDED", studentId: c.studentId, entityType: "VerificationCase", entityId: caseId, summary: `Institution confirmation: ${decision.toLowerCase().replace("_", " ")}${reason ? ` — ${reason}` : ""}`, ip });
  // Part 5: the same confirmation completes the "institution confirmation" review step of the athlete's entries.
  if (decision === "CONFIRMED") {
    const regs = await prisma.registration.findMany({ where: { tournamentId: c.tournamentId, studentId: c.studentId, status: { in: ["SUBMITTED", "PENDING_REVIEW", "RESUBMITTED"] } }, select: { id: true } });
    for (const x of regs) await prisma.registrationReview.create({ data: { registrationId: x.id, stage: "INSTITUTION", decision: "PASSED", notes: "Confirmed in verification", actorId: v.id, actorName: v.name } });
  } else await notifyStudent(c.studentId, "REGISTRATION_FLAGGED", { title: `${c.tournament.name}: institution confirmation ${decision === "REJECTED" ? "refused" : "needs correction"}`, body: reason ?? "", link: "/registrations", tournamentId: c.tournamentId });
  return syncCase(c.tournamentId, c.studentId, { actor: viewerActor(v) });
}
/** Athletes waiting for (or recently given) a decision by the representative's institutions. Minimal details only. */
export async function institutionQueue(v: Viewer) {
  if (v.type !== "STAFF") return [];
  const insts = await myInstitutionIds({ id: v.id, role: v.role });
  if (!insts.length) return [];
  return prisma.verificationRequirement.findMany({
    where: { key: "SYS:INSTITUTION", active: true, case: { institutionId: { in: insts } } },
    include: { case: { include: { tournament: { select: { name: true } }, student: { select: { fullName: true, sportsId: true, prn: true } } } } },
    orderBy: [{ status: "asc" }, { updatedAt: "desc" }], take: 300,
  });
}

// ---------------------------------------------------------------- participant responses
const EDITABLE_FIELDS = ["aiuStudentId", "nsrsId", "apaarId"] as const;
/** The participant answers a correction: a short response, and for an ID asked by the rules, the value itself (only
 *  the IDs the rules ask for; nothing else on the profile can be changed here). Documents are re-uploaded on the
 *  registration page. The line goes back for review. */
export async function respondToCorrection(caseId: string, requirementId: string, input: { response: string; value?: string | null }, v: Viewer, ip: string | null) {
  const c = await loadCase(caseId);
  const role = await caseRole(c, v);
  if (role !== "PARTICIPANT" && role !== "INSTITUTION") throw new ApiError(404, "Verification case not found.");
  assertOpen(c);
  const r = req(c, requirementId);
  const isDoc = r.source === "REQUIREMENT" && (r.kind === "DOCUMENT" || r.kind === "FORM");
  // A re-uploaded document is already back to "pending review"; its response note is still welcome while the latest
  // reviewer request on it hasn't been answered.
  const lastAsk = isDoc ? await prisma.verificationReview.findFirst({ where: { requirementId: r.id, action: { in: ["NEEDS_CORRECTION", "REJECTED", "RESPONSE"] } }, orderBy: { createdAt: "desc" } }) : null;
  const docAwaitingNote = isDoc && r.status === "PENDING" && !!lastAsk && lastAsk.action !== "RESPONSE";
  if (!["NEEDS_CORRECTION", "NOT_STARTED", "EXPIRED"].includes(r.status) && !docAwaitingNote) throw new ApiError(409, "This requirement isn't waiting for a correction.");
  const text = input.response.trim();
  if (text.length < 2) throw new ApiError(400, "Say what you corrected.", { response: "Required" });
  if (r.kind === "PROFILE_FIELD") {
    const field = String((JSON.parse(r.definition) as { params?: { field?: string } }).params?.field ?? "");
    if (!(EDITABLE_FIELDS as readonly string[]).includes(field)) throw new ApiError(409, "This ID can't be changed here. Contact the sports office.");
    const val = input.value?.trim().toUpperCase() ?? "";
    if (!/^[A-Z0-9/-]{3,40}$/.test(val)) throw new ApiError(400, "Enter the ID (3–40 letters, digits, - or /).", { value: "Invalid" });
    await prisma.student.update({ where: { id: c.studentId }, data: { [field]: val } });
  }
  if (r.source === "REQUIREMENT" && (r.kind === "DOCUMENT" || r.kind === "FORM")) {
    const doc = await currentDocument(c, r.key.slice(2));
    if (!doc || !["PENDING"].includes(doc.status)) throw new ApiError(409, "Upload the corrected document on the registration page first.");
  }
  const manualLine = r.manual || (r.method !== "AUTOMATIC" && r.source !== "REQUIREMENT");
  await prisma.$transaction([
    ...(manualLine ? [prisma.verificationRequirement.update({ where: { id: r.id }, data: { status: "UNDER_REVIEW", detail: `Participant responded: ${text}`.slice(0, 1000) } })] : []),
    prisma.verificationReview.create({ data: { caseId, requirementId, action: "RESPONSE", fromStatus: r.status, toStatus: manualLine ? "UNDER_REVIEW" : null, comments: text.slice(0, 2000), ...who(v) } }),
  ]);
  await audit({ actor: viewerActor(v), action: "VERIFICATION_RESPONSE", studentId: c.studentId, entityType: "VerificationRequirement", entityId: r.id, summary: `Correction answered: ${r.label}`, ip });
  await notifyStaff([...(c.assignedToId ? [c.assignedToId] : []), ...(await reviewersOf(c.tournamentId))], { kind: "VERIFICATION", title: `Correction answered: ${c.student.fullName}`, body: `${r.label}: ${text}`.slice(0, 500), link: `/admin/tournaments/${c.tournamentId}/verification/${caseId}`, tournamentId: c.tournamentId });
  return syncCase(c.tournamentId, c.studentId, { actor: viewerActor(v) });
}

// ---------------------------------------------------------------- appeals
export async function createAppeal(caseId: string, requirementId: string | null, reason: string, v: Viewer, ip: string | null) {
  const c = await loadCase(caseId);
  const role = await caseRole(c, v);
  if (role !== "PARTICIPANT" && role !== "INSTITUTION") throw new ApiError(404, "Verification case not found.");
  assertOpen(c);
  const ctx = await contextOf(c.tournamentId);
  if (!ctx.reg.appealsEnabled) throw new ApiError(409, "This tournament doesn't take appeals against verification decisions.");
  const text = reason.trim();
  if (text.length < 10) throw new ApiError(400, "Explain why the decision should be reconsidered (at least 10 characters).", { reason: "Required" });
  const r = requirementId ? req(c, requirementId) : null;
  if (r ? !["REJECTED", "INELIGIBLE", "NEEDS_CORRECTION"].includes(r.status) : c.eligibility !== "INELIGIBLE") throw new ApiError(409, "Only a rejection or an ineligibility can be appealed.");
  const decidedAt = r?.decidedAt ?? r?.updatedAt ?? c.evaluatedAt ?? c.updatedAt;
  if (ctx.reg.appealDays && Date.now() - decidedAt.getTime() > ctx.reg.appealDays * 86_400_000) throw new ApiError(409, `Appeals must be made within ${ctx.reg.appealDays} day(s) of the decision.`);
  if (await prisma.verificationAppeal.findFirst({ where: { caseId, requirementId: r?.id ?? null, status: { in: ["SUBMITTED", "UNDER_REVIEW"] } } })) throw new ApiError(409, "An appeal about this is already open.");
  const a = await prisma.verificationAppeal.create({ data: { caseId, requirementId: r?.id ?? null, reason: text.slice(0, 3000), raisedById: v.id, raisedByType: v.type, raisedByName: v.name, appealedDecisionById: r?.decidedById ?? null } });
  await prisma.verificationReview.create({ data: { caseId, requirementId: r?.id ?? null, action: "APPEAL", comments: text.slice(0, 2000), ...who(v) } });
  await audit({ actor: viewerActor(v), action: "VERIFICATION_APPEAL", studentId: c.studentId, entityType: "VerificationAppeal", entityId: a.id, summary: `Appeal raised${r ? `: ${r.label}` : " against ineligibility"}`, ip });
  await notifyStaff(await reviewersOf(c.tournamentId), { kind: "VERIFICATION", title: `Appeal: ${c.student.fullName}`, body: text.slice(0, 500), link: `/admin/tournaments/${c.tournamentId}/verification/${caseId}`, tournamentId: c.tournamentId });
  return a;
}
export async function withdrawAppeal(appealId: string, v: Viewer) {
  const a = await prisma.verificationAppeal.findUnique({ where: { id: appealId } });
  if (!a || a.raisedById !== v.id) throw new ApiError(404, "Appeal not found.");
  if (!["SUBMITTED", "UNDER_REVIEW"].includes(a.status)) throw new ApiError(409, "This appeal is already decided.");
  await prisma.verificationAppeal.update({ where: { id: appealId }, data: { status: "WITHDRAWN" } });
  await prisma.verificationReview.create({ data: { caseId: a.caseId, requirementId: a.requirementId, action: "APPEAL_WITHDRAWN", ...who(v) } });
}
/** An authorised organiser decides. The person whose decision is appealed can't decide the appeal. Upheld = the line
 *  goes back for a fresh review (or, for an ineligibility, the case is reviewed again). */
export async function decideAppeal(appealId: string, outcome: "UPHELD" | "DISMISSED", reason: string, v: Viewer, ip: string | null) {
  const a = await prisma.verificationAppeal.findUnique({ where: { id: appealId } });
  if (!a) throw new ApiError(404, "Appeal not found.");
  const c = await loadCase(a.caseId);
  await assertStaff(c, v, "verification.decide_appeal");
  assertOpen(c);
  if (!["SUBMITTED", "UNDER_REVIEW"].includes(a.status)) throw new ApiError(409, "This appeal is already decided.");
  if (a.appealedDecisionById && a.appealedDecisionById === v.id) throw new ApiError(403, "You made the decision being appealed; another organiser must decide the appeal.");
  if (reason.trim().length < 5) throw new ApiError(400, "Give the reason for the decision.", { reason: "Required" });
  await prisma.verificationAppeal.update({ where: { id: appealId }, data: { status: outcome, decisionReason: reason.trim(), decidedById: v.id, decidedByName: v.name, decidedAt: new Date() } });
  if (outcome === "UPHELD" && a.requirementId) {
    const r = c.requirements.find((x) => x.id === a.requirementId);
    if (r) await prisma.verificationRequirement.update({ where: { id: r.id }, data: { status: "UNDER_REVIEW", manual: r.method !== "AUTOMATIC" || r.manual, detail: `Appeal upheld: reviewed again (${reason.trim()})`, decidedById: null, decidedByName: null, decidedAt: null } });
  }
  await prisma.verificationReview.create({ data: { caseId: a.caseId, requirementId: a.requirementId, action: `APPEAL_${outcome}`, comments: reason.trim(), ...who(v) } });
  await audit({ actor: viewerActor(v), action: "VERIFICATION_APPEAL", studentId: c.studentId, entityType: "VerificationAppeal", entityId: appealId, summary: `Appeal ${outcome.toLowerCase()}: ${reason.trim()}`, ip });
  await notifyStudent(c.studentId, "TOURNAMENT_UPDATE", { title: `${c.tournament.name}: appeal ${outcome === "UPHELD" ? "upheld" : "dismissed"}`, body: reason.trim(), link: "/registrations", tournamentId: c.tournamentId });
  if (a.raisedByType === "STAFF") await notifyStaff([a.raisedById], { kind: "VERIFICATION", title: `Appeal ${outcome.toLowerCase()}: ${c.student.fullName}`, body: reason.trim(), link: "/portal/verification", tournamentId: c.tournamentId });
  return syncCase(c.tournamentId, c.studentId, { actor: viewerActor(v), quiet: outcome === "DISMISSED" });
}

// ---------------------------------------------------------------- scheduled job: expiry
/** Documents whose validity has ended: their cases are re-evaluated (the line becomes Expired) and people told once. */
export async function runVerificationJobs(now = new Date()) {
  const raw = await prisma.registrationDocument.findMany({ where: { status: "ACCEPTED", expiresAt: { lt: now }, registrationId: { not: null } }, select: { id: true, label: true, registrationId: true } });
  const regs = new Map((await prisma.registration.findMany({ where: { id: { in: raw.map((d) => d.registrationId!) } }, select: { id: true, tournamentId: true, studentId: true } })).map((r) => [r.id, r]));
  const docs = raw.map((d) => ({ ...d, registration: regs.get(d.registrationId!) ?? null }));
  let n = 0;
  for (const d of docs) {
    if (!d.registration?.tournamentId) continue;
    const c = await prisma.verificationCase.findUnique({ where: { tournamentId_studentId: { tournamentId: d.registration.tournamentId, studentId: d.registration.studentId } }, select: { id: true } });
    if (!c || (await prisma.verificationReview.findFirst({ where: { caseId: c.id, action: "EXPIRED", comments: { contains: d.id } } }))) continue;
    await syncCase(d.registration.tournamentId, d.registration.studentId);
    await prisma.verificationReview.create({ data: { caseId: c.id, action: "EXPIRED", comments: `${d.label} expired (document ${d.id})`, actorName: "System", actorType: "SYSTEM" } });
    await notifyStudent(d.registration.studentId, "REGISTRATION_FLAGGED", { title: `${d.label} has expired`, body: "Upload a current document on your registration page.", link: "/registrations", tournamentId: d.registration.tournamentId });
    n++;
  }
  return { expired: n };
}

// ---------------------------------------------------------------- dashboard, detail and reports
export type CaseFilters = { q?: string; eventId?: string; sportId?: string; institutionId?: string; status?: string; eligibility?: string; doc?: string; assigned?: string; priority?: number; from?: string; to?: string; institutionPending?: boolean; reverify?: boolean; page?: number };
export function caseFiltersFrom(u: URLSearchParams): CaseFilters {
  return { q: u.get("q") || undefined, eventId: u.get("event") || undefined, sportId: u.get("sport") || undefined, institutionId: u.get("institution") || undefined, status: u.get("status") || undefined, eligibility: u.get("eligibility") || undefined, doc: u.get("doc") || undefined, assigned: u.get("assigned") || undefined, priority: u.get("priority") ? Number(u.get("priority")) : undefined, from: u.get("from") || undefined, to: u.get("to") || undefined, institutionPending: u.get("instPending") === "1", reverify: u.get("reverify") === "1", page: Number(u.get("page") ?? 1) || 1 };
}
/** Cases of one tournament with counts. Search: participant name, Sports ID, registration reference, institution, team. */
export async function listCases(tournamentId: string, f: CaseFilters, v: Viewer, opts: { all?: boolean } = {}) {
  if (v.type !== "STAFF" || !(await can({ id: v.id, role: v.role }, "verification.view", { tournamentId }))) throw new ApiError(404, "Tournament not found.");
  const q = f.q?.trim();
  const eventScope = f.eventId || f.sportId ? { OR: [{ student: { registrations: { some: { tournamentId, ...(f.eventId ? { eventId: f.eventId } : { event: { sportId: f.sportId } }) } } } }, { student: { teamMembers: { some: { team: { tournamentId, ...(f.eventId ? { eventId: f.eventId } : { event: { sportId: f.sportId } }) } } } } }] } : {};
  const where: Prisma.VerificationCaseWhereInput = {
    tournamentId,
    ...(f.status ? { status: f.status } : {}), ...(f.eligibility ? { eligibility: f.eligibility } : {}), ...(f.institutionId ? { institutionId: f.institutionId } : {}),
    ...(f.assigned === "me" ? { assignedToId: v.id } : f.assigned === "none" ? { assignedToId: null } : f.assigned ? { assignedToId: f.assigned } : {}),
    ...(f.priority !== undefined && !Number.isNaN(f.priority) ? { priority: { gte: f.priority } } : {}),
    ...(f.from || f.to ? { createdAt: { ...(f.from ? { gte: new Date(`${f.from}T00:00:00Z`) } : {}), ...(f.to ? { lte: new Date(`${f.to}T23:59:59Z`) } : {}) } } : {}),
    ...(f.reverify ? { needsReverification: true } : {}),
    ...(f.institutionPending ? { requirements: { some: { key: "SYS:INSTITUTION", active: true, status: { in: ["PENDING", "NOT_STARTED", "UNDER_REVIEW"] } } } } : {}),
    ...(f.doc === "MISSING" ? { requirements: { some: { source: "REQUIREMENT", active: true, mandatory: true, status: "NOT_STARTED" } } } : f.doc === "PENDING" ? { requirements: { some: { source: "REQUIREMENT", active: true, status: "PENDING" } } } : f.doc === "REJECTED" ? { requirements: { some: { source: "REQUIREMENT", active: true, status: { in: ["REJECTED", "NEEDS_CORRECTION"] } } } } : f.doc === "EXPIRED" ? { requirements: { some: { active: true, status: "EXPIRED" } } } : {}),
    ...(q ? { OR: [{ student: { fullName: { contains: q } } }, { student: { sportsId: { contains: q.toUpperCase() } } }, { student: { registrations: { some: { tournamentId, regNumber: { contains: q.toUpperCase() } } } } }, { student: { institution: { officialName: { contains: q } } } }, { student: { teamMembers: { some: { team: { tournamentId, name: { contains: q } } } } } }] } : {}),
    ...eventScope,
  };
  const pageSize = 25, page = Math.max(1, f.page ?? 1);
  const [rows, total, byStatus, byElig, expired, instPending] = await Promise.all([
    prisma.verificationCase.findMany({ where, include: { student: { select: { fullName: true, sportsId: true, institution: { select: { officialName: true } } } }, requirements: { where: { active: true }, select: { status: true, mandatory: true, source: true, key: true } } }, orderBy: [{ priority: "desc" }, { needsReverification: "desc" }, { createdAt: "asc" }], skip: opts.all ? 0 : (page - 1) * pageSize, take: opts.all ? 5000 : pageSize }),
    prisma.verificationCase.count({ where }),
    prisma.verificationCase.groupBy({ by: ["status"], where: { tournamentId }, _count: { _all: true } }),
    prisma.verificationCase.groupBy({ by: ["eligibility"], where: { tournamentId }, _count: { _all: true } }),
    prisma.verificationCase.count({ where: { tournamentId, requirements: { some: { active: true, status: "EXPIRED" } } } }),
    prisma.verificationCase.count({ where: { tournamentId, requirements: { some: { key: "SYS:INSTITUTION", active: true, status: { in: ["PENDING", "NOT_STARTED", "UNDER_REVIEW"] } } } } }),
  ]);
  return {
    rows: rows.map((c) => ({ ...c, missing: c.requirements.filter((r) => r.mandatory && !["VERIFIED", "EXEMPT", "NOT_APPLICABLE"].includes(r.status)).length, done: c.requirements.filter((r) => ["VERIFIED", "EXEMPT", "NOT_APPLICABLE"].includes(r.status)).length, totalReq: c.requirements.length, institution: c.requirements.find((r) => r.key === "SYS:INSTITUTION")?.status ?? null })),
    total, page, pageSize,
    counts: { status: Object.fromEntries(byStatus.map((g) => [g.status, g._count._all])), eligibility: Object.fromEntries(byElig.map((g) => [g.eligibility, g._count._all])), expired, institutionPending: instPending },
  };
}

/** One case, as the viewer may see it. Participants and institutions don't see reviewer identities on internal notes
 *  or other people's private documents; institutions see only the confirmation line and the overall result. */
export async function caseDetail(caseId: string, v: Viewer) {
  const c = await prisma.verificationCase.findUnique({ where: { id: caseId }, include: { tournament: true, student: { select: { id: true, fullName: true, sportsId: true, status: true, gender: true, dob: true, studentType: true, institutionId: true, institution: { select: { officialName: true, status: true } } } }, requirements: { orderBy: [{ active: "desc" }, { createdAt: "asc" }] }, reviews: { orderBy: { createdAt: "desc" } }, appeals: { orderBy: { createdAt: "desc" } } } });
  if (!c) throw new ApiError(404, "Verification case not found.");
  const role = await caseRole(c, v);
  if (!role) throw new ApiError(404, "Verification case not found.");
  const ctx = await contextOf(c.tournamentId);
  const [entries, teams] = await Promise.all([
    prisma.registration.findMany({ where: { tournamentId: c.tournamentId, studentId: c.studentId }, include: { event: { include: { sport: true } } } }),
    prisma.team.findMany({ where: { tournamentId: c.tournamentId, members: { some: { studentId: c.studentId } } }, include: { event: { include: { sport: true } } } }),
  ]);
  const docs = role === "INSTITUTION" ? [] : await prisma.registrationDocument.findMany({ where: { registrationId: { in: entries.map((e) => e.id) } }, orderBy: { createdAt: "desc" } });
  const staff = role === "STAFF" && v.type === "STAFF" ? { id: v.id, role: v.role } : null;
  const perm = async (p: Permission) => !!staff && (await can(staff, p, { tournamentId: c.tournamentId }));
  const reviewers = staff ? await prisma.staffUser.findMany({ where: { id: { in: await reviewersOf(c.tournamentId) }, active: true }, select: { id: true, name: true } }) : [];
  const visibleReviews = role === "STAFF" ? c.reviews : c.reviews.filter((r) => !["NOTE", "ASSIGNED"].includes(r.action)).map((r) => ({ ...r, actorName: r.actorType === "STAFF" ? "Reviewer" : r.actorName }));
  return {
    c, role, ctx, entries, teams, docs, reviewers,
    requirements: role === "INSTITUTION" ? c.requirements.filter((r) => r.key === "SYS:INSTITUTION") : c.requirements,
    reviews: role === "INSTITUTION" ? visibleReviews.filter((r) => r.action.startsWith("INSTITUTION") || r.action === "APPEAL") : visibleReviews,
    reasons: JSON.parse(c.reasons) as string[],
    can: { review: await perm("verification.review"), override: await perm("verification.override"), assign: await perm("verification.assign"), appeal: await perm("verification.decide_appeal"), details: await perm("participants.view") },
    appealsEnabled: !!ctx.reg.appealsEnabled,
  };
}
export async function caseForParticipant(tournamentId: string, studentId: string) {
  return prisma.verificationCase.findUnique({ where: { tournamentId_studentId: { tournamentId, studentId } }, include: { requirements: { where: { active: true }, orderBy: { createdAt: "asc" } }, appeals: { orderBy: { createdAt: "desc" } } } });
}

const csvCell = (x: unknown) => {
  let s = x == null ? "" : x instanceof Date ? x.toISOString().slice(0, 16).replace("T", " ") : String(x);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
/** CSV report of the filtered cases. No documents, dates of birth or contact details; audited. */
export async function exportCases(tournamentId: string, f: CaseFilters, v: Viewer, ip: string | null) {
  if (v.type !== "STAFF" || !(await can({ id: v.id, role: v.role }, "verification.view", { tournamentId }))) throw new ApiError(404, "Tournament not found.");
  if (!(await can({ id: v.id, role: v.role }, "verification.export", { tournamentId }))) throw new ApiError(403, "You do not have permission to export.");
  const { rows } = await listCases(tournamentId, f, v, { all: true });
  const reqs = await prisma.verificationRequirement.findMany({ where: { caseId: { in: rows.map((r) => r.id) }, active: true }, select: { caseId: true, label: true, status: true, mandatory: true, source: true, kind: true } });
  const header = ["Participant", "Sports ID", "Institution", "Verification status", "Eligibility", "Reasons", "Missing / pending requirements", "Documents pending review", "Documents needing correction", "Expired documents", "Institution confirmation", "Needs reverification", "Rules version"];
  const lines = [header, ...rows.map((c) => {
    const mine = reqs.filter((r) => r.caseId === c.id);
    const docs = mine.filter((r) => r.source === "REQUIREMENT" && (r.kind === "DOCUMENT" || r.kind === "FORM"));
    return [c.student.fullName, c.student.sportsId, c.student.institution?.officialName, CASE_LABEL[c.status] ?? c.status, ELIGIBILITY_LABEL[c.eligibility] ?? c.eligibility, (JSON.parse(c.reasons) as string[]).join(" | "),
      mine.filter((r) => r.mandatory && !["VERIFIED", "EXEMPT", "NOT_APPLICABLE"].includes(r.status)).map((r) => `${r.label} (${REQ_LABEL[r.status as ReqStatus] ?? r.status})`).join("; "),
      docs.filter((r) => r.status === "PENDING").length, docs.filter((r) => ["REJECTED", "NEEDS_CORRECTION"].includes(r.status)).length, mine.filter((r) => r.status === "EXPIRED").length,
      c.institution ? REQ_LABEL[c.institution as ReqStatus] ?? c.institution : "Not required", c.needsReverification ? "yes" : "", c.configVersion ?? "draft"];
  })];
  const csv = lines.map((l) => l.map(csvCell).join(",")).join("\r\n");
  await audit({ actor: viewerActor(v), action: "DATA_EXPORTED", entityType: "Tournament", entityId: tournamentId, summary: `Verification report exported (${rows.length} cases)`, details: { filters: f }, ip });
  return { csv, count: rows.length };
}

/** Representatives of the case's institution (used to notify them of pending confirmations). */
export async function notifyInstitutionPending(caseId: string) {
  const c = await loadCase(caseId);
  if (!c.institutionId) return;
  await notifyStaff(await representativesOf(c.institutionId), { kind: "VERIFICATION", title: `Confirm an athlete: ${c.student.fullName}`, body: `${c.tournament.name} asks your institution to confirm this athlete.`, link: "/portal/verification", tournamentId: c.tournamentId });
}

// Registration review (Part 5): tournament staff review registrations in their own tournaments only. Every decision is
// a state-machine move with its history row, plus an append-only review record. Approval needs every configured review
// step to be passed first — nobody is approved just because they filled everything in.
// (Relative imports only.)
import { prisma } from "./prisma";
import { ApiError } from "./api";
import { audit, type Actor } from "./audit";
import { can } from "./permissions";
import { notifyStaff, reviewersOf } from "./staff-notifications";
import {
  CLOSED, DECIDABLE, DRAFTS, HOLDING, IN_REVIEW, REG_STATUSES, STEP_LABEL, announce, assertReviewer, eligibilityPassed, findSubject, label, loadSubject, notifyParties, notifyReviewers,
  stepState, stepsFor, subjectKey, transition, updateSubject, viewerActor, type Kind, type RegStatus, type Subject, type Viewer,
} from "./registration-workflow";
import { capacityProblem, contextOf, lockTournament, tournamentClosedProblem, waitlistPosition, type Context } from "./registration-rules";
import { answersOf, documentChecklist, formFor, missingDocs, requirementsFor } from "./registration-service";

type Staff = Viewer & { type: "STAFF" };
const staffOnly = (v: Viewer): Staff => { if (v.type !== "STAFF") throw new ApiError(404, "Registration not found."); return v; };
function open(s: Subject) {
  const p = s.event.tournament ? tournamentClosedProblem(s.event.tournament) : null;
  if (p) throw new ApiError(409, p);
}
const note = (s: Subject, stage: string, decision: string, v: Viewer | null, notes?: string | null) =>
  prisma.registrationReview.create({ data: { ...subjectKey(s), stage, decision, notes: notes?.trim() || null, actorId: v?.id ?? null, actorName: v?.name ?? "System" } });

// ---------------------------------------------------------------- approval
/** The checks every approval needs, whoever approves: the athlete (or every team member) is verified, and an event's
 *  entry limit isn't exceeded by approving. */
async function approvalBlockers(s: Subject, ctx: Context): Promise<string[]> {
  const out: string[] = [];
  const st = await stepState(s, stepsFor(ctx.reg, s.kind));
  for (const p of st.pending) out.push(`${STEP_LABEL[p] ?? p} isn't done yet`);
  if (s.kind === "entry" && s.student?.status !== "APPROVED" && !st.pending.includes("ELIGIBILITY")) out.push("The athlete's profile hasn't been verified at the desk yet");
  if (s.kind === "team") {
    // Part 7: the squad must be approved by the organiser before the team registration can be.
    const sq = await prisma.team.findUnique({ where: { id: s.id }, select: { squadStatus: true } });
    if (sq && !["APPROVED", "LOCKED"].includes(sq.squadStatus)) out.push(`The squad isn't approved yet (squad: ${sq.squadStatus.toLowerCase().replace(/_/g, " ")})`);
    if (!s.members.length) out.push("The team has no players");
    const unverified = s.members.filter((m) => m.student.status !== "APPROVED");
    if (unverified.length && !st.pending.includes("ELIGIBILITY")) out.push(`${unverified.length} player(s) aren't verified yet`);
  }
  const docs = await documentChecklist(s, ctx);
  if (missingDocs(docs).length) out.push(`Missing documents: ${missingDocs(docs).map((d) => d.label).join(", ")}`);
  return out;
}
async function eventFull(s: Subject): Promise<boolean> {
  const max = s.event.maxEntries;
  if (max == null) return false;
  const n = s.kind === "entry" ? await prisma.registration.count({ where: { eventId: s.eventId, status: "APPROVED", NOT: { id: s.id } } }) : await prisma.team.count({ where: { eventId: s.eventId, status: "APPROVED", NOT: { id: s.id } } });
  return n >= max;
}

/** Approves when every step is passed and no person is still to approve (no ORGANISER step). Called after a step passes
 *  or the athlete's verification completes — never on submission alone. */
async function approveIfComplete(s: Subject, ctx: Context, actor: Actor, why: string, ip: string | null): Promise<boolean> {
  if (!DECIDABLE.includes(s.status)) return false;
  const steps = stepsFor(ctx.reg, s.kind);
  if (steps.includes("ORGANISER")) return false;
  if ((await approvalBlockers(s, ctx)).length) return false;
  if (await eventFull(s)) {
    await transition(s, "WAITLISTED", { actor, reason: `${s.event.name} is full: on the waitlist until a place frees`, data: { waitlistedAt: new Date() }, ip });
    return false;
  }
  await transition(s, "APPROVED", { actor, notes: why, ip });
  return true;
}

export async function approveRegistration(kind: Kind, id: string, notes: string | null, v: Viewer, ip: string | null) {
  const s = await loadSubject(kind, id);
  await assertReviewer(s, v, "registrations.approve");
  open(s);
  if (!DECIDABLE.includes(s.status) && s.status !== "WAITLISTED") throw new ApiError(409, `A registration that is ${label(s.status).toLowerCase()} can't be approved${s.status === "CORRECTION_REQUESTED" ? " until the applicant resubmits" : s.status === "PENDING_DOCUMENTS" ? " until the documents are provided" : ""}.`);
  const ctx = await contextOf(s.tournamentId!);
  const blockers = await approvalBlockers(s, ctx);
  if (blockers.length) throw new ApiError(409, `Can't approve yet: ${blockers.join("; ")}.`);
  if (s.status === "WAITLISTED") return promoteFromWaitlist(kind, id, v, ip, { approve: true, notes });
  if (await eventFull(s)) throw new ApiError(409, `${s.event.name} is full (${s.event.maxEntries}). Waitlist this registration instead.`);
  await note(s, "ORGANISER", "APPROVED", v, notes);
  await transition(s, "APPROVED", { actor: viewerActor(v), notes, ip });
}

export async function rejectRegistration(kind: Kind, id: string, reason: string, v: Viewer, ip: string | null) {
  const s = await loadSubject(kind, id);
  await assertReviewer(s, v, "registrations.reject");
  open(s);
  if (![...IN_REVIEW, "WAITLISTED"].includes(s.status)) throw new ApiError(409, `A registration that is ${label(s.status).toLowerCase()} can't be rejected.`);
  await note(s, "ORGANISER", "REJECTED", v, reason);
  await transition(s, "REJECTED", { actor: viewerActor(v), reason, ip });
  await closeCorrections(s, "CANCELLED");
}

export async function reopenRegistration(kind: Kind, id: string, reason: string, v: Viewer, ip: string | null) {
  const s = await loadSubject(kind, id);
  await assertReviewer(s, v, "registrations.approve");
  open(s);
  if (s.status !== "REJECTED") throw new ApiError(409, "Only rejected registrations can be reopened.");
  if (reason.trim().length < 5) throw new ApiError(400, "Give a reason (at least 5 characters).", { reason: "Required" });
  const ctx = await contextOf(s.tournamentId!);
  // Reopening takes a place again, so capacity is re-checked under the lock.
  await prisma.$transaction(async (tx) => {
    await lockTournament(tx, ctx.t.id);
    const fresh = (await findSubject(kind, id, tx))!;
    const full = await capacityProblem(tx, ctx, fresh, fresh.event.maxEntries);
    if (full) throw new ApiError(409, `${full} Waitlist it instead once reopened places are available.`);
    await transition(fresh, "PENDING_REVIEW", { actor: viewerActor(v), notes: `Reopened: ${reason}`, tx });
  });
  s.status = "PENDING_REVIEW";
  await announce(s, "REJECTED", "PENDING_REVIEW", { actor: viewerActor(v), ip });
}

/** Passes the document or institution step. Institution confirmation can also be given by the institution itself. */
export async function passStep(kind: Kind, id: string, stage: "DOCUMENTS" | "INSTITUTION", notes: string | null, v: Viewer, ip: string | null) {
  const s = await loadSubject(kind, id);
  if (stage === "INSTITUTION" && v.type === "STAFF" && s.institutionId && (await can({ id: v.id, role: v.role }, "registrations.confirm_institution", { institutionId: s.institutionId }))) {
    // the institution's own representative
  } else await assertReviewer(s, v, "registrations.review");
  open(s);
  if (!DECIDABLE.includes(s.status)) throw new ApiError(409, `A registration that is ${label(s.status).toLowerCase()} isn't waiting for review.`);
  const ctx = await contextOf(s.tournamentId!);
  const st = await stepState(s, stepsFor(ctx.reg, s.kind));
  if (!st.steps.includes(stage) || st.notApplicable.has(stage)) throw new ApiError(409, `${STEP_LABEL[stage]} isn't a review step for this registration.`);
  if (st.passed.has(stage)) throw new ApiError(409, `${STEP_LABEL[stage]} is already done.`);
  if (stage === "DOCUMENTS") {
    const docs = await documentChecklist(s, ctx);
    const missing = missingDocs(docs);
    if (missing.length) throw new ApiError(409, `Documents are missing: ${missing.map((d) => d.label).join(", ")}. Mark them missing instead.`);
    const unreviewed = docs.filter((d) => d.doc && d.doc.status === "PENDING");
    if (unreviewed.length) throw new ApiError(409, `Accept or reject each uploaded file first (${unreviewed.map((d) => d.label).join(", ")}).`);
  }
  await note(s, stage, "PASSED", v, notes);
  await audit({ actor: viewerActor(v), action: "REGISTRATION_REVIEWED", studentId: s.studentId, entityType: kind === "entry" ? "Registration" : "Team", entityId: id, summary: `${STEP_LABEL[stage]} passed: ${s.regNumber ?? s.name}`, ip });
  await approveIfComplete(s, ctx, viewerActor(v), `All review steps passed (last: ${STEP_LABEL[stage]})`, ip);
}

export async function reviewDocument(docId: string, decision: "ACCEPTED" | "REJECTED" | "NEEDS_CORRECTION", reviewNote: string | null, v: Viewer, ip: string | null, opts: { expiresAt?: Date | null } = {}) {
  const d = await prisma.registrationDocument.findUnique({ where: { id: docId } });
  if (!d) throw new ApiError(404, "Document not found.");
  const s = await loadSubject(d.registrationId ? "entry" : "team", (d.registrationId ?? d.teamId)!);
  await assertReviewer(s, v, "registrations.manage_documents");
  open(s);
  if (d.status === "REPLACED") throw new ApiError(409, "A newer file replaced this one.");
  if (decision !== "ACCEPTED" && (!reviewNote || reviewNote.trim().length < 5)) throw new ApiError(400, "Say what is wrong with the file (the applicant sees it).", { reviewNote: "Required" });
  if (opts.expiresAt && opts.expiresAt <= new Date()) throw new ApiError(400, "The expiry date must be in the future.", { expiresAt: "In the past" });
  await prisma.registrationDocument.update({ where: { id: docId }, data: { status: decision, reviewNote: reviewNote?.trim() || null, reviewedById: v.id, reviewedAt: new Date(), ...(decision === "ACCEPTED" ? { expiresAt: opts.expiresAt ?? null } : {}) } });
  if (decision !== "ACCEPTED" && s.studentId) await notifyParties(s, `${d.label}: ${decision === "REJECTED" ? "rejected" : "needs correction"}`, `${reviewNote}. Upload a new file on the registration page.`);
  await audit({ actor: viewerActor(v), action: "REGISTRATION_DOCUMENT_REVIEWED", studentId: s.studentId, entityType: "RegistrationDocument", entityId: docId, summary: `${d.label}: ${decision.toLowerCase()}${reviewNote ? ` (${reviewNote})` : ""}`, ip });
  await (await import("./verification")).syncForRegistration(s.kind, s.id, { actor: viewerActor(v) });
}

/** Sends the registration back for documents (named ones), e.g. an unreadable or expired file. */
export async function markDocumentsMissing(kind: Kind, id: string, items: string[], reason: string, v: Viewer, ip: string | null) {
  const s = await loadSubject(kind, id);
  await assertReviewer(s, v, "registrations.review");
  open(s);
  const ctx = await contextOf(s.tournamentId!);
  const docs = await documentChecklist(s, ctx);
  const named = docs.filter((d) => items.includes(d.key));
  if (!named.length) throw new ApiError(400, "Choose the documents that are missing or invalid.", { items: "Required" });
  const why = `${reason.trim()} — needed: ${named.map((d) => d.label).join(", ")}`;
  // A present but invalid file is marked rejected so the applicant knows to replace it.
  for (const d of named) if (d.doc && d.doc.status !== "REJECTED") await prisma.registrationDocument.update({ where: { id: d.doc.id }, data: { status: "REJECTED", reviewNote: reason.trim() || "Not valid", reviewedById: v.id, reviewedAt: new Date() } });
  await note(s, "DOCUMENTS", "MISSING_DOCUMENTS", v, why);
  await transition(s, "PENDING_DOCUMENTS", { actor: viewerActor(v), reason: why, ip });
}

// ---------------------------------------------------------------- corrections
export async function requestCorrection(kind: Kind, id: string, input: { fields: string[]; documents: string[]; message: string; deadline: Date | null }, v: Viewer, ip: string | null) {
  const s = await loadSubject(kind, id);
  await assertReviewer(s, v, "registrations.request_correction");
  open(s);
  if (!["SUBMITTED", "PENDING_REVIEW", "RESUBMITTED", "PENDING_DOCUMENTS"].includes(s.status)) throw new ApiError(409, `A registration that is ${label(s.status).toLowerCase()} can't be sent back for corrections.`);
  const msg = input.message.trim();
  if (msg.length < 10) throw new ApiError(400, "Explain what needs correcting (at least 10 characters).", { message: "Required" });
  const ctx = await contextOf(s.tournamentId!);
  const allowedFields = new Set([...formFor(s, ctx).filter((f) => f.fieldType !== "FILE").map((f) => f.key), ...requirementsFor(s, ctx).declarations.map((r) => `DECLARATION:${r.id}`), ...(s.kind === "team" ? ["MEMBERS", "CAPTAIN", "DETAILS"] : [])]);
  const docKeys = new Set((await documentChecklist(s, ctx)).map((d) => d.requirementId ?? d.fieldKey ?? ""));
  const fields = [...new Set(input.fields)], documents = [...new Set(input.documents)];
  for (const f of fields) if (!allowedFields.has(f)) throw new ApiError(400, "Choose fields from this registration.", { fields: `Unknown: ${f}` });
  for (const d of documents) if (!docKeys.has(d)) throw new ApiError(400, "Choose documents this registration asks for.", { documents: `Unknown: ${d}` });
  if (!fields.length && !documents.length) throw new ApiError(400, "Name at least one field or document to correct.", { fields: "Required" });
  let deadline = input.deadline;
  if (!deadline && ctx.reg.correctionDays) deadline = new Date(Date.now() + ctx.reg.correctionDays * 86_400_000);
  if (deadline && deadline <= new Date()) throw new ApiError(400, "The deadline must be in the future.", { deadline: "In the past" });
  await closeCorrections(s, "CANCELLED");
  await prisma.registrationCorrection.create({ data: { ...subjectKey(s), fields: JSON.stringify(fields), documents: JSON.stringify(documents), message: msg, deadline, requestedById: v.id, requestedByName: v.name } });
  if (s.kind === "team" && (fields.includes("MEMBERS") || fields.includes("CAPTAIN"))) await updateSubject(s, { lockedAt: null });
  await note(s, "INITIAL", "CORRECTION", v, msg);
  await transition(s, "CORRECTION_REQUESTED", { actor: viewerActor(v), reason: msg, notes: deadline ? `Deadline ${deadline.toISOString()}` : null, ip });
}
export async function extendCorrection(kind: Kind, id: string, deadline: Date, v: Viewer, ip: string | null) {
  const s = await loadSubject(kind, id);
  await assertReviewer(s, v, "registrations.request_correction");
  open(s);
  if (s.status !== "CORRECTION_REQUESTED") throw new ApiError(409, "There is no correction request to extend.");
  if (deadline <= new Date()) throw new ApiError(400, "The new deadline must be in the future.", { deadline: "In the past" });
  const c = await prisma.registrationCorrection.findFirst({ where: { ...subjectKey(s), status: { in: ["OPEN", "EXPIRED"] } }, orderBy: { createdAt: "desc" } });
  if (!c) throw new ApiError(409, "There is no correction request to extend.");
  await prisma.registrationCorrection.update({ where: { id: c.id }, data: { deadline, status: "OPEN" } });
  await note(s, "INITIAL", "NOTE", v, `Correction deadline extended to ${deadline.toISOString()}`);
  await audit({ actor: viewerActor(v), action: "REGISTRATION_REVIEWED", studentId: s.studentId, entityType: kind === "entry" ? "Registration" : "Team", entityId: id, summary: `Correction deadline extended to ${deadline.toISOString().slice(0, 16)}`, ip });
  await notifyParties(s, `More time to correct ${s.regNumber ?? s.name}`, `The correction deadline is now ${deadline.toUTCString()}.`);
}
async function closeCorrections(s: Subject, to: "CANCELLED" | "RESOLVED") {
  await prisma.registrationCorrection.updateMany({ where: { ...subjectKey(s), status: { in: ["OPEN", "EXPIRED", "RESPONDED"] } }, data: { status: to, resolvedAt: new Date() } });
}

// ---------------------------------------------------------------- waitlist
export async function waitlistRegistration(kind: Kind, id: string, reason: string, v: Viewer, ip: string | null) {
  const s = await loadSubject(kind, id);
  await assertReviewer(s, v, "registrations.manage_waitlist");
  open(s);
  const ctx = await contextOf(s.tournamentId!);
  if (!ctx.reg.waitlistEnabled) throw new ApiError(409, "This tournament has no waitlist. Turn it on in the registration settings first.");
  const exp = ctx.reg.waitlistExpiryDays ? new Date(Date.now() + ctx.reg.waitlistExpiryDays * 86_400_000) : null;
  await note(s, "WAITLIST", "WAITLISTED", v, reason);
  await transition(s, "WAITLISTED", { actor: viewerActor(v), reason, data: { waitlistedAt: new Date(), waitlistExpiresAt: exp }, ip });
}
/** Moves a waitlisted registration back into review (or straight to approved), if a place is free right now. */
export async function promoteFromWaitlist(kind: Kind, id: string, v: Viewer | null, ip: string | null, o: { approve?: boolean; notes?: string | null; auto?: boolean } = {}) {
  const s = await loadSubject(kind, id);
  if (v) await assertReviewer(s, v, o.approve ? "registrations.approve" : "registrations.manage_waitlist");
  open(s);
  if (s.status !== "WAITLISTED") throw new ApiError(409, "This registration isn't on the waitlist.");
  const ctx = await contextOf(s.tournamentId!);
  const actor: Actor = v ? viewerActor(v) : { type: "SYSTEM" };
  const to: RegStatus = o.approve ? "APPROVED" : "PENDING_REVIEW";
  await prisma.$transaction(async (tx) => {
    await lockTournament(tx, ctx.t.id);
    const fresh = (await findSubject(kind, id, tx))!;
    if (fresh.status !== "WAITLISTED") throw new ApiError(409, "This registration is no longer on the waitlist.");
    const full = await capacityProblem(tx, ctx, fresh, fresh.event.maxEntries);
    if (full) throw new ApiError(409, `${full} No place is free yet.`);
    await transition(fresh, to, { actor, notes: o.auto ? "Promoted automatically from the waitlist (tournament setting)" : o.notes ?? "Promoted from the waitlist", data: { waitlistExpiresAt: null }, tx });
    await tx.registrationReview.create({ data: { ...subjectKey(fresh), stage: "WAITLIST", decision: "PROMOTED", notes: o.auto ? "Automatic promotion" : o.notes ?? null, actorId: v?.id ?? null, actorName: v?.name ?? "System" } });
  });
  s.status = to;
  await announce(s, "WAITLISTED", to, { actor, ip });
}
export async function setWaitlistPriority(kind: Kind, id: string, priority: number, v: Viewer) {
  const s = await loadSubject(kind, id);
  await assertReviewer(s, v, "registrations.manage_waitlist");
  if (s.status !== "WAITLISTED") throw new ApiError(409, "This registration isn't on the waitlist.");
  await updateSubject(s, { waitlistPriority: Math.max(-100, Math.min(100, Math.round(priority))) });
  await note(s, "WAITLIST", "NOTE", v, `Waitlist priority set to ${priority}`);
}
export async function removeFromWaitlist(kind: Kind, id: string, reason: string, v: Viewer, ip: string | null) {
  const s = await loadSubject(kind, id);
  await assertReviewer(s, v, "registrations.manage_waitlist");
  if (s.status !== "WAITLISTED") throw new ApiError(409, "This registration isn't on the waitlist.");
  await note(s, "WAITLIST", "NOTE", v, `Removed from the waitlist: ${reason}`);
  await transition(s, "CANCELLED", { actor: viewerActor(v), reason: `Removed from the waitlist: ${reason}`, ip });
}

/** A place was freed (withdrawal, rejection, cancellation…). Promotes the next in line only when the tournament's
 *  settings say so; otherwise tells the reviewers. */
export async function placeFreed(s: Subject, actor: Actor) {
  const ctx = await contextOf(s.tournamentId!);
  const waiting = s.kind === "entry"
    ? await prisma.registration.findMany({ where: { eventId: s.eventId, status: "WAITLISTED" }, orderBy: [{ waitlistPriority: "desc" }, { waitlistedAt: "asc" }], select: { id: true }, take: 1 })
    : await prisma.team.findMany({ where: { eventId: s.eventId, status: "WAITLISTED" }, orderBy: [{ waitlistPriority: "desc" }, { waitlistedAt: "asc" }], select: { id: true }, take: 1 });
  if (!waiting.length) return;
  if (ctx.reg.waitlistPromotion === "AUTO_IN_ORDER") {
    try { await promoteFromWaitlist(s.kind, waiting[0].id, null, null, { auto: true }); } catch (e) { if (!(e instanceof ApiError)) throw e; }
    return;
  }
  void actor;
  await notifyStaff(await reviewersOf(s.tournamentId!), { kind: "WAITLIST", title: `A place opened in ${s.event.name}`, body: `${s.name} is no longer holding a place. Promote the next waitlisted registration if you want to.`, link: `/admin/tournaments/${s.tournamentId}/registrations?status=WAITLISTED&event=${s.eventId}`, tournamentId: s.tournamentId });
}

// ---------------------------------------------------------------- withdrawal, cancellation, assignment, notes
export async function cancelRegistration(kind: Kind, id: string, reason: string, v: Viewer, ip: string | null) {
  const s = await loadSubject(kind, id);
  await assertReviewer(s, v, "registrations.reject");
  if (CLOSED.includes(s.status)) throw new ApiError(409, `This registration is already ${label(s.status).toLowerCase()}.`);
  await note(s, "ORGANISER", "NOTE", v, `Cancelled by the organiser: ${reason}`);
  await transition(s, "CANCELLED", { actor: viewerActor(v), reason, ip });
  await closeCorrections(s, "CANCELLED");
}
export async function withdrawOnBehalf(kind: Kind, id: string, reason: string, v: Viewer, ip: string | null) {
  const s = await loadSubject(kind, id);
  await assertReviewer(s, v, "registrations.withdraw");
  if (DRAFTS.includes(s.status) || CLOSED.includes(s.status)) throw new ApiError(409, `A registration that is ${label(s.status).toLowerCase()} can't be withdrawn.`);
  await transition(s, "WITHDRAWN", { actor: viewerActor(v), reason, notes: "Withdrawn by tournament staff", data: { withdrawalRequestedAt: null }, ip });
  await closeCorrections(s, "CANCELLED");
}
export async function decideWithdrawal(kind: Kind, id: string, approve: boolean, decisionNote: string, v: Viewer, ip: string | null) {
  const s = await loadSubject(kind, id);
  await assertReviewer(s, v, "registrations.withdraw");
  if (!s.withdrawalRequestedAt) throw new ApiError(409, "No withdrawal was requested.");
  await note(s, "WITHDRAWAL", approve ? "APPROVED" : "REJECTED", v, decisionNote);
  if (approve) {
    await transition(s, "WITHDRAWN", { actor: viewerActor(v), reason: s.withdrawalReason ?? decisionNote, notes: `Withdrawal approved${decisionNote ? `: ${decisionNote}` : ""}`, ip });
    await closeCorrections(s, "CANCELLED");
  } else {
    if (decisionNote.trim().length < 5) throw new ApiError(400, "Say why the withdrawal is declined.", { note: "Required" });
    await updateSubject(s, { withdrawalRequestedAt: null, withdrawalReason: null });
    await notifyParties(s, `Withdrawal declined: ${s.regNumber ?? s.name}`, decisionNote);
  }
}
export async function assignReviewer(kind: Kind, id: string, reviewerId: string | null, v: Viewer, ip: string | null) {
  const s = await loadSubject(kind, id);
  await assertReviewer(s, v, "registrations.assign");
  let name = "nobody";
  if (reviewerId) {
    const r = await prisma.staffUser.findUnique({ where: { id: reviewerId }, select: { id: true, name: true, role: true, active: true } });
    if (!r?.active || !(await can({ id: r.id, role: r.role }, "registrations.review", { tournamentId: s.tournamentId }))) throw new ApiError(400, "Choose someone who reviews registrations in this tournament.", { reviewerId: "Not a reviewer here" });
    name = r.name;
  }
  await updateSubject(s, { reviewerId });
  await note(s, "ASSIGNMENT", "ASSIGNED", v, `Assigned to ${name}`);
  await audit({ actor: viewerActor(v), action: "REGISTRATION_REVIEWED", studentId: s.studentId, entityType: kind === "entry" ? "Registration" : "Team", entityId: id, summary: `Reviewer: ${name}`, ip });
  if (reviewerId && reviewerId !== v.id) await notifyStaff([reviewerId], { kind: "REGISTRATION_REVIEW", title: `Assigned to you: ${s.regNumber ?? s.name}`, body: `${s.name} — ${s.event.name}`, link: `/admin/tournaments/${s.tournamentId}/registrations/${kind}/${id}`, tournamentId: s.tournamentId });
}
export async function addReviewNote(kind: Kind, id: string, text: string, v: Viewer) {
  const s = await loadSubject(kind, id);
  await assertReviewer(s, v, "registrations.review");
  if (text.trim().length < 2) throw new ApiError(400, "Write the note.", { note: "Required" });
  await note(s, "NOTE", "NOTE", v, text.slice(0, 2000));
}
export async function setPriority(kind: Kind, id: string, priority: number, v: Viewer) {
  const s = await loadSubject(kind, id);
  await assertReviewer(s, v, "registrations.review");
  await updateSubject(s, { priority: Math.max(0, Math.min(3, Math.round(priority))) });
  await note(s, "NOTE", "NOTE", v, `Review priority set to ${priority}`);
}

// ---------------------------------------------------------------- integration: athlete verification (Part 6 builds on it)
/** When the desk approves an athlete's profile, the ELIGIBILITY step of their registrations is complete. Where that was
 *  the last step (and no organiser approval is configured), the registration is approved — by the official who verified
 *  the athlete, after submission. */
export async function onProfileApproved(studentId: string, actor: Actor & { type: "STAFF" }) {
  // Part 6: the desk decision feeds every verification case of the athlete first (it may complete their eligibility).
  const { syncStudent } = await import("./verification");
  await syncStudent(studentId, { actor });
  const entries = await prisma.registration.findMany({ where: { studentId, status: { in: [...DECIDABLE] }, tournamentId: { not: null } }, select: { id: true } });
  for (const { id } of entries) {
    const s = await loadSubject("entry", id);
    const ctx = await contextOf(s.tournamentId!);
    if (stepsFor(ctx.reg, "entry").includes("ELIGIBILITY") && (await eligibilityPassed(s))) await note(s, "ELIGIBILITY", "PASSED", { type: "STAFF", id: actor.id, name: actor.name, role: actor.role }, "Eligibility verified");
    await approveIfComplete(s, ctx, actor, "Athlete verified at the desk", null);
  }
  // Teams whose last unverified player this was.
  const teams = await prisma.team.findMany({ where: { members: { some: { studentId } }, status: { in: [...DECIDABLE] }, tournamentId: { not: null } }, select: { id: true } });
  for (const { id } of teams) {
    const s = await loadSubject("team", id);
    if (!(await eligibilityPassed(s))) continue;
    const ctx = await contextOf(s.tournamentId!);
    if (stepsFor(ctx.reg, "team").includes("ELIGIBILITY")) await note(s, "ELIGIBILITY", "PASSED", null, "Every player is verified");
    await approveIfComplete(s, ctx, actor, "All players verified", null);
  }
}

/** Part 6: an athlete's eligibility for a tournament was just established — registrations waiting on it move on. */
export async function afterEligibility(tournamentId: string, studentId: string, actor: Actor) {
  const ctx = await contextOf(tournamentId);
  for (const { id } of await prisma.registration.findMany({ where: { tournamentId, studentId, status: { in: [...DECIDABLE] } }, select: { id: true } })) {
    const s = await loadSubject("entry", id);
    await approveIfComplete(s, ctx, actor, "Eligibility verified", null);
  }
  for (const { id } of await prisma.team.findMany({ where: { tournamentId, members: { some: { studentId } }, status: { in: [...DECIDABLE] } }, select: { id: true } })) {
    const s = await loadSubject("team", id);
    if (await eligibilityPassed(s)) await approveIfComplete(s, ctx, actor, "All players eligible", null);
  }
}

// ---------------------------------------------------------------- bulk closures
/** Tournament cancelled: every live registration is cancelled (kept, with the reason). */
export async function closeRegistrationsForTournament(tournamentId: string, reason: string, actor: Actor) {
  const live = { tournamentId, status: { notIn: [...CLOSED] } };
  const [entries, teams] = await Promise.all([prisma.registration.findMany({ where: live, select: { id: true } }), prisma.team.findMany({ where: live, select: { id: true } })]);
  let n = 0;
  for (const [kind, rows] of [["entry", entries], ["team", teams]] as const) for (const r of rows) {
    const s = await findSubject(kind, r.id);
    if (!s || CLOSED.includes(s.status)) continue;
    await transition(s, "CANCELLED", { actor, reason, quiet: true });
    if (kind === "team") await (await import("./squad-management")).onTeamClosed(s.id, "CANCELLED", reason);
    await notifyParties(s, `Registration cancelled: ${s.event.name}`, reason);
    n++;
  }
  return n;
}
/** Institution withdrew (or its delegation was cancelled): its registrations through that delegation follow. */
export async function closeRegistrationsForDelegation(delegationId: string, to: "WITHDRAWN" | "CANCELLED", reason: string, actor: Actor) {
  const live = { delegationId, status: { notIn: [...CLOSED] } };
  const [entries, teams] = await Promise.all([prisma.registration.findMany({ where: live, select: { id: true } }), prisma.team.findMany({ where: live, select: { id: true } })]);
  let n = 0;
  for (const [kind, rows] of [["entry", entries], ["team", teams]] as const) for (const r of rows) {
    const s = await findSubject(kind, r.id);
    if (!s || CLOSED.includes(s.status)) continue;
    const target: RegStatus = DRAFTS.includes(s.status) ? "CANCELLED" : to;
    await transition(s, target, { actor, reason, quiet: true });
    if (kind === "team") await (await import("./squad-management")).onTeamClosed(s.id, target, reason);
    await notifyParties(s, `Registration ${label(target).toLowerCase()}: ${s.event.name}`, reason);
    n++;
  }
  return n;
}

// ---------------------------------------------------------------- scheduled jobs
/** Expires waitlist places and correction requests whose time is up. Safe to run repeatedly. */
export async function runRegistrationJobs(now = new Date()) {
  let waitlist = 0, corrections = 0;
  const expired = { status: "WAITLISTED", waitlistExpiresAt: { lt: now } };
  for (const [kind, rows] of [["entry", await prisma.registration.findMany({ where: expired, select: { id: true } })], ["team", await prisma.team.findMany({ where: expired, select: { id: true } })]] as const) {
    for (const r of rows) {
      const s = await findSubject(kind, r.id);
      if (!s || s.status !== "WAITLISTED") continue;
      await transition(s, "CANCELLED", { actor: { type: "SYSTEM" }, reason: "The waitlist place expired" });
      waitlist++;
    }
  }
  for (const c of await prisma.registrationCorrection.findMany({ where: { status: "OPEN", deadline: { lt: now } } })) {
    await prisma.registrationCorrection.update({ where: { id: c.id }, data: { status: "EXPIRED" } });
    const s = await findSubject(c.registrationId ? "entry" : "team", (c.registrationId ?? c.teamId)!);
    if (s) {
      await note(s, "INITIAL", "NOTE", null, "The correction deadline passed without a resubmission");
      await notifyParties(s, `Correction deadline passed: ${s.regNumber ?? s.name}`, "The deadline to correct this registration has passed. Contact the organiser.");
      await notifyReviewers(s, `Correction deadline passed: ${s.regNumber ?? s.name}`, "No resubmission arrived. Extend the deadline, or reject or cancel the registration.");
    }
    corrections++;
  }
  return { waitlist, corrections };
}

// ---------------------------------------------------------------- listing and export
export type ListFilters = { q?: string; eventId?: string; institutionId?: string; type?: "INDIVIDUAL" | "DELEGATION" | "TEAM" | ""; status?: string; from?: string; to?: string; missing?: boolean; mine?: boolean; sort?: "priority" | "submitted" | "name"; page?: number; pageSize?: number };
export type ListRow = { kind: Kind; id: string; ref: string | null; name: string; type: string; event: string; sport: string; eventId: string; institution: string | null; institutionId: string | null; status: RegStatus; submittedAt: Date | null; late: boolean; priority: number; reviewerId: string | null; missing: string[]; waitlistPosition: number | null; withdrawalRequested: boolean };

export async function listRegistrations(tournamentId: string, f: ListFilters, v: Viewer, opts: { all?: boolean } = {}) {
  const staff = staffOnly(v);
  if (!(await can({ id: staff.id, role: staff.role }, "registrations.view", { tournamentId }))) throw new ApiError(404, "Tournament not found.");
  return queryRegistrations({ tournamentId }, f, staff, opts);
}
export async function queryRegistrations(scope: { tournamentId: string; institutionId?: string }, f: ListFilters, v: Viewer, opts: { all?: boolean } = {}) {
  const statusList = !f.status || f.status === "ALL" ? REG_STATUSES.filter((s) => !DRAFTS.includes(s)) : f.status === "OPEN" ? [...IN_REVIEW] : f.status === "EVERYTHING" ? [...REG_STATUSES] : REG_STATUSES.filter((s) => s === f.status);
  // Old stored values still in the database are matched under their current name.
  const stored = [...statusList, ...(statusList.includes("PENDING_REVIEW") ? ["PENDING_VERIFICATION"] : []), ...(statusList.includes("PENDING_DOCUMENTS") || statusList.includes("DRAFT") ? ["INCOMPLETE"] : [])];
  const range = { ...(f.from ? { gte: new Date(`${f.from}T00:00:00Z`) } : {}), ...(f.to ? { lte: new Date(`${f.to}T23:59:59Z`) } : {}) };
  const common = { tournamentId: scope.tournamentId, status: { in: stored }, ...(f.eventId ? { eventId: f.eventId } : {}), ...(scope.institutionId || f.institutionId ? { institutionId: scope.institutionId ?? f.institutionId } : {}), ...(f.from || f.to ? { submittedAt: range } : {}), ...(f.mine ? { reviewerId: v.id } : {}) };
  const q = f.q?.trim();
  const [entries, teams] = await Promise.all([
    f.type === "TEAM" ? [] : prisma.registration.findMany({ where: { ...common, ...(f.type ? { type: f.type } : {}), ...(q ? { OR: [{ regNumber: { contains: q.toUpperCase() } }, { student: { fullName: { contains: q } } }, { student: { sportsId: { contains: q.toUpperCase() } } }] } : {}) }, select: { id: true }, take: 3000 }),
    f.type && f.type !== "TEAM" ? [] : prisma.team.findMany({ where: { ...common, ...(q ? { OR: [{ regNumber: { contains: q.toUpperCase() } }, { name: { contains: q } }] } : {}) }, select: { id: true }, take: 3000 }),
  ]);
  const ctxCache = new Map<string, Context>();
  const ctxFor = async (tid: string) => { if (!ctxCache.has(tid)) ctxCache.set(tid, await contextOf(tid)); return ctxCache.get(tid)!; };
  const rows: ListRow[] = [];
  for (const [kind, list] of [["entry", entries], ["team", teams]] as const) for (const { id } of list) {
    const s = await findSubject(kind, id);
    if (!s) continue;
    const ctx = await ctxFor(s.tournamentId!);
    const lines = HOLDING.includes(s.status) || DRAFTS.includes(s.status) ? missingDocs(await documentChecklist(s, ctx)).map((d) => d.label) : [];
    if (f.missing && !lines.length && s.status !== "PENDING_DOCUMENTS") continue;
    rows.push({ kind, id, ref: s.regNumber, name: s.name, type: s.type, event: s.event.name, sport: s.event.sport.name, eventId: s.eventId, institution: s.institution?.officialName ?? (s.kind === "entry" ? s.student?.universityName ?? null : null), institutionId: s.institutionId, status: s.status, submittedAt: s.submittedAt, late: s.late, priority: s.priority, reviewerId: s.reviewerId, missing: lines, waitlistPosition: s.status === "WAITLISTED" ? await waitlistPosition(s) : null, withdrawalRequested: !!s.withdrawalRequestedAt });
  }
  const sort = f.sort ?? "priority";
  rows.sort((a, b) => sort === "name" ? a.name.localeCompare(b.name) : sort === "submitted" ? (a.submittedAt?.getTime() ?? 0) - (b.submittedAt?.getTime() ?? 0) : b.priority - a.priority || Number(b.withdrawalRequested) - Number(a.withdrawalRequested) || (a.submittedAt?.getTime() ?? Infinity) - (b.submittedAt?.getTime() ?? Infinity));
  const total = rows.length;
  if (opts.all) return { rows, total, page: 1, pageSize: total };
  const pageSize = Math.min(Math.max(f.pageSize ?? 25, 5), 100), page = Math.max(1, f.page ?? 1);
  return { rows: rows.slice((page - 1) * pageSize, page * pageSize), total, page, pageSize };
}

const csvCell = (v: unknown) => {
  let s = v == null ? "" : v instanceof Date ? v.toISOString().slice(0, 16).replace("T", " ") : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // no spreadsheet formulas
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
/** CSV of the filtered list. Contact details only for staff who may see participant details; no document contents or
 *  links ever. Recorded in the audit log. */
export async function exportRegistrations(scope: { tournamentId: string; institutionId?: string }, f: ListFilters, v: Viewer, ip: string | null) {
  const staff = staffOnly(v);
  const s = { id: staff.id, role: staff.role };
  if (scope.institutionId) { if (!(await can(s, "registrations.export", { institutionId: scope.institutionId }))) throw new ApiError(403, "You do not have permission to export."); }
  else if (!(await can(s, "registrations.view", { tournamentId: scope.tournamentId }))) throw new ApiError(404, "Tournament not found.");
  else if (!(await can(s, "registrations.export", { tournamentId: scope.tournamentId }))) throw new ApiError(403, "You do not have permission to export.");
  const contact = !scope.institutionId && (await can(s, "participants.view", { tournamentId: scope.tournamentId }));
  const { rows } = await queryRegistrations(scope, f, v, { all: true });
  const header = ["Reference", "Type", "Status", "Sport", "Event", "Name", "Institution", "Submitted", "Late", "Missing documents", "Waitlist position", ...(contact ? ["Email", "Mobile"] : [])];
  const extra = new Map<string, { email: string | null; mobile: string | null }>();
  if (contact) for (const r of await prisma.registration.findMany({ where: { id: { in: rows.filter((x) => x.kind === "entry").map((x) => x.id) } }, select: { id: true, student: { select: { email: true, mobile: true } } } })) extra.set(r.id, r.student);
  const lines = [header, ...rows.map((r) => [r.ref, r.type, label(r.status), r.sport, r.event, r.name, r.institution, r.submittedAt, r.late ? "yes" : "", r.missing.join("; "), r.waitlistPosition ?? "", ...(contact ? [extra.get(r.id)?.email ?? "", extra.get(r.id)?.mobile ?? ""] : [])])];
  const csv = lines.map((l) => l.map(csvCell).join(",")).join("\r\n");
  await audit({ actor: viewerActor(v), action: "DATA_EXPORTED", entityType: scope.institutionId ? "Institution" : "Tournament", entityId: scope.institutionId ?? scope.tournamentId, summary: `Registrations exported (${rows.length} rows${contact ? ", with contact details" : ""})`, details: { filters: f, tournamentId: scope.tournamentId }, ip });
  return { csv, count: rows.length };
}

// ---------------------------------------------------------------- reviewer detail
export async function reviewDetail(kind: Kind, id: string, v: Viewer) {
  const s = await loadSubject(kind, id);
  await assertReviewer(s, v, "registrations.view");
  const ctx = await contextOf(s.tournamentId!);
  const staff = staffOnly(v);
  const perm = async (p: Parameters<typeof can>[1]) => can({ id: staff.id, role: staff.role }, p, { tournamentId: s.tournamentId });
  const [answers, docs, declarations, corrections, history, reviews, submissions, st, reviewers] = await Promise.all([
    answersOf(s), documentChecklist(s, ctx), prisma.registrationDeclaration.findMany({ where: subjectKey(s) }),
    prisma.registrationCorrection.findMany({ where: subjectKey(s), orderBy: { createdAt: "desc" } }),
    prisma.registrationHistory.findMany({ where: subjectKey(s), orderBy: { createdAt: "asc" } }),
    prisma.registrationReview.findMany({ where: subjectKey(s), orderBy: { createdAt: "desc" } }),
    prisma.registrationSubmission.findMany({ where: subjectKey(s), orderBy: { version: "desc" } }),
    stepState(s, stepsFor(ctx.reg, s.kind)),
    reviewersOf(s.tournamentId!).then((ids) => prisma.staffUser.findMany({ where: { id: { in: ids }, active: true }, select: { id: true, name: true }, orderBy: { name: "asc" } })),
  ]);
  return {
    s, ctx, fields: formFor(s, ctx, "ALL"), answers: Object.fromEntries(answers), docs, declarationsNeeded: requirementsFor(s, ctx).declarations, declarations, corrections, history, reviews, submissions, steps: st,
    blockers: DECIDABLE.includes(s.status) || s.status === "WAITLISTED" ? await approvalBlockers(s, ctx) : [],
    waitlistPosition: s.status === "WAITLISTED" ? await waitlistPosition(s) : null,
    reviewers,
    can: {
      review: await perm("registrations.review"), approve: await perm("registrations.approve"), reject: await perm("registrations.reject"), correct: await perm("registrations.request_correction"),
      waitlist: await perm("registrations.manage_waitlist"), assign: await perm("registrations.assign"), withdraw: await perm("registrations.withdraw"), documents: await perm("registrations.manage_documents"),
      details: await perm("participants.view"),
    },
  };
}

/** Reads list filters from a query string (review page and API). */
export function filtersFrom(u: URLSearchParams): ListFilters {
  const type = u.get("type");
  return { q: u.get("q") ?? undefined, eventId: u.get("event") || undefined, institutionId: u.get("institution") || undefined, type: type === "INDIVIDUAL" || type === "DELEGATION" || type === "TEAM" ? type : "", status: u.get("status") || undefined, from: u.get("from") || undefined, to: u.get("to") || undefined, missing: u.get("missing") === "1", mine: u.get("mine") === "1", sort: (["priority", "submitted", "name"].includes(u.get("sort") ?? "") ? u.get("sort") : "priority") as ListFilters["sort"], page: Number(u.get("page") ?? 1) || 1 };
}


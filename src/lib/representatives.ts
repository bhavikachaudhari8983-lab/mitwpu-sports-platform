// Institution representatives: request → review → approve / reject / ask for more information → (revoke).
// Asking gives nothing. Only a platform administrator's approval creates the institution-scoped
// UNIVERSITY_REPRESENTATIVE role assignment that the permission layer checks (together with this record's status).
// (Relative imports only.)
import { prisma } from "./prisma";
import { ApiError } from "./api";
import { audit, type Actor } from "./audit";
import { can } from "./permissions";
import { createInstitution, logEvent, type InstitutionInput } from "./institutions";

type StaffActor = Extract<Actor, { type: "STAFF" }>;

export const REPRESENTATIVE_TYPES = ["SPORTS_DEPARTMENT", "SPORTS_OFFICER", "FACULTY_COORDINATOR", "AUTHORIZED_OFFICIAL", "DELEGATION_COORDINATOR"] as const;
export const REPRESENTATIVE_TYPE_LABEL: Record<(typeof REPRESENTATIVE_TYPES)[number], string> = {
  SPORTS_DEPARTMENT: "Sports department representative", SPORTS_OFFICER: "University sports officer", FACULTY_COORDINATOR: "Faculty coordinator",
  AUTHORIZED_OFFICIAL: "Authorised institution official", DELEGATION_COORDINATOR: "Delegation coordinator",
};
export const REP_STATUSES = ["DRAFT", "SUBMITTED", "PENDING_REVIEW", "INFO_REQUESTED", "APPROVED", "REJECTED", "REVOKED", "WITHDRAWN"] as const;
export type RepStatus = (typeof REP_STATUSES)[number];
export const REP_STATUS_LABEL: Record<RepStatus, string> = {
  DRAFT: "Draft", SUBMITTED: "Submitted", PENDING_REVIEW: "Under review", INFO_REQUESTED: "More information requested", APPROVED: "Approved", REJECTED: "Rejected", REVOKED: "Revoked", WITHDRAWN: "Withdrawn",
};
export const REP_STATUS_TONE: Record<string, "success" | "info" | "warning" | "danger" | "neutral"> = {
  DRAFT: "neutral", SUBMITTED: "info", PENDING_REVIEW: "info", INFO_REQUESTED: "warning", APPROVED: "success", REJECTED: "danger", REVOKED: "neutral", WITHDRAWN: "neutral",
};
const OPEN: RepStatus[] = ["DRAFT", "SUBMITTED", "PENDING_REVIEW", "INFO_REQUESTED", "APPROVED"];
const EDITABLE: RepStatus[] = ["DRAFT", "INFO_REQUESTED"];
const REVIEWABLE: RepStatus[] = ["SUBMITTED", "PENDING_REVIEW"];

export type RequestInput = { repType: string; fullName: string; designation: string; officialEmail: string; phone?: string | null; authorizationInfo?: string | null };

function validate(i: RequestInput) {
  if (!(REPRESENTATIVE_TYPES as readonly string[]).includes(i.repType)) throw new ApiError(400, "Choose your role at the institution.", { repType: "Required" });
  if (!i.fullName || i.fullName.trim().length < 2) throw new ApiError(400, "Enter your full name.", { fullName: "Required" });
  if (!i.designation || i.designation.trim().length < 2) throw new ApiError(400, "Enter your official designation.", { designation: "Required" });
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(i.officialEmail ?? "")) throw new ApiError(400, "Enter your official email.", { officialEmail: "Invalid email" });
  if (i.phone && !/^[+\d][\d\s-]{6,19}$/.test(i.phone)) throw new ApiError(400, "Enter a valid phone number.", { phone: "Invalid" });
}
const data = (i: RequestInput) => ({ repType: i.repType, fullName: i.fullName.trim(), designation: i.designation.trim(), officialEmail: i.officialEmail.trim().toLowerCase(), phone: i.phone?.trim() || null, authorizationInfo: i.authorizationInfo?.trim() || null });

async function refuse(actor: StaffActor, message: string, entityId: string | undefined, ip: string | null, status = 403): Promise<never> {
  await audit({ actor, action: "ACCESS_DENIED", outcome: "DENIED", entityType: "InstitutionRepresentative", entityId, summary: `Representative action refused: ${message}`, ip }).catch(() => {});
  throw new ApiError(status, message);
}

async function ownRequest(id: string, actor: StaffActor) {
  const r = await prisma.institutionRepresentative.findUnique({ where: { id }, include: { institution: true } });
  if (!r || r.staffId !== actor.id) throw new ApiError(404, "Request not found."); // not found, not "forbidden": no probing of other people's requests
  return r;
}

/**
 * Starts a request to represent an existing institution, or proposes a new institution (created as PENDING_VERIFICATION,
 * after the duplicate check) and requests to represent it. `submit` sends it for review straight away.
 */
export async function requestRepresentation(input: RequestInput & { institutionId?: string | null; newInstitution?: InstitutionInput | null; acknowledgeDuplicates?: boolean; submit?: boolean }, actor: StaffActor, ip: string | null) {
  if (!(await can(actor, "representatives.request"))) await refuse(actor, "Only institution user accounts can ask to represent an institution.", undefined, ip);
  validate(input);
  let institutionId = input.institutionId ?? null;
  if (!institutionId) {
    if (!input.newInstitution) throw new ApiError(400, "Choose your institution, or propose a new one.", { institutionId: "Required" });
    const inst = await createInstitution({ ...input.newInstitution, status: "PENDING_VERIFICATION" }, { acknowledgeDuplicates: input.acknowledgeDuplicates, proposedBy: "REPRESENTATIVE" }, actor, ip);
    institutionId = inst.id;
  }
  const inst = await prisma.institution.findUnique({ where: { id: institutionId } });
  if (!inst) throw new ApiError(404, "Institution not found.");
  if (["MERGED", "ARCHIVED", "REJECTED"].includes(inst.status)) throw new ApiError(409, inst.status === "MERGED" ? "This institution was merged into another record. Search again and choose that one." : `This institution is ${inst.status.toLowerCase()} in the registry. Contact the MIT-WPU sports office.`);
  const open = await prisma.institutionRepresentative.findFirst({ where: { staffId: actor.id, institutionId, status: { in: OPEN } } });
  if (open) throw new ApiError(409, open.status === "APPROVED" ? "You already represent this institution." : "You already have a request for this institution. Open it to continue.");
  const r = await prisma.institutionRepresentative.create({ data: { ...data(input), staffId: actor.id, institutionId, status: input.submit ? "SUBMITTED" : "DRAFT", submittedAt: input.submit ? new Date() : null } });
  await logEvent({ entityType: "REPRESENTATIVE", entityId: r.id, institutionId, action: input.submit ? "SUBMITTED" : "CREATED", toStatus: r.status, actor });
  await audit({ actor, action: "REPRESENTATIVE_REQUESTED", entityType: "InstitutionRepresentative", entityId: r.id, summary: `${r.fullName} asked to represent ${inst.officialName}${input.submit ? "" : " (draft)"}`, details: { institutionId }, ip });
  return r;
}

export async function updateRequest(id: string, input: RequestInput, actor: StaffActor, ip: string | null) {
  const r = await ownRequest(id, actor);
  if (!EDITABLE.includes(r.status as RepStatus)) throw new ApiError(409, "This request can't be changed now.");
  validate(input);
  const updated = await prisma.institutionRepresentative.update({ where: { id }, data: data(input) });
  await logEvent({ entityType: "REPRESENTATIVE", entityId: id, institutionId: r.institutionId, action: "UPDATED", actor });
  void ip;
  return updated;
}

export async function submitRequest(id: string, actor: StaffActor, ip: string | null) {
  const r = await ownRequest(id, actor);
  if (!EDITABLE.includes(r.status as RepStatus)) throw new ApiError(409, "This request was already submitted.");
  if (["MERGED", "ARCHIVED", "REJECTED"].includes(r.institution.status)) throw new ApiError(409, "This institution can't receive representatives now.");
  const updated = await prisma.institutionRepresentative.update({ where: { id }, data: { status: "SUBMITTED", submittedAt: new Date() } });
  await logEvent({ entityType: "REPRESENTATIVE", entityId: id, institutionId: r.institutionId, action: r.status === "INFO_REQUESTED" ? "RESUBMITTED" : "SUBMITTED", fromStatus: r.status, toStatus: "SUBMITTED", actor });
  await audit({ actor, action: "REPRESENTATIVE_REQUESTED", entityType: "InstitutionRepresentative", entityId: id, summary: `${r.fullName}: request to represent ${r.institution.officialName} submitted`, details: { institutionId: r.institutionId }, ip });
  return updated;
}

/** The requester withdraws a request, or steps down from an approved authorisation (access ends at once). */
export async function withdrawRequest(id: string, reasonText: string, actor: StaffActor, ip: string | null) {
  const r = await ownRequest(id, actor);
  if (!OPEN.includes(r.status as RepStatus)) throw new ApiError(409, "This request is already closed.");
  const reason = reasonText.trim() || (r.status === "APPROVED" ? "Stepped down" : "Withdrawn by the requester");
  const now = new Date();
  if (r.status === "APPROVED") {
    await prisma.$transaction([
      prisma.institutionRepresentative.update({ where: { id }, data: { status: "REVOKED", revokedAt: now, revokedById: actor.id, revokeReason: reason } }),
      ...(r.roleAssignmentId ? [prisma.roleAssignment.update({ where: { id: r.roleAssignmentId }, data: { status: "REVOKED", revokedAt: now, revokedById: actor.id, revokeReason: reason } })] : []),
    ]);
  } else {
    await prisma.institutionRepresentative.update({ where: { id }, data: { status: "WITHDRAWN", decisionReason: reason } });
  }
  const to = r.status === "APPROVED" ? "REVOKED" : "WITHDRAWN";
  await logEvent({ entityType: "REPRESENTATIVE", entityId: id, institutionId: r.institutionId, action: r.status === "APPROVED" ? "STEPPED_DOWN" : "WITHDRAWN", fromStatus: r.status, toStatus: to, reason, actor });
  await audit({ actor, action: "REPRESENTATIVE_REVOKED", entityType: "InstitutionRepresentative", entityId: id, reason, summary: `${r.fullName}: ${r.status === "APPROVED" ? "stepped down as representative of" : "withdrew the request for"} ${r.institution.officialName}`, details: { institutionId: r.institutionId }, ip });
}

// ---------------------------------------------------------------- administrator decisions
async function forReview(id: string, actor: StaffActor, perm: "representatives.review" | "representatives.approve" | "representatives.revoke", ip: string | null) {
  if (!(await can(actor, perm))) await refuse(actor, "You do not have permission to do this.", id, ip);
  const r = await prisma.institutionRepresentative.findUnique({ where: { id }, include: { institution: true } });
  if (!r) throw new ApiError(404, "Request not found.");
  if (r.staffId === actor.id) await refuse(actor, "You can't decide your own request.", id, ip);
  return r;
}

export async function startReview(id: string, actor: StaffActor, ip: string | null) {
  const r = await forReview(id, actor, "representatives.review", ip);
  if (r.status !== "SUBMITTED") throw new ApiError(409, "Only submitted requests can be taken for review.");
  await prisma.institutionRepresentative.update({ where: { id }, data: { status: "PENDING_REVIEW" } });
  await logEvent({ entityType: "REPRESENTATIVE", entityId: id, institutionId: r.institutionId, action: "REVIEW_STARTED", fromStatus: r.status, toStatus: "PENDING_REVIEW", actor });
}

export async function requestMoreInfo(id: string, note: string, actor: StaffActor, ip: string | null) {
  const r = await forReview(id, actor, "representatives.review", ip);
  if (!REVIEWABLE.includes(r.status as RepStatus)) throw new ApiError(409, "This request isn't waiting for review.");
  if (note.trim().length < 5) throw new ApiError(400, "Say what information is needed.", { note: "Required" });
  await prisma.institutionRepresentative.update({ where: { id }, data: { status: "INFO_REQUESTED", requestNote: note.trim() } });
  await logEvent({ entityType: "REPRESENTATIVE", entityId: id, institutionId: r.institutionId, action: "INFO_REQUESTED", fromStatus: r.status, toStatus: "INFO_REQUESTED", reason: note.trim(), actor });
  await audit({ actor, action: "REPRESENTATIVE_DECIDED", entityType: "InstitutionRepresentative", entityId: id, reason: note.trim(), summary: `More information requested from ${r.fullName} (${r.institution.officialName})`, details: { institutionId: r.institutionId }, ip });
}

/**
 * Approves a request: the institution must be VERIFIED and the requester's account ACTIVE. Creates the
 * institution-scoped UNIVERSITY_REPRESENTATIVE assignment and links it, in one transaction.
 */
export async function approveRequest(id: string, note: string | null, actor: StaffActor, ip: string | null) {
  const r = await forReview(id, actor, "representatives.approve", ip);
  if (!REVIEWABLE.includes(r.status as RepStatus)) throw new ApiError(409, "This request isn't waiting for a decision.");
  if (r.institution.status !== "VERIFIED") throw new ApiError(409, "Verify the institution first: representatives can only be approved for verified institutions.");
  const staff = await prisma.staffUser.findUnique({ where: { id: r.staffId } });
  if (!staff || staff.status !== "ACTIVE" || !staff.active) throw new ApiError(409, "The requester's account isn't active.");
  const now = new Date();
  await prisma.$transaction(async (tx) => {
    const a = await tx.roleAssignment.create({ data: { staffId: r.staffId, role: "UNIVERSITY_REPRESENTATIVE", scopeType: "INSTITUTION", scopeId: r.institutionId, tournamentId: null, assignedById: actor.id, note: `Approved representative request ${r.id}` } });
    const done = await tx.institutionRepresentative.updateMany({ where: { id, status: { in: REVIEWABLE } }, data: { status: "APPROVED", decidedAt: now, decidedById: actor.id, decisionReason: note?.trim() || null, roleAssignmentId: a.id } });
    if (done.count !== 1) throw new ApiError(409, "This request was decided by someone else just now.");
  });
  await logEvent({ entityType: "REPRESENTATIVE", entityId: id, institutionId: r.institutionId, action: "APPROVED", fromStatus: r.status, toStatus: "APPROVED", reason: note, actor });
  await audit({ actor, action: "REPRESENTATIVE_DECIDED", entityType: "InstitutionRepresentative", entityId: id, summary: `${r.fullName} approved as representative of ${r.institution.officialName}`, details: { institutionId: r.institutionId }, ip });
}

export async function rejectRequest(id: string, reasonText: string, actor: StaffActor, ip: string | null) {
  const r = await forReview(id, actor, "representatives.approve", ip);
  if (!REVIEWABLE.includes(r.status as RepStatus) && r.status !== "INFO_REQUESTED") throw new ApiError(409, "This request isn't waiting for a decision.");
  const reason = reasonText.trim();
  if (reason.length < 3) throw new ApiError(400, "Give a reason.", { reason: "Required" });
  await prisma.institutionRepresentative.update({ where: { id }, data: { status: "REJECTED", decidedAt: new Date(), decidedById: actor.id, decisionReason: reason } });
  await logEvent({ entityType: "REPRESENTATIVE", entityId: id, institutionId: r.institutionId, action: "REJECTED", fromStatus: r.status, toStatus: "REJECTED", reason, actor });
  await audit({ actor, action: "REPRESENTATIVE_DECIDED", entityType: "InstitutionRepresentative", entityId: id, reason, summary: `Request from ${r.fullName} to represent ${r.institution.officialName} rejected`, details: { institutionId: r.institutionId }, ip });
}

/** Ends an approved authorisation. Access stops on the representative's next request (permissions are checked live). */
export async function revokeRepresentative(id: string, reasonText: string, actor: StaffActor, ip: string | null) {
  const r = await forReview(id, actor, "representatives.revoke", ip);
  if (r.status !== "APPROVED") throw new ApiError(409, "Only approved representatives can be revoked.");
  const reason = reasonText.trim();
  if (reason.length < 3) throw new ApiError(400, "Give a reason.", { reason: "Required" });
  const now = new Date();
  await prisma.$transaction([
    prisma.institutionRepresentative.update({ where: { id }, data: { status: "REVOKED", revokedAt: now, revokedById: actor.id, revokeReason: reason } }),
    ...(r.roleAssignmentId ? [prisma.roleAssignment.update({ where: { id: r.roleAssignmentId }, data: { status: "REVOKED", revokedAt: now, revokedById: actor.id, revokeReason: reason } })] : []),
  ]);
  await logEvent({ entityType: "REPRESENTATIVE", entityId: id, institutionId: r.institutionId, action: "REVOKED", fromStatus: "APPROVED", toStatus: "REVOKED", reason, actor });
  await audit({ actor, action: "REPRESENTATIVE_REVOKED", entityType: "InstitutionRepresentative", entityId: id, reason, summary: `${r.fullName} is no longer a representative of ${r.institution.officialName}`, details: { institutionId: r.institutionId }, ip });
}

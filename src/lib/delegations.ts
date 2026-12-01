// Tournament invitations and institution delegations.
// The registry stays global; invitations and delegations are per tournament (one of each per tournament + institution).
// A delegation is institution-level participation only: athlete entries, squads and eligibility belong to their own
// modules, and approving a delegation never approves an athlete.
// (Relative imports only.)
import { prisma } from "./prisma";
import { ApiError } from "./api";
import { audit, type Actor } from "./audit";
import { can, myInstitutionIds, type Permission } from "./permissions";
import { logEvent } from "./institutions";

type StaffActor = Extract<Actor, { type: "STAFF" }>;

// ---------------------------------------------------------------- statuses
export const INVITATION_STATUSES = ["INVITED", "ACCEPTED", "DECLINED", "EXPIRED", "WITHDRAWN"] as const;
export const INVITATION_STATUS_LABEL: Record<string, string> = { NONE: "Not invited", INVITED: "Invited", ACCEPTED: "Accepted", DECLINED: "Declined", EXPIRED: "Expired", WITHDRAWN: "Withdrawn" };
export const INVITATION_TONE: Record<string, "success" | "info" | "warning" | "danger" | "neutral"> = { INVITED: "info", ACCEPTED: "success", DECLINED: "danger", EXPIRED: "warning", WITHDRAWN: "neutral" };

export const DELEGATION_STATUSES = ["INVITATION_ACCEPTED", "REGISTRATION_IN_PROGRESS", "SUBMITTED", "PENDING_VERIFICATION", "CORRECTION_REQUESTED", "INCOMPLETE", "APPROVED", "REJECTED", "SUSPENDED", "WITHDRAWN", "CANCELLED"] as const;
export type DelegationStatus = (typeof DELEGATION_STATUSES)[number];
export const DELEGATION_STATUS_LABEL: Record<DelegationStatus, string> = {
  INVITATION_ACCEPTED: "Invitation accepted", REGISTRATION_IN_PROGRESS: "Registration in progress", SUBMITTED: "Submitted", PENDING_VERIFICATION: "Under review",
  CORRECTION_REQUESTED: "Correction requested", INCOMPLETE: "Incomplete", APPROVED: "Approved", REJECTED: "Rejected", SUSPENDED: "Suspended", WITHDRAWN: "Withdrawn", CANCELLED: "Cancelled",
};
export const DELEGATION_TONE: Record<string, "success" | "info" | "warning" | "danger" | "neutral"> = {
  INVITATION_ACCEPTED: "neutral", REGISTRATION_IN_PROGRESS: "neutral", SUBMITTED: "info", PENDING_VERIFICATION: "info", CORRECTION_REQUESTED: "warning", INCOMPLETE: "warning",
  APPROVED: "success", REJECTED: "danger", SUSPENDED: "warning", WITHDRAWN: "neutral", CANCELLED: "neutral",
};
/** States in which the institution may edit and (re)submit. */
export const EDITABLE: DelegationStatus[] = ["INVITATION_ACCEPTED", "REGISTRATION_IN_PROGRESS", "CORRECTION_REQUESTED", "INCOMPLETE", "REJECTED"];
const FINAL: DelegationStatus[] = ["WITHDRAWN", "CANCELLED"];

/** Organiser review actions: from which states, to which, which permission, whether a reason is required. */
export const REVIEW_ACTIONS = {
  START_REVIEW: { from: ["SUBMITTED"], to: "PENDING_VERIFICATION", perm: "delegations.review", reason: false, label: "Start review" },
  APPROVE: { from: ["SUBMITTED", "PENDING_VERIFICATION"], to: "APPROVED", perm: "delegations.approve", reason: false, label: "Approve" },
  REQUEST_CORRECTION: { from: ["SUBMITTED", "PENDING_VERIFICATION", "APPROVED"], to: "CORRECTION_REQUESTED", perm: "delegations.request_correction", reason: true, label: "Request correction" },
  MARK_INCOMPLETE: { from: ["SUBMITTED", "PENDING_VERIFICATION"], to: "INCOMPLETE", perm: "delegations.review", reason: true, label: "Mark incomplete" },
  REJECT: { from: ["SUBMITTED", "PENDING_VERIFICATION", "CORRECTION_REQUESTED", "INCOMPLETE"], to: "REJECTED", perm: "delegations.reject", reason: true, label: "Reject" },
  SUSPEND: { from: ["APPROVED"], to: "SUSPENDED", perm: "delegations.reject", reason: true, label: "Suspend" },
  REINSTATE: { from: ["SUSPENDED"], to: "APPROVED", perm: "delegations.approve", reason: true, label: "Reinstate" },
  WITHDRAW: { from: ["INVITATION_ACCEPTED", "REGISTRATION_IN_PROGRESS", "SUBMITTED", "PENDING_VERIFICATION", "CORRECTION_REQUESTED", "INCOMPLETE", "APPROVED", "SUSPENDED", "REJECTED"], to: "WITHDRAWN", perm: "delegations.reject", reason: true, label: "Withdraw" },
} as const satisfies Record<string, { from: readonly DelegationStatus[]; to: DelegationStatus; perm: Permission; reason: boolean; label: string }>;
export type ReviewAction = keyof typeof REVIEW_ACTIONS;

/** Tournament stages in which institutions can be invited and delegations started / submitted. */
const ACCEPTING = ["PUBLISHED", "REGISTRATION_OPEN"];
const INVITABLE = ["DRAFT", "PUBLISHED", "REGISTRATION_OPEN"];

async function deny(actor: StaffActor, perm: string, entityType: string, entityId: string | undefined, ip: string | null, message = "You do not have permission to do this."): Promise<never> {
  await audit({ actor, action: "ACCESS_DENIED", outcome: "DENIED", entityType, entityId, summary: `Access denied: ${perm}`, details: { permission: perm }, ip }).catch(() => {});
  throw new ApiError(403, message);
}

// ---------------------------------------------------------------- invitations
/** Invitations whose deadline passed are marked EXPIRED (recorded once). */
export async function expireInvitations(where: { tournamentId?: string; institutionId?: string } = {}) {
  const due = await prisma.tournamentInvitation.findMany({ where: { ...where, status: "INVITED", deadline: { lt: new Date() } }, select: { id: true, tournamentId: true, institutionId: true } });
  for (const d of due) {
    const done = await prisma.tournamentInvitation.updateMany({ where: { id: d.id, status: "INVITED" }, data: { status: "EXPIRED" } });
    if (done.count) await logEvent({ entityType: "INVITATION", entityId: d.id, institutionId: d.institutionId, tournamentId: d.tournamentId, action: "EXPIRED", fromStatus: "INVITED", toStatus: "EXPIRED", actor: { type: "SYSTEM" } });
  }
}

async function emailInvitation(institutionId: string, subject: string, text: string): Promise<{ status: string; sent: number }> {
  const reps = await prisma.institutionRepresentative.findMany({ where: { institutionId, status: "APPROVED" }, select: { officialEmail: true } });
  const inst = await prisma.institution.findUnique({ where: { id: institutionId }, select: { sportsDeptEmail: true, officialEmail: true } });
  const to = [...new Set([...reps.map((r) => r.officialEmail), inst?.sportsDeptEmail, inst?.officialEmail].filter((x): x is string => !!x))];
  let svc;
  try {
    svc = (await import("../services")).emailService();
  } catch {
    svc = null;
  }
  if (!svc) return { status: "NOT_CONFIGURED", sent: 0 };
  if (!to.length) return { status: "NO_RECIPIENT", sent: 0 };
  let last = "SENT", sent = 0;
  for (const addr of to) {
    try {
      last = await svc.send({ to: addr, subject, text, html: `<p>${text.replace(/\n/g, "<br>")}</p>` });
      sent++;
    } catch {
      last = "FAILED";
    }
  }
  return { status: last, sent };
}

export type InviteResult = { invited: string[]; skipped: Array<{ institutionId: string; name: string; reason: string }>; emailStatus: string };
/** Invites one or more institutions. Skips (and says why) unverified institutions and live invitations; never duplicates. */
export async function inviteInstitutions(tournamentId: string, institutionIds: string[], opts: { message?: string | null; deadline?: Date | null }, actor: StaffActor, ip: string | null): Promise<InviteResult> {
  if (!(await can(actor, "invitations.create", { tournamentId }))) await deny(actor, "invitations.create", "Tournament", tournamentId, ip);
  const t = await prisma.tournament.findUnique({ where: { id: tournamentId } });
  if (!t) throw new ApiError(404, "Tournament not found.");
  if (t.scope === "INTERNAL") throw new ApiError(409, "This tournament is for our university only. Change who can take part before inviting other institutions.");
  if (!INVITABLE.includes(t.status)) throw new ApiError(409, "Invitations can only be sent before registration closes.");
  if (opts.deadline && opts.deadline <= new Date()) throw new ApiError(400, "The deadline must be in the future.", { deadline: "Must be in the future" });
  const unique = [...new Set(institutionIds)].slice(0, 200);
  if (!unique.length) throw new ApiError(400, "Choose at least one institution.", { institutionIds: "Required" });
  await expireInvitations({ tournamentId });
  const result: InviteResult = { invited: [], skipped: [], emailStatus: "NOT_CONFIGURED" };
  for (const id of unique) {
    const inst = await prisma.institution.findUnique({ where: { id }, select: { id: true, officialName: true, status: true } });
    if (!inst) { result.skipped.push({ institutionId: id, name: "Unknown", reason: "Not in the registry" }); continue; }
    if (inst.status !== "VERIFIED") { result.skipped.push({ institutionId: id, name: inst.officialName, reason: `Institution is ${inst.status.toLowerCase().replace("_", " ")} — only verified institutions can be invited` }); continue; }
    const existing = await prisma.tournamentInvitation.findUnique({ where: { tournamentId_institutionId: { tournamentId, institutionId: id } } });
    if (existing && (existing.status === "INVITED" || existing.status === "ACCEPTED")) { result.skipped.push({ institutionId: id, name: inst.officialName, reason: existing.status === "ACCEPTED" ? "Already accepted" : "Already invited (use Resend)" }); continue; }
    const text = `${t.name}: ${inst.officialName} is invited to take part.${opts.deadline ? ` Please respond by ${opts.deadline.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" })}.` : ""}${opts.message ? `\n\n${opts.message}` : ""}\n\nSign in to the MIT-WPU Sports & Gymkhana portal to accept or decline.`;
    const mail = await emailInvitation(id, `Invitation: ${t.name}`, text);
    result.emailStatus = mail.status;
    const inv = existing
      ? await prisma.tournamentInvitation.update({ where: { id: existing.id }, data: { status: "INVITED", message: opts.message?.trim() || null, deadline: opts.deadline ?? null, invitedById: actor.id, invitedAt: new Date(), respondedAt: null, respondedById: null, responseNote: null, sendCount: { increment: 1 }, lastSentAt: new Date(), emailStatus: mail.status } })
      : await prisma.tournamentInvitation.create({ data: { tournamentId, institutionId: id, message: opts.message?.trim() || null, deadline: opts.deadline ?? null, invitedById: actor.id, emailStatus: mail.status } });
    result.invited.push(id);
    await logEvent({ entityType: "INVITATION", entityId: inv.id, institutionId: id, tournamentId, action: existing ? "REINVITED" : "INVITED", fromStatus: existing?.status ?? null, toStatus: "INVITED", actor, details: { deadline: opts.deadline ?? null, email: mail.status } });
    await audit({ actor, action: "INVITATION_SENT", entityType: "TournamentInvitation", entityId: inv.id, summary: `${inst.officialName} invited to ${t.name}${mail.status === "NOT_CONFIGURED" ? " (portal only: email delivery is not set up)" : ` (email: ${mail.status.toLowerCase()})`}`, details: { institutionId: id, tournamentId }, ip });
  }
  return result;
}

async function invitationForStaff(id: string, actor: StaffActor, perm: Permission) {
  const inv = await prisma.tournamentInvitation.findUnique({ where: { id }, include: { tournament: true, institution: true } });
  if (!inv || !(await can(actor, perm, { tournamentId: inv.tournamentId }))) throw new ApiError(404, "Invitation not found.");
  return inv;
}

/** Sends again (optionally with a new deadline / message). Brings an expired invitation back. */
export async function resendInvitation(id: string, opts: { message?: string | null; deadline?: Date | null }, actor: StaffActor, ip: string | null) {
  const inv = await invitationForStaff(id, actor, "invitations.manage");
  await expireInvitations({ tournamentId: inv.tournamentId });
  const cur = await prisma.tournamentInvitation.findUniqueOrThrow({ where: { id } });
  if (cur.status !== "INVITED" && cur.status !== "EXPIRED") throw new ApiError(409, `This invitation was ${cur.status.toLowerCase()}. Invite again from the list instead.`);
  if (!INVITABLE.includes(inv.tournament.status)) throw new ApiError(409, "Registration for this tournament has closed.");
  const deadline = opts.deadline === undefined ? cur.deadline : opts.deadline;
  if (deadline && deadline <= new Date()) throw new ApiError(400, "Set a new deadline in the future.", { deadline: "Must be in the future" });
  const mail = await emailInvitation(inv.institutionId, `Reminder: ${inv.tournament.name}`, `${inv.tournament.name}: reminder of your invitation.${deadline ? ` Please respond by ${deadline.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" })}.` : ""}`);
  await prisma.tournamentInvitation.update({ where: { id }, data: { status: "INVITED", deadline, ...(opts.message !== undefined ? { message: opts.message?.trim() || null } : {}), sendCount: { increment: 1 }, lastSentAt: new Date(), emailStatus: mail.status } });
  await logEvent({ entityType: "INVITATION", entityId: id, institutionId: inv.institutionId, tournamentId: inv.tournamentId, action: "RESENT", fromStatus: cur.status, toStatus: "INVITED", actor, details: { deadline, email: mail.status } });
  await audit({ actor, action: "INVITATION_CHANGED", entityType: "TournamentInvitation", entityId: id, summary: `Invitation to ${inv.institution.officialName} for ${inv.tournament.name} resent`, details: { institutionId: inv.institutionId, tournamentId: inv.tournamentId }, ip });
  return { emailStatus: mail.status };
}

export async function withdrawInvitation(id: string, reasonText: string, actor: StaffActor, ip: string | null) {
  const inv = await invitationForStaff(id, actor, "invitations.manage");
  const reason = reasonText.trim();
  if (reason.length < 3) throw new ApiError(400, "Give a reason.", { reason: "Required" });
  if (inv.status !== "INVITED" && inv.status !== "ACCEPTED") throw new ApiError(409, "This invitation is already closed.");
  const d = await prisma.delegation.findUnique({ where: { tournamentId_institutionId: { tournamentId: inv.tournamentId, institutionId: inv.institutionId } } });
  if (d && !FINAL.includes(d.status as DelegationStatus)) throw new ApiError(409, "This institution has a delegation. Withdraw the delegation (with a reason) instead.");
  await prisma.tournamentInvitation.update({ where: { id }, data: { status: "WITHDRAWN", responseNote: reason } });
  await logEvent({ entityType: "INVITATION", entityId: id, institutionId: inv.institutionId, tournamentId: inv.tournamentId, action: "WITHDRAWN", fromStatus: inv.status, toStatus: "WITHDRAWN", reason, actor });
  await audit({ actor, action: "INVITATION_CHANGED", entityType: "TournamentInvitation", entityId: id, reason, summary: `Invitation to ${inv.institution.officialName} for ${inv.tournament.name} withdrawn`, details: { institutionId: inv.institutionId, tournamentId: inv.tournamentId }, ip });
}

/** The institution's representative accepts (which opens the delegation) or declines. */
export async function respondToInvitation(id: string, accept: boolean, note: string | null, actor: StaffActor, ip: string | null) {
  const inv0 = await prisma.tournamentInvitation.findUnique({ where: { id } });
  if (!inv0 || !(await can(actor, "invitations.view", { institutionId: inv0.institutionId }))) throw new ApiError(404, "Invitation not found.");
  if (!(await can(actor, "delegations.create", { institutionId: inv0.institutionId }))) await deny(actor, "delegations.create", "TournamentInvitation", id, ip, "Your institution can't respond to invitations right now (it may be suspended).");
  await expireInvitations({ tournamentId: inv0.tournamentId, institutionId: inv0.institutionId });
  const inv = await prisma.tournamentInvitation.findUniqueOrThrow({ where: { id }, include: { tournament: true, institution: true } });
  if (inv.status === "EXPIRED") throw new ApiError(409, "This invitation has expired. Ask the organisers to resend it.");
  if (inv.status !== "INVITED") throw new ApiError(409, `This invitation was already ${inv.status.toLowerCase()}.`);
  if (accept && !ACCEPTING.includes(inv.tournament.status)) throw new ApiError(409, "This tournament isn't taking delegations right now.");
  const now = new Date();
  const done = await prisma.tournamentInvitation.updateMany({ where: { id, status: "INVITED" }, data: { status: accept ? "ACCEPTED" : "DECLINED", respondedAt: now, respondedById: actor.id, responseNote: note?.trim() || null } });
  if (done.count !== 1) throw new ApiError(409, "Someone from your institution responded just now.");
  let delegationId: string | null = null;
  if (accept) {
    const d = await prisma.delegation.upsert({
      where: { tournamentId_institutionId: { tournamentId: inv.tournamentId, institutionId: inv.institutionId } },
      create: { tournamentId: inv.tournamentId, institutionId: inv.institutionId, invitationId: id, status: "INVITATION_ACCEPTED", leadStaffId: actor.id, createdById: actor.id, name: inv.institution.shortName ?? inv.institution.officialName },
      update: {},
    });
    delegationId = d.id;
    await logEvent({ entityType: "DELEGATION", entityId: d.id, institutionId: inv.institutionId, tournamentId: inv.tournamentId, action: "CREATED", toStatus: d.status, actor });
  }
  await logEvent({ entityType: "INVITATION", entityId: id, institutionId: inv.institutionId, tournamentId: inv.tournamentId, action: accept ? "ACCEPTED" : "DECLINED", fromStatus: "INVITED", toStatus: accept ? "ACCEPTED" : "DECLINED", reason: note, actor });
  await audit({ actor, action: "INVITATION_RESPONDED", entityType: "TournamentInvitation", entityId: id, summary: `${inv.institution.officialName} ${accept ? "accepted" : "declined"} the invitation to ${inv.tournament.name}`, details: { institutionId: inv.institutionId, tournamentId: inv.tournamentId }, ip });
  return { delegationId };
}

// ---------------------------------------------------------------- delegations
/**
 * Loads a delegation only for someone allowed to see it: the tournament's staff (tournament scope) or the
 * institution's own representatives (institution scope). Anyone else gets "not found" — ids can't be probed.
 */
export async function delegationFor(id: string, actor: StaffActor, perm: Permission = "delegations.view") {
  const d = await prisma.delegation.findUnique({ where: { id }, include: { tournament: true, institution: true, events: true, managers: true } });
  if (!d || !(await can(actor, perm, { tournamentId: d.tournamentId, institutionId: d.institutionId }))) throw new ApiError(404, "Delegation not found.");
  return d;
}

/** Starts a delegation without an invitation (open tournaments only), or returns the existing one. */
export async function startDelegation(tournamentId: string, institutionId: string, actor: StaffActor, ip: string | null) {
  if (!(await can(actor, "delegations.create", { institutionId }))) await deny(actor, "delegations.create", "Institution", institutionId, ip);
  const t = await prisma.tournament.findUnique({ where: { id: tournamentId } });
  if (!t) throw new ApiError(404, "Tournament not found.");
  const existing = await prisma.delegation.findUnique({ where: { tournamentId_institutionId: { tournamentId, institutionId } } });
  if (existing) return existing; // one delegation per institution per tournament
  if (t.scope === "INTERNAL") throw new ApiError(409, "This tournament is for MIT-WPU students only.");
  if (!ACCEPTING.includes(t.status)) throw new ApiError(409, "This tournament isn't taking delegations right now.");
  await expireInvitations({ tournamentId, institutionId });
  const inv = await prisma.tournamentInvitation.findUnique({ where: { tournamentId_institutionId: { tournamentId, institutionId } } });
  if (!inv && t.visibility === "INVITATION_ONLY") throw new ApiError(409, "This tournament is by invitation only.");
  if (t.visibility === "PRIVATE") throw new ApiError(409, "This tournament isn't open to delegations.");
  if (inv && inv.status === "INVITED") throw new ApiError(409, "Accept the invitation first.");
  if (inv && inv.status !== "ACCEPTED") throw new ApiError(409, `Your institution's invitation was ${inv.status.toLowerCase()}. Contact the organisers.`);
  const inst = await prisma.institution.findUniqueOrThrow({ where: { id: institutionId } });
  const d = await prisma.delegation.create({ data: { tournamentId, institutionId, invitationId: inv?.id ?? null, status: "REGISTRATION_IN_PROGRESS", leadStaffId: actor.id, createdById: actor.id, name: inst.shortName ?? inst.officialName } });
  await logEvent({ entityType: "DELEGATION", entityId: d.id, institutionId, tournamentId, action: "CREATED", toStatus: d.status, actor });
  await audit({ actor, action: "DELEGATION_CHANGED", entityType: "Delegation", entityId: d.id, summary: `${inst.officialName} started a delegation for ${t.name}`, details: { institutionId, tournamentId }, ip });
  return d;
}

export type DelegationInput = { name?: string | null; contactName?: string | null; contactEmail?: string | null; contactPhone?: string | null; plannedParticipants?: number | null; notes?: string | null; eventIds?: string[]; managers?: Array<{ name: string; email: string; phone?: string | null }> };

/** The institution edits its delegation (only while it is editable). Institution identity comes from the registry. */
export async function updateDelegation(id: string, input: DelegationInput, actor: StaffActor, ip: string | null) {
  const d = await delegationFor(id, actor);
  if (!(await can(actor, "delegations.create", { institutionId: d.institutionId }))) await deny(actor, "delegations.create", "Delegation", id, ip);
  if (!EDITABLE.includes(d.status as DelegationStatus)) throw new ApiError(409, `The delegation is ${DELEGATION_STATUS_LABEL[d.status as DelegationStatus]?.toLowerCase() ?? d.status}; it can't be changed now.`);
  if (input.contactEmail && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(input.contactEmail)) throw new ApiError(400, "Enter a valid contact email.", { contactEmail: "Invalid email" });
  if (input.plannedParticipants != null && (!Number.isInteger(input.plannedParticipants) || input.plannedParticipants < 1 || input.plannedParticipants > 5000)) throw new ApiError(400, "Expected participants: a whole number from 1 to 5000.", { plannedParticipants: "1–5000" });
  if (input.eventIds) {
    const evs = await prisma.event.findMany({ where: { id: { in: input.eventIds }, tournamentId: d.tournamentId, active: true }, select: { id: true } });
    if (evs.length !== new Set(input.eventIds).size) throw new ApiError(400, "Choose events of this tournament only.", { eventIds: "Unknown event" });
  }
  if (input.managers) {
    if (input.managers.length > 30) throw new ApiError(400, "At most 30 team managers.");
    for (const m of input.managers) {
      if (!m.name || m.name.trim().length < 2) throw new ApiError(400, "Each team manager needs a name.", { managers: "Name required" });
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(m.email ?? "")) throw new ApiError(400, `Enter a valid email for ${m.name}.`, { managers: "Invalid email" });
    }
  }
  const fields: Record<string, unknown> = {};
  for (const k of ["name", "contactName", "contactEmail", "contactPhone", "notes"] as const) if (input[k] !== undefined) fields[k] = typeof input[k] === "string" ? (input[k] as string).trim() || null : null;
  if (input.plannedParticipants !== undefined) fields.plannedParticipants = input.plannedParticipants;
  await prisma.$transaction([
    prisma.delegation.update({ where: { id }, data: { ...fields, ...(d.status === "INVITATION_ACCEPTED" ? { status: "REGISTRATION_IN_PROGRESS" } : {}) } }),
    ...(input.eventIds ? [prisma.delegationEvent.deleteMany({ where: { delegationId: id, eventId: { notIn: input.eventIds } } }), ...[...new Set(input.eventIds)].map((eventId) => prisma.delegationEvent.upsert({ where: { delegationId_eventId: { delegationId: id, eventId } }, create: { delegationId: id, eventId }, update: {} }))] : []),
    ...(input.managers ? [prisma.delegationManager.deleteMany({ where: { delegationId: id } }), ...input.managers.map((m) => prisma.delegationManager.create({ data: { delegationId: id, name: m.name.trim(), email: m.email.trim().toLowerCase(), phone: m.phone?.trim() || null } }))] : []),
  ]);
  await logEvent({ entityType: "DELEGATION", entityId: id, institutionId: d.institutionId, tournamentId: d.tournamentId, action: "UPDATED", actor, details: { fields: Object.keys(fields), events: input.eventIds?.length, managers: input.managers?.length } });
}

/** Deadline for this delegation: the invitation's, else the tournament's registration close. */
function deadlineOf(d: { tournament: { registrationClosesAt: Date | null } }, inv: { deadline: Date | null } | null) {
  return inv?.deadline ?? d.tournament.registrationClosesAt ?? null;
}

/** Submits (or resubmits after a correction / rejection). Refuses late, incomplete or duplicate submissions. */
export async function submitDelegation(id: string, declarationAccepted: boolean, actor: StaffActor, ip: string | null) {
  const d = await delegationFor(id, actor);
  if (!(await can(actor, "delegations.submit", { institutionId: d.institutionId }))) await deny(actor, "delegations.submit", "Delegation", id, ip, "Your institution can't submit right now (it may not be verified, or may be suspended).");
  if (!EDITABLE.includes(d.status as DelegationStatus)) throw new ApiError(409, d.status === "SUBMITTED" || d.status === "PENDING_VERIFICATION" ? "This delegation was already submitted." : "This delegation can't be submitted now.");
  if (!ACCEPTING.includes(d.tournament.status)) throw new ApiError(409, "This tournament isn't taking delegations right now.");
  const inv = d.invitationId ? await prisma.tournamentInvitation.findUnique({ where: { id: d.invitationId } }) : null;
  const deadline = deadlineOf(d, inv);
  if (deadline && deadline < new Date()) throw new ApiError(409, `The deadline (${deadline.toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}) has passed. Ask the organisers to extend it.`);
  const problems: Record<string, string> = {};
  if (!d.events.length) problems.eventIds = "Choose at least one event";
  if (!d.managers.length) problems.managers = "Name at least one team manager";
  if (!d.contactName || !d.contactEmail) problems.contactName = "Add the delegation contact";
  if (!declarationAccepted) problems.declaration = "Accept the declaration";
  if (Object.keys(problems).length) throw new ApiError(400, "Complete the delegation before submitting.", problems);
  const now = new Date();
  const done = await prisma.delegation.updateMany({ where: { id, status: { in: EDITABLE } }, data: { status: "SUBMITTED", submittedAt: now, submittedById: actor.id, declarationAcceptedAt: now, declarationAcceptedById: actor.id } });
  if (done.count !== 1) throw new ApiError(409, "This delegation was already submitted.");
  await logEvent({ entityType: "DELEGATION", entityId: id, institutionId: d.institutionId, tournamentId: d.tournamentId, action: d.status === "CORRECTION_REQUESTED" || d.status === "INCOMPLETE" || d.status === "REJECTED" ? "RESUBMITTED" : "SUBMITTED", fromStatus: d.status, toStatus: "SUBMITTED", actor });
  await audit({ actor, action: "DELEGATION_SUBMITTED", entityType: "Delegation", entityId: id, summary: `${d.institution.officialName} submitted its delegation for ${d.tournament.name}`, details: { institutionId: d.institutionId, tournamentId: d.tournamentId }, ip });
}

/** The institution withdraws its own delegation. */
export async function withdrawDelegationByInstitution(id: string, reasonText: string, actor: StaffActor, ip: string | null) {
  const d = await delegationFor(id, actor);
  if (!(await can(actor, "delegations.submit", { institutionId: d.institutionId }))) await deny(actor, "delegations.submit", "Delegation", id, ip);
  if (FINAL.includes(d.status as DelegationStatus)) throw new ApiError(409, "This delegation is already closed.");
  const reason = reasonText.trim();
  if (reason.length < 3) throw new ApiError(400, "Give a reason.", { reason: "Required" });
  await prisma.delegation.update({ where: { id }, data: { status: "WITHDRAWN", reviewNote: reason } });
  await logEvent({ entityType: "DELEGATION", entityId: id, institutionId: d.institutionId, tournamentId: d.tournamentId, action: "WITHDRAWN_BY_INSTITUTION", fromStatus: d.status, toStatus: "WITHDRAWN", reason, actor });
  const { closeRegistrationsForDelegation } = await import("./registration-review");
  await closeRegistrationsForDelegation(id, "WITHDRAWN", `${d.institution.officialName} withdrew from the tournament: ${reason}`, actor);
  await audit({ actor, action: "DELEGATION_CHANGED", entityType: "Delegation", entityId: id, reason, summary: `${d.institution.officialName} withdrew from ${d.tournament.name}`, details: { institutionId: d.institutionId, tournamentId: d.tournamentId }, ip });
}

/** Organiser review. Reviewers can't review a delegation of an institution they represent. */
export async function reviewDelegation(id: string, action: ReviewAction, reasonText: string | null, actor: StaffActor, ip: string | null) {
  const spec = REVIEW_ACTIONS[action];
  if (!spec) throw new ApiError(400, "Unknown action.");
  const d = await prisma.delegation.findUnique({ where: { id }, include: { tournament: true, institution: true } });
  if (!d || !(await can(actor, "delegations.view", { tournamentId: d.tournamentId }))) throw new ApiError(404, "Delegation not found.");
  if (!(await can(actor, spec.perm, { tournamentId: d.tournamentId }))) await deny(actor, spec.perm, "Delegation", id, ip);
  if ((await myInstitutionIds(actor)).includes(d.institutionId)) await deny(actor, spec.perm, "Delegation", id, ip, "You represent this institution, so you can't review its delegation.");
  if (!(spec.from as readonly string[]).includes(d.status)) throw new ApiError(409, `A delegation that is ${DELEGATION_STATUS_LABEL[d.status as DelegationStatus]?.toLowerCase() ?? d.status} can't be: ${spec.label.toLowerCase()}.`);
  if (["CANCELLED", "ARCHIVED"].includes(d.tournament.status) && action !== "WITHDRAW") throw new ApiError(409, "This tournament is closed.");
  const reason = reasonText?.trim() || null;
  if (spec.reason && (!reason || reason.length < 3)) throw new ApiError(400, "Give a reason (the institution sees it).", { reason: "Required" });
  const now = new Date();
  const done = await prisma.delegation.updateMany({
    where: { id, status: d.status },
    data: { status: spec.to, reviewedAt: now, reviewedById: actor.id, reviewNote: reason, ...(spec.to === "APPROVED" ? { confirmedAt: now } : {}) },
  });
  if (done.count !== 1) throw new ApiError(409, "This delegation changed just now. Reload and try again.");
  if ((spec.to as string) === "WITHDRAWN") {
    const { closeRegistrationsForDelegation } = await import("./registration-review");
    await closeRegistrationsForDelegation(id, "WITHDRAWN", `The delegation of ${d.institution.officialName} was withdrawn${reason ? `: ${reason}` : ""}`, actor);
  }
  await logEvent({ entityType: "DELEGATION", entityId: id, institutionId: d.institutionId, tournamentId: d.tournamentId, action, fromStatus: d.status, toStatus: spec.to, reason, actor });
  await audit({ actor, action: "DELEGATION_REVIEWED", entityType: "Delegation", entityId: id, reason, summary: `${d.institution.officialName} — ${d.tournament.name}: ${spec.label.toLowerCase()} (${DELEGATION_STATUS_LABEL[spec.to]})`, before: { status: d.status }, after: { status: spec.to }, details: { institutionId: d.institutionId, tournamentId: d.tournamentId }, ip });
}

/** Called when a tournament is cancelled: open invitations are withdrawn and live delegations cancelled (recorded). */
export async function closeForCancelledTournament(tournamentId: string, actor: Actor, opts: { withdrawInvitations: boolean; cancelDelegations: boolean } = { withdrawInvitations: true, cancelDelegations: true }) {
  const dels = opts.cancelDelegations ? await prisma.delegation.findMany({ where: { tournamentId, status: { notIn: FINAL } } }) : [];
  for (const d of dels) {
    await prisma.delegation.update({ where: { id: d.id }, data: { status: "CANCELLED", reviewNote: "Tournament cancelled" } });
    await logEvent({ entityType: "DELEGATION", entityId: d.id, institutionId: d.institutionId, tournamentId, action: "CANCELLED", fromStatus: d.status, toStatus: "CANCELLED", reason: "Tournament cancelled", actor });
  }
  const invs = opts.withdrawInvitations ? await prisma.tournamentInvitation.findMany({ where: { tournamentId, status: "INVITED" } }) : [];
  for (const i of invs) {
    await prisma.tournamentInvitation.update({ where: { id: i.id }, data: { status: "WITHDRAWN", responseNote: "Tournament cancelled" } });
    await logEvent({ entityType: "INVITATION", entityId: i.id, institutionId: i.institutionId, tournamentId, action: "WITHDRAWN", fromStatus: "INVITED", toStatus: "WITHDRAWN", reason: "Tournament cancelled", actor });
  }
  return { delegations: dels.length, invitations: invs.length };
}

/** Counts shown on delegation screens (teams / participants come from records linked to the institution). */
export async function delegationCounts(d: { id: string; tournamentId: string; institutionId: string }) {
  const [events, teams, participants] = await Promise.all([
    prisma.delegationEvent.findMany({ where: { delegationId: d.id }, select: { eventId: true } }),
    prisma.team.count({ where: { institutionId: d.institutionId, event: { tournamentId: d.tournamentId } } }),
    prisma.registration.count({ where: { student: { institutionId: d.institutionId }, event: { tournamentId: d.tournamentId } } }),
  ]);
  const sports = events.length ? new Set((await prisma.event.findMany({ where: { id: { in: events.map((e) => e.eventId) } }, select: { sportId: true } })).map((e) => e.sportId)).size : 0;
  return { events: events.length, sports, teams, participants };
}

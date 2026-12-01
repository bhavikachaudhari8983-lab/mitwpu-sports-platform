// Account management: invitations, account status (suspend / deactivate / reactivate), base-role changes, password
// set / reset links, password changes and "sign out everywhere". Every change is recorded (AccountStatusChange for
// status, AuditLog for everything) and nothing is deleted.
//
// Safeguards:
//  - nobody changes their own status or base role;
//  - administrator accounts (ADMIN, SUPER_ADMIN) are created and changed only by super administrators;
//  - the last active super administrator can't be suspended, deactivated or demoted;
//  - an email address never grants authority: invited accounts get exactly the role an administrator picked;
//  - links are single-use, expire, and only their SHA-256 hash is stored; passwords are bcrypt-hashed;
//  - suspending, deactivating, changing a role or a password ends the person's existing sessions.
// (Relative imports only.)
import { createHash, randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { prisma } from "./prisma";
import { ApiError } from "./api";
import { audit, type Actor } from "./audit";
import { ADMIN_ROLES, STAFF_ROLES, type StaffRole } from "./constants";
import { can, isGlobalAdmin } from "./permissions";

type StaffActor = Extract<Actor, { type: "STAFF" }>;
export const ACCOUNT_STATUSES = ["ACTIVE", "PENDING_VERIFICATION", "SUSPENDED", "DEACTIVATED"] as const;
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number];
export const STATUS_LABEL: Record<AccountStatus, string> = { ACTIVE: "Active", PENDING_VERIFICATION: "Invited (not set up yet)", SUSPENDED: "Suspended", DEACTIVATED: "Deactivated" };

export const STATUS_TONE: Record<string, "success" | "info" | "warning" | "neutral"> = { ACTIVE: "success", PENDING_VERIFICATION: "info", SUSPENDED: "warning", DEACTIVATED: "neutral" };

export const passwordRule = z.string().min(10, "At least 10 characters").max(100).regex(/[A-Z]/, "Include an uppercase letter").regex(/[a-z]/, "Include a lowercase letter").regex(/\d/, "Include a number");
export const INVITE_HOURS = 72;
export const RESET_MINUTES = 60;
export const LOCK_AFTER_FAILURES = 5;
export const LOCK_MINUTES = 15;

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const baseUrl = () => (process.env.PUBLIC_BASE_URL || process.env.NEXTAUTH_URL || "http://localhost:3000").replace(/\/$/, "");
const isAdminRole = (r: string) => (ADMIN_ROLES as readonly string[]).includes(r);
const fail = (status: number, message: string, field?: Record<string, string>) => new ApiError(status, message, field);

async function refuse(actor: StaffActor, message: string, entityId: string | undefined, ip: string | null, status = 403): Promise<never> {
  await audit({ actor, action: "ACCESS_DENIED", outcome: "DENIED", entityType: "StaffUser", entityId, summary: `Account change refused: ${message}`, ip }).catch(() => {});
  throw fail(status, message);
}

/** Checks that `actor` may manage `target` at all (not themselves; admins only by super admins). */
async function guardTarget(actor: StaffActor, target: { id: string; role: string }, perm: "users.update" | "users.suspend" | "users.assign_roles", ip: string | null) {
  if (target.id === actor.id) await refuse(actor, "You can't change your own account here. Ask another administrator.", target.id, ip);
  if (!(await can(actor, perm))) await refuse(actor, "You do not have permission to do this.", target.id, ip);
  if (isAdminRole(target.role) && actor.role !== "SUPER_ADMIN") await refuse(actor, "Only a super administrator can change administrator accounts.", target.id, ip);
}

async function activeSuperAdmins(exceptId?: string) {
  return prisma.staffUser.count({ where: { role: "SUPER_ADMIN", status: "ACTIVE", active: true, ...(exceptId ? { id: { not: exceptId } } : {}) } });
}

// ---------------------------------------------------------------- tokens (invite / reset links)
async function issueToken(staffId: string, purpose: "INVITE" | "PASSWORD_RESET", createdById: string | null) {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + (purpose === "INVITE" ? INVITE_HOURS * 3_600_000 : RESET_MINUTES * 60_000));
  await prisma.$transaction([
    // Only the newest link works.
    prisma.authToken.updateMany({ where: { staffId, usedAt: null }, data: { usedAt: new Date() } }),
    prisma.authToken.create({ data: { staffId, purpose, tokenHash: sha256(token), expiresAt, createdById } }),
  ]);
  return { link: `${baseUrl()}/staff/set-password?token=${token}`, expiresAt };
}

async function emailLink(to: string, subject: string, intro: string, link: string, expiresAt: Date): Promise<boolean> {
  try {
    const { emailService } = await import("../services");
    const svc = emailService();
    if (!svc) return false;
    const when = expiresAt.toLocaleString("en-IN", { timeZone: "Asia/Kolkata" });
    await svc.send({ to, subject, text: `${intro}\n\n${link}\n\nThis link works once and expires ${when} (IST). If you didn't expect this, ignore it.`, html: `<p>${intro}</p><p><a href="${link}">${link}</a></p><p>This link works once and expires ${when} (IST). If you didn't expect this, ignore it.</p>` });
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------- invitations
export type InviteInput = { name: string; email: string; role: StaffRole; sportId?: string | null; institution?: string | null; phone?: string | null };

/**
 * Creates a staff account in PENDING_VERIFICATION with no usable password, and a one-time link (valid 72 hours) for
 * the person to set their password. The link is returned so an administrator can pass it on when email isn't set up.
 */
export async function inviteStaff(input: InviteInput, actor: StaffActor, ip: string | null) {
  if (!(await can(actor, "users.create"))) await refuse(actor, "You do not have permission to invite staff.", undefined, ip);
  if (!(STAFF_ROLES as readonly string[]).includes(input.role)) throw fail(400, "Unknown role.", { role: "Unknown role" });
  if (isAdminRole(input.role) && actor.role !== "SUPER_ADMIN") await refuse(actor, "Only a super administrator can create administrator accounts.", undefined, ip);
  const email = input.email.trim().toLowerCase();
  if (await prisma.staffUser.findUnique({ where: { email } })) throw fail(409, "This email already has an account.", { email: "Already in use" });
  if (input.role === "COACH" && !input.sportId) throw fail(400, "Choose the coach's sport.", { sportId: "Required for coaches" });
  if (input.role === "TEAM_MANAGER" && !input.institution?.trim()) throw fail(400, "Enter the institution this manager represents.", { institution: "Required for team managers" });
  const user = await prisma.staffUser.create({
    data: {
      name: input.name.trim(), email, role: input.role, phone: input.phone?.trim() || null,
      sportId: input.role === "COACH" ? input.sportId ?? null : null, institution: input.role === "TEAM_MANAGER" ? input.institution!.trim() : null,
      // Random, never revealed: nobody can sign in until the invite link is used.
      passwordHash: await bcrypt.hash(randomBytes(32).toString("hex"), 12),
      status: "PENDING_VERIFICATION", active: false, statusChangedAt: new Date(), statusChangedById: actor.id,
    },
  });
  await prisma.accountStatusChange.create({ data: { accountType: "STAFF", accountId: user.id, fromStatus: "NONE", toStatus: "PENDING_VERIFICATION", reason: "Invited", actorId: actor.id, actorName: actor.name } });
  const { link, expiresAt } = await issueToken(user.id, "INVITE", actor.id);
  const emailed = await emailLink(email, "Your MIT-WPU Sports & Gymkhana staff account", `${actor.name} has created a staff account for you. Set your password to finish:`, link, expiresAt);
  await audit({ actor, action: "ACCOUNT_INVITED", entityType: "StaffUser", entityId: user.id, summary: `Staff account invited: ${user.name} (${input.role})${emailed ? ", link emailed" : ", link given to the administrator"}`, after: { role: input.role, status: "PENDING_VERIFICATION" }, ip });
  return { user, link, expiresAt, emailed };
}

/** New invite link for an account that hasn't been set up yet (the old link stops working). */
export async function resendInvite(staffId: string, actor: StaffActor, ip: string | null) {
  const u = await prisma.staffUser.findUnique({ where: { id: staffId } });
  if (!u) throw fail(404, "Account not found.");
  await guardTarget(actor, u, "users.update", ip);
  if (u.status !== "PENDING_VERIFICATION") throw fail(409, "This account is already set up. Send a password-reset link instead.");
  const { link, expiresAt } = await issueToken(u.id, "INVITE", actor.id);
  const emailed = await emailLink(u.email, "Your MIT-WPU Sports & Gymkhana staff account", "Here is a new link to set your password:", link, expiresAt);
  await audit({ actor, action: "ACCOUNT_INVITED", entityType: "StaffUser", entityId: u.id, summary: `New invite link for ${u.name}${emailed ? " (emailed)" : ""}`, ip });
  return { link, expiresAt, emailed };
}

// ---------------------------------------------------------------- password reset
/** Administrator-issued reset link (valid 60 minutes). */
export async function createResetLink(staffId: string, actor: StaffActor, ip: string | null) {
  const u = await prisma.staffUser.findUnique({ where: { id: staffId } });
  if (!u) throw fail(404, "Account not found.");
  await guardTarget(actor, u, "users.update", ip);
  if (u.status !== "ACTIVE") throw fail(409, u.status === "PENDING_VERIFICATION" ? "This account isn't set up yet. Send a new invite link instead." : "Reactivate this account before resetting its password.");
  const { link, expiresAt } = await issueToken(u.id, "PASSWORD_RESET", actor.id);
  const emailed = await emailLink(u.email, "Reset your MIT-WPU Sports & Gymkhana password", `${actor.name} sent you a link to set a new password:`, link, expiresAt);
  await audit({ actor, action: "PASSWORD_RESET_REQUESTED", entityType: "StaffUser", entityId: u.id, summary: `Password-reset link created for ${u.name} by an administrator${emailed ? " (emailed)" : ""}`, ip });
  return { link, expiresAt, emailed };
}

/**
 * Self-service "forgot password". The answer never reveals whether the email has an account. A link is created and
 * emailed only for active accounts, and only when email delivery is configured.
 */
export async function requestPasswordReset(emailRaw: string, ip: string | null) {
  const email = emailRaw.trim().toLowerCase();
  const u = await prisma.staffUser.findUnique({ where: { email } });
  if (u && u.status === "ACTIVE" && u.active) {
    const recent = await prisma.authToken.count({ where: { staffId: u.id, purpose: "PASSWORD_RESET", createdAt: { gt: new Date(Date.now() - 15 * 60_000) } } });
    if (recent < 3) {
      const { link, expiresAt } = await issueToken(u.id, "PASSWORD_RESET", null);
      const emailed = await emailLink(u.email, "Reset your MIT-WPU Sports & Gymkhana password", "Someone (hopefully you) asked to reset your password:", link, expiresAt);
      await audit({ actor: { type: "SYSTEM" }, action: "PASSWORD_RESET_REQUESTED", entityType: "StaffUser", entityId: u.id, summary: `Password reset requested from the sign-in page${emailed ? " (emailed)" : " (email not configured: not sent)"}`, ip });
    }
  }
  return { message: "If this email belongs to an active staff account, a reset link has been sent to it. If email isn't set up yet, ask a platform administrator for a link." };
}

/** What a set-password link is for, without using it (for the page). */
export async function inspectToken(token: string) {
  const t = await prisma.authToken.findUnique({ where: { tokenHash: sha256(token) } });
  if (!t || t.usedAt || t.expiresAt <= new Date()) return null;
  const u = await prisma.staffUser.findUnique({ where: { id: t.staffId }, select: { name: true, email: true, status: true } });
  if (!u || u.status === "SUSPENDED" || u.status === "DEACTIVATED") return null;
  return { purpose: t.purpose as "INVITE" | "PASSWORD_RESET", name: u.name, email: u.email };
}

/** Uses a link: sets the password; an invite also activates the account and marks the email verified. */
export async function completeToken(token: string, password: string, ip: string | null) {
  const parsed = passwordRule.safeParse(password);
  if (!parsed.success) throw fail(400, parsed.error.issues[0]?.message ?? "Choose a stronger password.", { password: parsed.error.issues[0]?.message ?? "Too weak" });
  const t = await prisma.authToken.findUnique({ where: { tokenHash: sha256(token) } });
  if (!t || t.usedAt || t.expiresAt <= new Date()) throw fail(410, "This link has expired or was already used. Ask for a new one.");
  const u = await prisma.staffUser.findUnique({ where: { id: t.staffId } });
  if (!u || u.status === "SUSPENDED" || u.status === "DEACTIVATED") throw fail(410, "This link can't be used. Contact a platform administrator.");
  const now = new Date();
  const activate = t.purpose === "INVITE" && u.status === "PENDING_VERIFICATION";
  // Mark the token used first, conditionally, so two simultaneous submissions can't both succeed.
  const claimed = await prisma.authToken.updateMany({ where: { id: t.id, usedAt: null }, data: { usedAt: now } });
  if (claimed.count !== 1) throw fail(410, "This link was already used.");
  await prisma.$transaction([
    prisma.staffUser.update({
      where: { id: u.id },
      data: {
        passwordHash: await bcrypt.hash(parsed.data, 12), passwordChangedAt: now, sessionVersion: { increment: 1 }, failedLoginCount: 0, lockedUntil: null,
        emailVerifiedAt: u.emailVerifiedAt ?? now,
        ...(activate ? { status: "ACTIVE", active: true, statusChangedAt: now, statusChangedById: u.id, statusReason: null } : {}),
      },
    }),
    prisma.authToken.updateMany({ where: { staffId: u.id, usedAt: null }, data: { usedAt: now } }),
    ...(activate ? [prisma.accountStatusChange.create({ data: { accountType: "STAFF", accountId: u.id, fromStatus: "PENDING_VERIFICATION", toStatus: "ACTIVE", reason: "Invitation accepted; password set", actorId: u.id, actorName: u.name } })] : []),
  ]);
  await audit({ actor: { type: "STAFF", id: u.id, name: u.name, role: u.role as StaffRole }, action: "PASSWORD_CHANGED", entityType: "StaffUser", entityId: u.id, summary: activate ? "Accepted the invitation and set a password" : "Set a new password from a reset link", ip });
  return { email: u.email, activated: activate };
}

/** Signed-in staff changing their own password (needs the current one). Ends their other sessions. */
export async function changeOwnPassword(staffId: string, current: string, next: string, ip: string | null) {
  const u = await prisma.staffUser.findUnique({ where: { id: staffId } });
  if (!u || u.status !== "ACTIVE") throw fail(401, "Please sign in.");
  if (!(await bcrypt.compare(current, u.passwordHash))) throw fail(400, "Your current password is incorrect.", { current: "Incorrect" });
  const parsed = passwordRule.safeParse(next);
  if (!parsed.success) throw fail(400, parsed.error.issues[0]?.message ?? "Choose a stronger password.", { password: parsed.error.issues[0]?.message ?? "Too weak" });
  if (await bcrypt.compare(next, u.passwordHash)) throw fail(400, "Choose a password different from the current one.", { password: "Same as before" });
  const updated = await prisma.staffUser.update({ where: { id: u.id }, data: { passwordHash: await bcrypt.hash(parsed.data, 12), passwordChangedAt: new Date(), sessionVersion: { increment: 1 } } });
  await prisma.authToken.updateMany({ where: { staffId: u.id, usedAt: null }, data: { usedAt: new Date() } });
  await audit({ actor: { type: "STAFF", id: u.id, name: u.name, role: u.role as StaffRole }, action: "PASSWORD_CHANGED", entityType: "StaffUser", entityId: u.id, summary: "Changed their password (other sessions signed out)", ip });
  return { sessionVersion: updated.sessionVersion };
}

// ---------------------------------------------------------------- status
/** Suspend, deactivate or reactivate a staff account. A reason is required and kept. */
export async function setStaffStatus(staffId: string, to: "ACTIVE" | "SUSPENDED" | "DEACTIVATED", reasonText: string, actor: StaffActor, ip: string | null) {
  const reason = reasonText.trim();
  if (reason.length < 3) throw fail(400, "Give a reason.", { reason: "Required" });
  const u = await prisma.staffUser.findUnique({ where: { id: staffId } });
  if (!u) throw fail(404, "Account not found.");
  await guardTarget(actor, u, "users.suspend", ip);
  if (u.status === to) return u;
  if (to === "ACTIVE" && u.status === "PENDING_VERIFICATION") throw fail(409, "This account hasn't been set up yet. Send a new invite link instead.");
  if (to !== "ACTIVE" && u.role === "SUPER_ADMIN" && u.status === "ACTIVE" && (await activeSuperAdmins(u.id)) < 1) {
    await refuse(actor, "This is the only active super administrator. Make another super administrator first.", u.id, ip, 409);
  }
  const now = new Date();
  const [updated] = await prisma.$transaction([
    prisma.staffUser.update({ where: { id: u.id }, data: { status: to, active: to === "ACTIVE", statusReason: reason, statusChangedAt: now, statusChangedById: actor.id, ...(to !== "ACTIVE" ? { sessionVersion: { increment: 1 } } : { failedLoginCount: 0, lockedUntil: null }) } }),
    prisma.accountStatusChange.create({ data: { accountType: "STAFF", accountId: u.id, fromStatus: u.status, toStatus: to, reason, actorId: actor.id, actorName: actor.name } }),
    ...(to !== "ACTIVE" ? [prisma.authToken.updateMany({ where: { staffId: u.id, usedAt: null }, data: { usedAt: now } })] : []),
  ]);
  await audit({ actor, action: "ACCOUNT_STATUS_CHANGED", entityType: "StaffUser", entityId: u.id, reason, summary: `${u.name}: ${STATUS_LABEL[u.status as AccountStatus] ?? u.status} → ${STATUS_LABEL[to]}`, before: { status: u.status }, after: { status: to }, ip });
  return updated;
}

/** Changes the base (platform) role. Admin roles on either side need a super administrator. */
/**
 * Links a team-manager account to its institution's registry record (Part 7): team registration and squad access use
 * the record, never the typed name. Only institutions that can take part (not rejected, archived or merged).
 */
export async function setStaffInstitution(staffId: string, institutionId: string | null, actor: StaffActor, ip: string | null) {
  const u = await prisma.staffUser.findUnique({ where: { id: staffId } });
  if (!u) throw fail(404, "Account not found.");
  await guardTarget(actor, u, "users.update", ip);
  if (u.role !== "TEAM_MANAGER") throw fail(409, "Only team-manager accounts are linked to an institution here (representatives get theirs through an approved request).");
  let name: string | null = null;
  if (institutionId) {
    const inst = await prisma.institution.findUnique({ where: { id: institutionId }, select: { officialName: true, status: true } });
    if (!inst || ["REJECTED", "ARCHIVED", "MERGED"].includes(inst.status)) throw fail(400, "Choose an institution from the registry.", { institutionId: "Not available" });
    name = inst.officialName;
  }
  await prisma.staffUser.update({ where: { id: staffId }, data: { institutionId, ...(name ? { institution: name } : {}) } });
  await audit({ actor, action: "STAFF_CHANGED", entityType: "StaffUser", entityId: staffId, summary: `${u.name}: institution record ${name ?? "removed"}`, before: { institutionId: u.institutionId }, after: { institutionId }, ip });
}

export async function changeBaseRole(staffId: string, role: StaffRole, reasonText: string, extra: { sportId?: string | null; institution?: string | null }, actor: StaffActor, ip: string | null) {
  const reason = reasonText.trim();
  if (reason.length < 3) throw fail(400, "Give a reason.", { reason: "Required" });
  if (!(STAFF_ROLES as readonly string[]).includes(role)) throw fail(400, "Unknown role.");
  const u = await prisma.staffUser.findUnique({ where: { id: staffId } });
  if (!u) throw fail(404, "Account not found.");
  await guardTarget(actor, u, "users.assign_roles", ip);
  if (isAdminRole(role) && actor.role !== "SUPER_ADMIN") await refuse(actor, "Only a super administrator can make someone an administrator.", u.id, ip);
  if (u.role === role) return u;
  if (u.role === "SUPER_ADMIN" && u.status === "ACTIVE" && (await activeSuperAdmins(u.id)) < 1) await refuse(actor, "This is the only active super administrator. Make another super administrator first.", u.id, ip, 409);
  if (role === "COACH" && !extra.sportId) throw fail(400, "Choose the coach's sport.", { sportId: "Required for coaches" });
  if (role === "TEAM_MANAGER") {
    if (!extra.institution?.trim()) throw fail(400, "Enter the institution this manager represents.", { institution: "Required for team managers" });
    const held = await prisma.roleAssignment.count({ where: { staffId: u.id, status: "ACTIVE", scopeType: { in: ["TOURNAMENT", "COURT"] } } });
    if (held) throw fail(409, `Remove this person's ${held} tournament role(s) first: team managers can't hold tournament roles.`);
  }
  const updated = await prisma.staffUser.update({
    where: { id: u.id },
    data: { role, sessionVersion: { increment: 1 }, sportId: role === "COACH" ? extra.sportId ?? null : null, institution: role === "TEAM_MANAGER" ? extra.institution!.trim() : u.role === "TEAM_MANAGER" ? null : u.institution },
  });
  await audit({ actor, action: "ACCOUNT_ROLE_CHANGED", entityType: "StaffUser", entityId: u.id, reason, summary: `${u.name}: base role ${u.role} → ${role}`, before: { role: u.role }, after: { role }, ip });
  return updated;
}

/** Ends every session of an account ("sign out everywhere"); for yourself or, as an administrator, for others. */
export async function revokeSessions(staffId: string, actor: StaffActor, ip: string | null) {
  const u = await prisma.staffUser.findUnique({ where: { id: staffId } });
  if (!u) throw fail(404, "Account not found.");
  if (u.id !== actor.id) await guardTarget(actor, u, "users.suspend", ip);
  await prisma.staffUser.update({ where: { id: u.id }, data: { sessionVersion: { increment: 1 } } });
  await audit({ actor, action: "SESSIONS_REVOKED", entityType: "StaffUser", entityId: u.id, summary: u.id === actor.id ? "Signed out on all devices" : `All sessions of ${u.name} ended`, ip });
}

// ---------------------------------------------------------------- participant accounts
/** Suspends or reactivates a participant (student) account. Their registrations and documents are not touched. */
export async function setParticipantStatus(studentId: string, to: "ACTIVE" | "SUSPENDED", reasonText: string, actor: StaffActor, ip: string | null) {
  const reason = reasonText.trim();
  if (reason.length < 3) throw fail(400, "Give a reason.", { reason: "Required" });
  if (!isGlobalAdmin(actor) || !(await can(actor, "users.suspend"))) await refuse(actor, "You do not have permission to do this.", studentId, ip);
  const s = await prisma.student.findUnique({ where: { id: studentId } });
  if (!s) throw fail(404, "Participant not found.");
  if (s.accountStatus === to) return s;
  const [updated] = await prisma.$transaction([
    prisma.student.update({ where: { id: s.id }, data: { accountStatus: to, accountStatusReason: reason, ...(to === "SUSPENDED" ? { sessionVersion: { increment: 1 } } : {}) } }),
    prisma.accountStatusChange.create({ data: { accountType: "PARTICIPANT", accountId: s.id, fromStatus: s.accountStatus, toStatus: to, reason, actorId: actor.id, actorName: actor.name } }),
  ]);
  await audit({ actor, action: "ACCOUNT_STATUS_CHANGED", entityType: "Student", entityId: s.id, studentId: s.id, reason, summary: `Participant account ${to === "SUSPENDED" ? "suspended" : "reactivated"}`, before: { accountStatus: s.accountStatus }, after: { accountStatus: to }, ip });
  return updated;
}

// ---------------------------------------------------------------- sign-in lockout
/** Records a failed password for an existing account; locks it for 15 minutes after 5 in a row. */
export async function recordFailedLogin(staffId: string, ip: string | null) {
  const u = await prisma.staffUser.update({ where: { id: staffId }, data: { failedLoginCount: { increment: 1 } } });
  if (u.failedLoginCount >= LOCK_AFTER_FAILURES) {
    await prisma.staffUser.update({ where: { id: staffId }, data: { failedLoginCount: 0, lockedUntil: new Date(Date.now() + LOCK_MINUTES * 60_000) } });
    await audit({ actor: { type: "SYSTEM" }, action: "LOGIN_LOCKED", outcome: "DENIED", entityType: "StaffUser", entityId: staffId, summary: `Sign-in locked for ${LOCK_MINUTES} minutes after ${LOCK_AFTER_FAILURES} wrong passwords`, ip });
  }
}

// ---------------------------------------------------------------- institution users: self sign-up
/**
 * Someone from another institution creates an account. It is an INSTITUTION USER (base role REPRESENTATIVE) that can
 * do nothing except ask to represent an institution. The account stays PENDING_VERIFICATION until the person opens
 * the link sent to their email (which proves they own it) and sets a password. Without email delivery this can't
 * work, so it says so instead of pretending. The answer never reveals whether the email already has an account.
 */
export async function selfSignupInstitutionUser(nameRaw: string, emailRaw: string, ip: string | null) {
  const { emailService } = await import("../services");
  if (!emailService()) throw fail(503, "Self sign-up needs email delivery, which isn't set up yet. Ask the MIT-WPU sports office to invite you instead.");
  const name = nameRaw.trim(), email = emailRaw.trim().toLowerCase();
  if (name.length < 2) throw fail(400, "Enter your full name.", { name: "Required" });
  const generic = { message: "If this email can be used, we've sent a link to it. Open it within 72 hours to set your password." };
  if (await prisma.staffUser.findUnique({ where: { email } })) return generic;
  const recent = await prisma.staffUser.count({ where: { role: "REPRESENTATIVE", createdAt: { gt: new Date(Date.now() - 3_600_000) }, statusChangedById: null } });
  if (recent > 200) throw fail(429, "Too many sign-ups right now. Try again later.");
  const user = await prisma.staffUser.create({ data: { name, email, role: "REPRESENTATIVE", passwordHash: await bcrypt.hash(randomBytes(32).toString("hex"), 12), status: "PENDING_VERIFICATION", active: false, statusChangedAt: new Date() } });
  await prisma.accountStatusChange.create({ data: { accountType: "STAFF", accountId: user.id, fromStatus: "NONE", toStatus: "PENDING_VERIFICATION", reason: "Self sign-up (institution user)", actorName: name } });
  const { link, expiresAt } = await issueToken(user.id, "INVITE", null);
  await emailLink(email, "Confirm your MIT-WPU Sports & Gymkhana account", "Open this link to confirm your email and set your password:", link, expiresAt);
  await audit({ actor: { type: "SYSTEM" }, action: "ACCOUNT_INVITED", entityType: "StaffUser", entityId: user.id, summary: "Institution user signed up (email confirmation sent)", ip });
  return generic;
}

import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "./auth";
import { prisma } from "./prisma";
import { ApiError } from "./api";
import type { Actor } from "./audit";
import { isStaffRole, roleSatisfies, type StaffRole } from "./constants";
import { can, type Permission } from "./permissions";

export type StaffSession = { id: string; name: string; role: StaffRole; sportId: string | null };

/**
 * The signed-in user, or null. Sessions are checked against the database on every call: a suspended, deactivated or
 * not-yet-set-up account, or a session older than the account's last password change / "sign out everywhere", is
 * treated as signed out — everywhere that uses this, not only the routes that check roles.
 */
export async function getSessionUser() {
  const session = await getServerSession(authOptions);
  const user = session?.user;
  if (!user?.id) return null;
  if (user.role === "STUDENT") {
    const s = await prisma.student.findUnique({ where: { id: user.id }, select: { accountStatus: true, sessionVersion: true } });
    if (!s || s.accountStatus !== "ACTIVE" || s.sessionVersion !== (user.sv ?? 0)) return null;
    return user;
  }
  const u = await prisma.staffUser.findUnique({ where: { id: user.id }, select: { status: true, active: true, sessionVersion: true, role: true } });
  if (!u || u.status !== "ACTIVE" || !u.active || u.sessionVersion !== (user.sv ?? 0)) return null;
  // The role in the cookie may be stale after a role change; the database wins.
  return { ...user, role: u.role as typeof user.role };
}

/**
 * Re-checks the DB on every request, so a suspended or deactivated account, a changed password or "sign out
 * everywhere" takes effect at once rather than when the 12-hour session would have expired. The role always comes
 * from the database, never from the session cookie.
 */
async function loadStaff(id: string, sv: number | undefined): Promise<StaffSession | null> {
  const u = await prisma.staffUser.findUnique({ where: { id }, select: { id: true, name: true, role: true, sportId: true, active: true, status: true, sessionVersion: true } });
  if (!u || !u.active || u.status !== "ACTIVE" || !isStaffRole(u.role)) return null;
  if ((sv ?? 0) !== u.sessionVersion) return null;
  return { id: u.id, name: u.name, role: u.role, sportId: u.sportId };
}

/** For server components/pages. Redirects to login or the 403 page. */
export async function requireStaffPage(roles: readonly StaffRole[], callbackUrl: string): Promise<StaffSession> {
  const user = await getSessionUser();
  if (!user || user.role === "STUDENT") redirect(`/staff/login?callbackUrl=${encodeURIComponent(callbackUrl)}`);
  const staff = await loadStaff(user.id, user.sv);
  if (!staff) redirect(`/staff/login?callbackUrl=${encodeURIComponent(callbackUrl)}`);
  if (!roleSatisfies(staff.role, roles)) redirect("/forbidden");
  return staff;
}

/** For API routes. Throws 401/403 ApiError. */
export async function requireStaffApi(roles: readonly StaffRole[]): Promise<StaffSession> {
  const user = await getSessionUser();
  if (!user || user.role === "STUDENT") throw new ApiError(401, "Please sign in.");
  const staff = await loadStaff(user.id, user.sv);
  if (!staff) throw new ApiError(401, "Please sign in.");
  if (!roleSatisfies(staff.role, roles)) throw new ApiError(403, "You do not have permission to do this.");
  return staff;
}

export async function requireStudentApi() {
  const user = await getSessionUser();
  if (!user || user.role !== "STUDENT") throw new ApiError(401, "Please verify your mobile or email to continue.");
  const student = await prisma.student.findUnique({ where: { id: user.id } });
  if (!student || (user.sv ?? 0) !== student.sessionVersion) throw new ApiError(401, "Your session has ended. Please sign in again.");
  if (student.accountStatus !== "ACTIVE") throw new ApiError(403, "This account is suspended. Contact the sports office.");
  return student;
}

/** For signed-in staff pages that any active staff account may open (e.g. My access). */
export async function requireAnyStaffPage(callbackUrl: string): Promise<StaffSession> {
  const user = await getSessionUser();
  if (!user || user.role === "STUDENT") redirect(`/staff/login?callbackUrl=${encodeURIComponent(callbackUrl)}`);
  const staff = await loadStaff(user.id, user.sv);
  if (!staff) redirect(`/staff/login?callbackUrl=${encodeURIComponent(callbackUrl)}`);
  return staff;
}

export async function requireAnyStaffApi(): Promise<StaffSession> {
  const user = await getSessionUser();
  if (!user || user.role === "STUDENT") throw new ApiError(401, "Please sign in.");
  const staff = await loadStaff(user.id, user.sv);
  if (!staff) throw new ApiError(401, "Please sign in.");
  return staff;
}

export function staffActor(s: StaffSession): Actor {
  return { type: "STAFF", id: s.id, name: s.name, role: s.role };
}

export function studentActor(s: { id: string; fullName: string | null; mobile: string | null; email: string | null }): Actor {
  return { type: "STUDENT", id: s.id, name: s.fullName ?? s.mobile ?? s.email ?? "Student" };
}

/**
 * For pages scoped to one tournament: any active staff member who holds `perm` there (global admins always).
 * Redirects to login or the 403 page otherwise.
 */
export async function requireTournamentPage(perm: Permission | Permission[], tournamentId: string | null, callbackUrl: string): Promise<StaffSession> {
  const staff = await requireStaffPage(["ADMIN", "OFFICIAL", "MEDICAL", "COACH"], callbackUrl);
  const perms = Array.isArray(perm) ? perm : [perm];
  for (const p of perms) if (await can(staff, p, { tournamentId })) return staff;
  redirect("/forbidden");
}

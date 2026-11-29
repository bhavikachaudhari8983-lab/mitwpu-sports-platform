// Role-based access control, evaluated on the server for every protected action.
//
// A staff account's access = its BASE ROLE (platform level) + its ACTIVE ROLE ASSIGNMENTS (scoped to one tournament,
// team, court or — after the Institutions module — institution). Evaluation:
//   1. The account must be ACTIVE (suspended / deactivated / pending accounts get nothing; see rbac.ts).
//   2. Platform administrators (ADMIN, SUPER_ADMIN) hold every permission everywhere.
//   3. Otherwise a permission is granted if the base role grants it, or any assignment that is ACTIVE, not expired,
//      and whose scope contains the resource grants it. Grants only add up; nothing in one tournament carries over to
//      another.
//   4. Match-level permissions (matches.score, results.approve) additionally need the match: a per-match duty
//      (MatchOfficial) or a tournament-wide referee/scorer assignment (optionally limited to the match's court).
//   5. Everything else is denied.
// The catalogue below is code, not data, on purpose: what a role can do is reviewed and tested, and can't be widened
// by editing a database row. Assignments (who holds which role where) are data.
// (Relative imports only: also used by tests and scripts.)
import { prisma } from "./prisma";
import { ApiError } from "./api";
import { audit } from "./audit";

// ---------------------------------------------------------------- permission catalogue
export const PERMISSION_INFO = {
  // Platform level (only platform administrators)
  "users.view": { level: "PLATFORM", label: "See staff and participant accounts" },
  "users.create": { level: "PLATFORM", label: "Invite staff accounts" },
  "users.update": { level: "PLATFORM", label: "Edit accounts, send password-reset links" },
  "users.suspend": { level: "PLATFORM", label: "Suspend, deactivate and reactivate accounts" },
  "users.assign_roles": { level: "PLATFORM", label: "Change base roles; assign tournament administrators" },
  "users.manage_admins": { level: "PLATFORM", label: "Manage administrator accounts (super administrators only)" },
  "settings.manage": { level: "PLATFORM", label: "Platform settings" },
  "tournaments.create": { level: "PLATFORM", label: "Create and delete draft tournaments" },
  "audit_logs.view_all": { level: "PLATFORM", label: "Read the platform-wide audit log" },
  // Tournament level
  "tournaments.view": { level: "TOURNAMENT", label: "Open the tournament's staff screens" },
  "tournaments.update": { level: "TOURNAMENT", label: "Edit the tournament's settings" },
  "tournaments.lifecycle": { level: "TOURNAMENT", label: "Move the tournament through its stages (publish, close, cancel, archive)" },
  "tournament_staff.assign": { level: "TOURNAMENT", label: "Assign and revoke tournament staff" },
  "registrations.view": { level: "TOURNAMENT", label: "See registrations" },
  "registrations.review": { level: "TOURNAMENT", label: "Approve, reject or waitlist entries" },
  "participants.view": { level: "TOURNAMENT", label: "See participant details" },
  "participants.documents.view": { level: "TOURNAMENT", label: "Open participants' identity and eligibility documents" },
  "participants.verify": { level: "TOURNAMENT", label: "Record verification checks" },
  "participants.verify_override": { level: "TOURNAMENT", label: "Override a failed verification check (with a reason)" },
  "teams.view": { level: "TOURNAMENT", label: "See teams and squads" },
  "teams.manage": { level: "TOURNAMENT", label: "Approve teams and replacements" },
  "fixtures.manage": { level: "TOURNAMENT", label: "Set formats, generate fixtures, enter results by hand" },
  "schedule.manage": { level: "TOURNAMENT", label: "Schedule, postpone and move matches" },
  "checkin.record": { level: "TOURNAMENT", label: "Check people in at matches" },
  "matches.view": { level: "TOURNAMENT", label: "See matches and their participants" },
  "disputes.manage": { level: "TOURNAMENT", label: "Decide protests" },
  "certificates.issue": { level: "TOURNAMENT", label: "Issue, reissue and revoke certificates" },
  "announcements.publish": { level: "TOURNAMENT", label: "Publish announcements" },
  "reports.export": { level: "TOURNAMENT", label: "Download reports" },
  "audit_logs.view": { level: "TOURNAMENT", label: "Read the tournament's audit records" },
  // Match level (need the specific match)
  "matches.score": { level: "MATCH", label: "Record scores for assigned matches" },
  "results.approve": { level: "MATCH", label: "Confirm results of assigned matches" },
  // Team level
  "teams.manage_own": { level: "TEAM", label: "Manage your own team's squad" },
  // Institution level — defined now, granted only once the Institutions & Delegations module exists.
  "institution.view_own": { level: "INSTITUTION", label: "See your institution's participation" },
  "delegation.manage_own": { level: "INSTITUTION", label: "Build and submit your institution's delegation" },
} as const;
export type Permission = keyof typeof PERMISSION_INFO;
export const PERMISSIONS = Object.keys(PERMISSION_INFO) as Permission[];
const ALL = new Set<Permission>(PERMISSIONS);
const TOURNAMENT_ALL = PERMISSIONS.filter((p) => PERMISSION_INFO[p].level === "TOURNAMENT" || PERMISSION_INFO[p].level === "MATCH");

// ---------------------------------------------------------------- roles
export const PLATFORM_ADMIN_ROLES = ["ADMIN", "SUPER_ADMIN"] as const;
/** Base roles (StaffUser.role): what an account can do anywhere, before assignments. */
const BASE_ROLE_PERMS: Record<string, ReadonlySet<Permission>> = {
  SUPER_ADMIN: ALL,
  ADMIN: new Set(PERMISSIONS.filter((p) => p !== "users.manage_admins")),
  // Officials run the verification desk and QR check-in at any tournament (existing behaviour); scoring still needs
  // a match assignment.
  OFFICIAL: new Set<Permission>(["participants.verify", "checkin.record", "registrations.view", "participants.view", "matches.score"]),
  MEDICAL: new Set<Permission>(),
  COACH: new Set<Permission>(),
  TEAM_MANAGER: new Set<Permission>(["teams.manage_own"]),
};

export const ASSIGNABLE_ROLES = ["TOURNAMENT_ADMIN", "ORGANIZER", "REGISTRATION_OFFICER", "VERIFICATION_OFFICER", "REFEREE", "SCORER", "VENUE_COORDINATOR", "VOLUNTEER", "TEAM_MANAGER", "UNIVERSITY_REPRESENTATIVE"] as const;
export type AssignableRole = (typeof ASSIGNABLE_ROLES)[number];
/** Tournament-level roles shown in tournament staff screens. */
export const TOURNAMENT_ROLES = ["TOURNAMENT_ADMIN", "ORGANIZER", "REGISTRATION_OFFICER", "VERIFICATION_OFFICER", "REFEREE", "SCORER", "VENUE_COORDINATOR", "VOLUNTEER"] as const;
export type TournamentRole = (typeof TOURNAMENT_ROLES)[number];

export const ROLE_INFO: Record<AssignableRole, { label: string; scope: "TOURNAMENT" | "TEAM" | "INSTITUTION"; description: string; available: boolean }> = {
  TOURNAMENT_ADMIN: { label: "Tournament administrator", scope: "TOURNAMENT", description: "Runs one tournament fully, including its staff. No platform-wide authority.", available: true },
  ORGANIZER: { label: "Organiser", scope: "TOURNAMENT", description: "Settings, stages, registrations, fixtures, schedule, results, certificates and staff of one tournament.", available: true },
  REGISTRATION_OFFICER: { label: "Registration officer", scope: "TOURNAMENT", description: "Reviews registrations and documents; approves, rejects or waitlists entries.", available: true },
  VERIFICATION_OFFICER: { label: "Verification officer", scope: "TOURNAMENT", description: "Checks identity, age, institution and documents; checks people in.", available: true },
  REFEREE: { label: "Referee", scope: "TOURNAMENT", description: "Scores and confirms results of the tournament's matches; checks players in.", available: true },
  SCORER: { label: "Scorer", scope: "TOURNAMENT", description: "Records scores of the tournament's matches.", available: true },
  VENUE_COORDINATOR: { label: "Venue coordinator", scope: "TOURNAMENT", description: "Schedules and moves matches between courts; checks people in.", available: true },
  VOLUNTEER: { label: "Volunteer", scope: "TOURNAMENT", description: "Checks people in and sees the match list. Nothing else.", available: true },
  TEAM_MANAGER: { label: "Team manager", scope: "TEAM", description: "Manages one team's squad (team manager accounts only).", available: true },
  UNIVERSITY_REPRESENTATIVE: { label: "University representative", scope: "INSTITUTION", description: "Acts for one institution's delegation. Available once the Institutions & Delegations module exists.", available: false },
};
/** Old role names (TournamentStaff) → current names. */
export const LEGACY_ROLE: Record<string, AssignableRole> = { REGISTRATION_MANAGER: "REGISTRATION_OFFICER" };
export const TOURNAMENT_ROLE_LABEL: Record<string, string> = Object.fromEntries(ASSIGNABLE_ROLES.map((r) => [r, ROLE_INFO[r].label]));

const ROLE_PERMS: Record<AssignableRole, ReadonlySet<Permission>> = {
  TOURNAMENT_ADMIN: new Set(TOURNAMENT_ALL),
  ORGANIZER: new Set<Permission>(["tournaments.view", "tournaments.update", "tournaments.lifecycle", "tournament_staff.assign", "registrations.view", "registrations.review", "participants.view", "teams.view", "teams.manage", "fixtures.manage", "schedule.manage", "checkin.record", "matches.view", "results.approve", "disputes.manage", "certificates.issue", "announcements.publish", "reports.export", "audit_logs.view"]),
  REGISTRATION_OFFICER: new Set<Permission>(["tournaments.view", "registrations.view", "registrations.review", "participants.view", "participants.documents.view", "teams.view", "reports.export"]),
  VERIFICATION_OFFICER: new Set<Permission>(["tournaments.view", "registrations.view", "participants.view", "participants.documents.view", "participants.verify", "checkin.record"]),
  REFEREE: new Set<Permission>(["tournaments.view", "matches.view", "matches.score", "results.approve", "checkin.record"]),
  SCORER: new Set<Permission>(["tournaments.view", "matches.view", "matches.score"]),
  VENUE_COORDINATOR: new Set<Permission>(["tournaments.view", "matches.view", "schedule.manage", "checkin.record"]),
  VOLUNTEER: new Set<Permission>(["tournaments.view", "matches.view", "checkin.record"]),
  TEAM_MANAGER: new Set<Permission>(["teams.manage_own"]),
  UNIVERSITY_REPRESENTATIVE: new Set<Permission>(["institution.view_own", "delegation.manage_own"]),
};
export function permissionsOfRole(role: string): Permission[] {
  const r = (LEGACY_ROLE[role] ?? role) as AssignableRole;
  return [...(ROLE_PERMS[r] ?? [])];
}
export function permissionsOfBaseRole(role: string): Permission[] {
  return [...(BASE_ROLE_PERMS[role] ?? [])];
}

// ---------------------------------------------------------------- evaluation
export type PermissionSubject = { id: string; role: string };
export type PermissionScope = { tournamentId?: string | null; matchId?: string | null; teamId?: string | null };
const MATCH_SCOPED: ReadonlySet<Permission> = new Set(["matches.score", "results.approve"]);

export function isGlobalAdmin(s: Pick<PermissionSubject, "role">) {
  return (PLATFORM_ADMIN_ROLES as readonly string[]).includes(s.role);
}

/** Active, unexpired assignments of a staff member (optionally only in one tournament). */
export async function activeAssignments(staffId: string, tournamentId?: string | null, now = new Date()) {
  return prisma.roleAssignment.findMany({
    where: { staffId, status: "ACTIVE", OR: [{ expiresAt: null }, { expiresAt: { gt: now } }], ...(tournamentId !== undefined ? { tournamentId } : {}) },
    orderBy: { assignedAt: "asc" },
  });
}

/** Pure: does a base role plus a set of assignment roles grant the permission (ignoring match scope)? */
export function rolesGrant(baseRole: string, assignmentRoles: readonly string[], perm: Permission): boolean {
  if (BASE_ROLE_PERMS[baseRole]?.has(perm)) return true;
  return assignmentRoles.some((r) => ROLE_PERMS[(LEGACY_ROLE[r] ?? r) as AssignableRole]?.has(perm));
}

async function contextOfMatch(matchId: string) {
  const m = await prisma.match.findUnique({ where: { id: matchId }, select: { courtId: true, event: { select: { tournamentId: true } } } });
  return m ? { tournamentId: m.event.tournamentId, courtId: m.courtId } : null;
}

/** Whether `staff` may do `perm` in `scope`. See the header for the rules. Platform-level permissions need no scope. */
export async function can(staff: PermissionSubject, perm: Permission, scope: PermissionScope = {}): Promise<boolean> {
  if (isGlobalAdmin(staff)) return staff.role === "SUPER_ADMIN" || perm !== "users.manage_admins";
  const level = PERMISSION_INFO[perm].level;
  if (level === "PLATFORM" || level === "INSTITUTION") return false; // institution access arrives with that module
  let tournamentId = scope.tournamentId ?? null;
  let courtId: string | null = null;
  if (scope.matchId) {
    const m = await contextOfMatch(scope.matchId);
    if (!m) return false;
    tournamentId = m.tournamentId;
    courtId = m.courtId;
  }
  if (level === "TEAM") {
    if (!scope.teamId) return BASE_ROLE_PERMS[staff.role]?.has(perm) ?? false; // e.g. "may use the team-manager area"
    const t = await prisma.team.findUnique({ where: { id: scope.teamId }, select: { managerId: true } });
    if (t?.managerId === staff.id) return rolesGrant(staff.role, [], perm);
    const a = await prisma.roleAssignment.findFirst({ where: { staffId: staff.id, role: "TEAM_MANAGER", scopeType: "TEAM", scopeId: scope.teamId, status: "ACTIVE", OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] } });
    return !!a;
  }
  const assignments = tournamentId ? await activeAssignments(staff.id, tournamentId) : [];
  const roles = assignments.map((a) => a.role);
  if (!MATCH_SCOPED.has(perm)) return rolesGrant(staff.role, roles, perm);
  if (!scope.matchId) return false;
  // Match level: only officials and tournament match staff can ever qualify.
  if (staff.role !== "OFFICIAL" && !roles.some((r) => r === "REFEREE" || r === "SCORER" || r === "TOURNAMENT_ADMIN")) return false;
  const wide = assignments.filter((a) => ["REFEREE", "SCORER", "TOURNAMENT_ADMIN"].includes(a.role) && rolesGrant("", [a.role], perm));
  if (wide.some((a) => a.role === "TOURNAMENT_ADMIN" || a.scopeType === "TOURNAMENT" || (a.scopeType === "COURT" && a.scopeId === courtId))) return true;
  const duties = perm === "results.approve" ? ["REFEREE"] : ["SCOREKEEPER", "REFEREE"];
  return !!(await prisma.matchOfficial.findFirst({ where: { matchId: scope.matchId, staffId: staff.id, duty: { in: duties } }, select: { id: true } }));
}

/** For API routes: throws 403 (and records the refusal) unless allowed. */
export async function requirePermission(staff: PermissionSubject & { name?: string }, perm: Permission, scope: PermissionScope = {}): Promise<void> {
  if (await can(staff, perm, scope)) return;
  await audit({
    actor: { type: "STAFF", id: staff.id, name: staff.name ?? "Staff", role: staff.role as never }, action: "ACCESS_DENIED", outcome: "DENIED",
    entityType: scope.matchId ? "Match" : scope.teamId ? "Team" : scope.tournamentId ? "Tournament" : "Platform", entityId: scope.matchId ?? scope.teamId ?? scope.tournamentId ?? undefined,
    summary: `Access denied: ${perm}`, details: { permission: perm, scope },
  }).catch(() => {});
  throw new ApiError(403, "You do not have permission to do this.");
}

/** Tournaments in which this staff member has any active assignment ("ALL" for platform administrators). */
export async function myTournamentIds(staff: PermissionSubject): Promise<string[] | "ALL"> {
  if (isGlobalAdmin(staff)) return "ALL";
  const rows = await activeAssignments(staff.id);
  return [...new Set(rows.map((r) => r.tournamentId).filter((x): x is string => !!x))];
}

/** Every permission a staff member effectively holds in one tournament (for "My access" and permission previews). */
export async function effectivePermissions(staff: PermissionSubject, tournamentId: string | null): Promise<Permission[]> {
  if (isGlobalAdmin(staff)) return PERMISSIONS.filter((p) => staff.role === "SUPER_ADMIN" || p !== "users.manage_admins");
  const roles = tournamentId ? (await activeAssignments(staff.id, tournamentId)).map((a) => a.role) : [];
  return PERMISSIONS.filter((p) => PERMISSION_INFO[p].level !== "PLATFORM" && rolesGrant(staff.role, roles, p));
}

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
  "tournaments.create": { level: "PLATFORM", label: "Create tournaments" },
  "tournaments.delete_draft": { level: "PLATFORM", label: "Delete draft tournaments that have nothing in them" },
  "tournaments.approve": { level: "PLATFORM", label: "Approve tournaments submitted for approval" },
  "tournaments.reject": { level: "PLATFORM", label: "Reject tournaments or return them for changes" },
  "tournaments.reopen": { level: "PLATFORM", label: "Reopen archived, cancelled or completed tournaments; controlled corrections" },
  // Tournament settings & rules (Part 4) — platform level: shared catalogues and approval
  "tournament_settings.approve": { level: "PLATFORM", label: "Approve tournament settings submitted for approval" },
  "tournament_settings.manage_rulebooks": { level: "PLATFORM", label: "Manage the rulebook library and governing bodies" },
  "audit_logs.view_all": { level: "PLATFORM", label: "Read the platform-wide audit log" },
  // Tournament level
  "tournaments.view": { level: "TOURNAMENT", label: "Open the tournament's staff screens" },
  "tournaments.update": { level: "TOURNAMENT", label: "Edit the tournament's settings" },
  "tournaments.lifecycle": { level: "TOURNAMENT", label: "Move through the operational stages (verification, fixtures, start)" },
  "tournaments.submit_approval": { level: "TOURNAMENT", label: "Submit the tournament for approval" },
  "tournaments.publish": { level: "TOURNAMENT", label: "Publish the tournament" },
  "tournaments.open_registration": { level: "TOURNAMENT", label: "Open or reopen registration" },
  "tournaments.close_registration": { level: "TOURNAMENT", label: "Close registration" },
  "tournaments.change_dates": { level: "TOURNAMENT", label: "Change tournament, registration and event dates" },
  "tournaments.change_venue": { level: "TOURNAMENT", label: "Change, add or remove venues" },
  "tournaments.postpone": { level: "TOURNAMENT", label: "Postpone the tournament and confirm new dates" },
  "tournaments.pause": { level: "TOURNAMENT", label: "Pause the tournament while in progress" },
  "tournaments.resume": { level: "TOURNAMENT", label: "Resume a paused tournament" },
  "tournaments.cancel": { level: "TOURNAMENT", label: "Cancel the tournament" },
  "tournaments.complete": { level: "TOURNAMENT", label: "Mark the tournament completed" },
  "tournaments.archive": { level: "TOURNAMENT", label: "Archive the tournament" },
  "tournaments.view_history": { level: "TOURNAMENT", label: "See the tournament's activity history" },
  "tournaments.manage_visibility": { level: "TOURNAMENT", label: "Change who can see the tournament" },
  // Tournament settings & rules (Part 4) — tournament level
  "tournament_settings.view": { level: "TOURNAMENT", label: "See the tournament's settings and rules" },
  "tournament_settings.create": { level: "TOURNAMENT", label: "Start the tournament's settings" },
  "tournament_settings.update": { level: "TOURNAMENT", label: "Edit general settings (participation, host, governing bodies, format)" },
  "tournament_settings.submit_approval": { level: "TOURNAMENT", label: "Submit settings for approval" },
  "tournament_settings.publish": { level: "TOURNAMENT", label: "Publish settings (new version)" },
  "tournament_settings.manage_rules": { level: "TOURNAMENT", label: "Manage written rules and attach rulebooks" },
  "tournament_settings.manage_eligibility": { level: "TOURNAMENT", label: "Manage eligibility criteria" },
  "tournament_settings.manage_registration": { level: "TOURNAMENT", label: "Manage registration settings and required documents" },
  "tournament_settings.manage_team_rules": { level: "TOURNAMENT", label: "Manage team settings" },
  "tournament_settings.manage_events": { level: "TOURNAMENT", label: "Configure the tournament's events" },
  "tournament_settings.manage_deadlines": { level: "TOURNAMENT", label: "Manage deadlines" },
  "tournament_settings.view_history": { level: "TOURNAMENT", label: "See settings versions and changes" },
  "tournament_settings.export": { level: "TOURNAMENT", label: "Download the settings" },
  "tournament_staff.assign": { level: "TOURNAMENT", label: "Assign and revoke tournament staff" },
  // Registrations (Part 5). SHARED ones work for tournament staff (tournament scope) and for an institution's approved
  // representatives (institution scope: their own institution's registrations only).
  "registrations.view": { level: "SHARED", label: "See registrations" },
  "registrations.create": { level: "SHARED", label: "Start registrations (institution: for its own athletes and teams)" },
  "registrations.edit": { level: "SHARED", label: "Edit draft registrations and answer correction requests" },
  "registrations.submit": { level: "SHARED", label: "Submit registrations" },
  "registrations.resubmit": { level: "SHARED", label: "Resubmit registrations after a correction request" },
  "registrations.withdraw": { level: "SHARED", label: "Withdraw registrations" },
  "registrations.manage_documents": { level: "SHARED", label: "Upload registration documents (staff: review them)" },
  "registrations.export": { level: "SHARED", label: "Export registration lists" },
  "registrations.review": { level: "TOURNAMENT", label: "Review registrations: pass review steps, add notes, mark documents missing" },
  "registrations.approve": { level: "TOURNAMENT", label: "Approve registrations" },
  "registrations.reject": { level: "TOURNAMENT", label: "Reject or cancel registrations (with a reason)" },
  "registrations.request_correction": { level: "TOURNAMENT", label: "Ask applicants for corrections" },
  "registrations.manage_waitlist": { level: "TOURNAMENT", label: "Waitlist, promote and remove waitlisted registrations" },
  "registrations.assign": { level: "TOURNAMENT", label: "Assign registrations to reviewers" },
  "registrations.confirm_institution": { level: "INSTITUTION", label: "Confirm that an athlete represents the institution" },
  // Verification & eligibility (Part 6), per tournament.
  "verification.view": { level: "TOURNAMENT", label: "See verification cases and eligibility" },
  "verification.review": { level: "TOURNAMENT", label: "Review requirements: verify, reject, ask for corrections" },
  "verification.assign": { level: "TOURNAMENT", label: "Assign verification cases to officers" },
  "verification.override": { level: "TOURNAMENT", label: "Override a requirement or exempt a participant (with a reason)" },
  "verification.decide_appeal": { level: "TOURNAMENT", label: "Decide appeals against verification decisions" },
  "verification.export": { level: "TOURNAMENT", label: "Export verification reports" },
  "participants.view": { level: "TOURNAMENT", label: "See participant details" },
  "participants.documents.view": { level: "TOURNAMENT", label: "Open participants' identity and eligibility documents" },
  "participants.verify": { level: "TOURNAMENT", label: "Record verification checks" },
  "participants.verify_override": { level: "TOURNAMENT", label: "Override a failed verification check (with a reason)" },
  "teams.view": { level: "TOURNAMENT", label: "See teams and squads" },
  "teams.manage": { level: "TOURNAMENT", label: "Approve teams and replacements" },
  "teams.unlock": { level: "TOURNAMENT", label: "Unlock a locked squad (with a reason)" },
  "teams.override": { level: "TOURNAMENT", label: "Approve a squad that breaks a rule, where the tournament allows it (with a reason)" },
  "teams.export": { level: "TOURNAMENT", label: "Export team rosters" },
  "fixtures.manage": { level: "TOURNAMENT", label: "Set formats, generate fixtures, enter results by hand" },
  "schedule.manage": { level: "TOURNAMENT", label: "Schedule, postpone and move matches" },
  "fixtures.view": { level: "TOURNAMENT", label: "See all fixtures, including draft draws and unpublished fixtures" },
  "fixtures.approve": { level: "TOURNAMENT", label: "Approve, lock and unlock draws; redraw a published draw (with a reason)" },
  "fixtures.publish": { level: "TOURNAMENT", label: "Publish an approved draw and its fixtures" },
  "fixtures.override": { level: "TOURNAMENT", label: "Let a not-yet-ready entrant into a draw (with a reason)" },
  "results.finalize": { level: "TOURNAMENT", label: "Finalise approved results (no further changes without a formal correction)" },
  "results.correct": { level: "TOURNAMENT", label: "Decide formal result corrections" },
  "matches.resolve_conflicts": { level: "TOURNAMENT", label: "Review and decide offline scoring conflicts" },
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
  "matches.operate": { level: "MATCH", label: "Run match day for assigned matches: check-in, team sheets, incidents, pause and resume" },
  // Team level
  "teams.manage_own": { level: "TEAM", label: "Manage your own team's squad" },
  // Institutions & Delegations — platform level (registry administration)
  "institutions.create": { level: "PLATFORM", label: "Add institutions to the registry" },
  "institutions.verify": { level: "PLATFORM", label: "Verify or reject institutions" },
  "institutions.suspend": { level: "PLATFORM", label: "Suspend and reactivate institutions" },
  "institutions.archive": { level: "PLATFORM", label: "Archive institutions" },
  "institutions.merge": { level: "PLATFORM", label: "Merge duplicate institutions" },
  "representatives.review": { level: "PLATFORM", label: "Review representative requests" },
  "representatives.approve": { level: "PLATFORM", label: "Approve or reject representative requests" },
  "representatives.revoke": { level: "PLATFORM", label: "Revoke representative authorisations" },
  // Any signed-in account may ask to represent an institution (nothing is granted until approved).
  "representatives.request": { level: "ACCOUNT", label: "Ask to represent an institution" },
  // Institution level: held by an institution's approved representatives, for that institution only.
  "institutions.view": { level: "INSTITUTION", label: "See the institution's full profile" },
  "institutions.update": { level: "INSTITUTION", label: "Update the institution's contact and sports-department details" },
  "representatives.view": { level: "INSTITUTION", label: "See the institution's representatives" },
  "delegations.create": { level: "INSTITUTION", label: "Start the institution's delegation for a tournament" },
  "delegations.submit": { level: "INSTITUTION", label: "Submit the institution's delegation" },
  "institution_documents.upload": { level: "INSTITUTION", label: "Upload the institution's documents" },
  // Tournament level: the tournament's organisers.
  "invitations.create": { level: "TOURNAMENT", label: "Invite institutions to the tournament" },
  "invitations.manage": { level: "TOURNAMENT", label: "Resend, extend or withdraw invitations" },
  "delegations.review": { level: "TOURNAMENT", label: "Review delegations (start review, mark incomplete)" },
  "delegations.approve": { level: "TOURNAMENT", label: "Approve delegations" },
  "delegations.reject": { level: "TOURNAMENT", label: "Reject, suspend or withdraw delegations" },
  "delegations.request_correction": { level: "TOURNAMENT", label: "Ask a delegation for corrections" },
  "institution_documents.review": { level: "TOURNAMENT", label: "Accept or reject delegation documents" },
  // Shared: the tournament's staff (for delegations in that tournament) OR the institution's representatives (their own).
  "delegations.view": { level: "SHARED", label: "See delegations" },
  "invitations.view": { level: "SHARED", label: "See invitations" },
  "institution_documents.view": { level: "SHARED", label: "See document details" },
  "institution_documents.download": { level: "SHARED", label: "Open documents" },
} as const;
export type Permission = keyof typeof PERMISSION_INFO;
export const PERMISSIONS = Object.keys(PERMISSION_INFO) as Permission[];
const ALL = new Set<Permission>(PERMISSIONS);
const TOURNAMENT_ALL = PERMISSIONS.filter((p) => ["TOURNAMENT", "MATCH", "SHARED"].includes(PERMISSION_INFO[p].level));

// ---------------------------------------------------------------- roles
export const PLATFORM_ADMIN_ROLES = ["ADMIN", "SUPER_ADMIN"] as const;
/** Base roles (StaffUser.role): what an account can do anywhere, before assignments. */
const BASE_ROLE_PERMS: Record<string, ReadonlySet<Permission>> = {
  SUPER_ADMIN: ALL,
  ADMIN: new Set(PERMISSIONS.filter((p) => p !== "users.manage_admins")),
  // Officials run the verification desk and QR check-in at any tournament (existing behaviour); scoring still needs
  // a match assignment.
  OFFICIAL: new Set<Permission>(["participants.verify", "checkin.record", "registrations.view", "participants.view", "matches.score", "matches.operate", "results.approve"]),
  MEDICAL: new Set<Permission>(),
  COACH: new Set<Permission>(),
  TEAM_MANAGER: new Set<Permission>(["teams.manage_own"]),
  // External institution staff. Nothing by itself: they may only ASK to represent an institution; everything else comes
  // from an approved, institution-scoped UNIVERSITY_REPRESENTATIVE assignment.
  REPRESENTATIVE: new Set<Permission>(["representatives.request"]),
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
  // Not assignable by hand: created only by approving a representative request (representatives.ts).
  UNIVERSITY_REPRESENTATIVE: { label: "Institution representative", scope: "INSTITUTION", description: "Acts for one institution: its profile, invitations, delegations and documents. Given only by approving a representative request.", available: false },
};
/** Old role names (TournamentStaff) → current names. */
export const LEGACY_ROLE: Record<string, AssignableRole> = { REGISTRATION_MANAGER: "REGISTRATION_OFFICER" };
export const TOURNAMENT_ROLE_LABEL: Record<string, string> = Object.fromEntries(ASSIGNABLE_ROLES.map((r) => [r, ROLE_INFO[r].label]));

const ROLE_PERMS: Record<AssignableRole, ReadonlySet<Permission>> = {
  TOURNAMENT_ADMIN: new Set(TOURNAMENT_ALL),
  ORGANIZER: new Set<Permission>(["tournaments.view", "tournaments.update", "tournaments.lifecycle", "tournament_staff.assign", "registrations.view", "registrations.review", "registrations.approve", "registrations.reject", "registrations.request_correction", "registrations.manage_waitlist", "registrations.assign", "registrations.export", "registrations.manage_documents", "registrations.withdraw", "verification.view", "verification.review", "verification.assign", "verification.override", "verification.decide_appeal", "verification.export", "participants.view", "teams.view", "teams.manage", "teams.unlock", "teams.override", "teams.export", "fixtures.manage", "fixtures.view", "fixtures.publish", "schedule.manage", "checkin.record", "matches.view", "matches.operate", "matches.resolve_conflicts", "results.approve", "disputes.manage", "certificates.issue", "announcements.publish", "reports.export", "audit_logs.view",
    "tournament_settings.view", "tournament_settings.create", "tournament_settings.update", "tournament_settings.submit_approval", "tournament_settings.publish", "tournament_settings.manage_rules", "tournament_settings.manage_eligibility",
    "tournament_settings.manage_registration", "tournament_settings.manage_team_rules", "tournament_settings.manage_events", "tournament_settings.manage_deadlines", "tournament_settings.view_history", "tournament_settings.export",
    "tournaments.submit_approval", "tournaments.publish", "tournaments.open_registration", "tournaments.close_registration", "tournaments.change_dates", "tournaments.change_venue", "tournaments.postpone", "tournaments.pause", "tournaments.resume", "tournaments.complete", "tournaments.view_history", "tournaments.manage_visibility",
    "invitations.create", "invitations.manage", "invitations.view", "delegations.view", "delegations.review", "delegations.approve", "delegations.reject", "delegations.request_correction", "institution_documents.view", "institution_documents.download", "institution_documents.review"]),
  REGISTRATION_OFFICER: new Set<Permission>(["tournaments.view", "tournaments.view_history", "tournament_settings.view", "tournament_settings.view_history", "tournament_settings.export", "registrations.view", "registrations.review", "registrations.approve", "registrations.reject", "registrations.request_correction", "registrations.manage_waitlist", "registrations.export", "registrations.manage_documents", "verification.view", "verification.review", "verification.export", "participants.view", "participants.documents.view", "teams.view", "teams.export", "reports.export", "delegations.view", "invitations.view"]),
  VERIFICATION_OFFICER: new Set<Permission>(["tournaments.view", "tournament_settings.view", "registrations.view", "registrations.manage_documents", "verification.view", "verification.review", "verification.export", "participants.view", "participants.documents.view", "participants.verify", "checkin.record"]),
  REFEREE: new Set<Permission>(["tournaments.view", "matches.view", "matches.score", "matches.operate", "results.approve", "checkin.record"]),
  SCORER: new Set<Permission>(["tournaments.view", "matches.view", "matches.score", "matches.operate"]),
  VENUE_COORDINATOR: new Set<Permission>(["tournaments.view", "tournaments.view_history", "tournaments.change_venue", "matches.view", "fixtures.view", "schedule.manage", "checkin.record"]),
  VOLUNTEER: new Set<Permission>(["tournaments.view", "matches.view", "checkin.record"]),
  TEAM_MANAGER: new Set<Permission>(["teams.manage_own"]),
  UNIVERSITY_REPRESENTATIVE: new Set<Permission>(["institutions.view", "institutions.update", "representatives.view", "delegations.view", "delegations.create", "delegations.submit",
    "registrations.view", "registrations.create", "registrations.edit", "registrations.submit", "registrations.resubmit", "registrations.withdraw", "registrations.manage_documents", "registrations.export", "registrations.confirm_institution", "invitations.view", "institution_documents.view", "institution_documents.upload", "institution_documents.download"]),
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
export type PermissionScope = { tournamentId?: string | null; matchId?: string | null; teamId?: string | null; institutionId?: string | null };
const MATCH_SCOPED: ReadonlySet<Permission> = new Set(["matches.score", "results.approve", "matches.operate"]);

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
  const level: string = PERMISSION_INFO[perm].level;
  if (level === "PLATFORM") return false;
  if (level === "ACCOUNT") return BASE_ROLE_PERMS[staff.role]?.has(perm) ?? false;
  // Institution scope: only the institution's approved representatives, and only for that institution.
  if ((level === "INSTITUTION" || level === "SHARED") && scope.institutionId && (await institutionGrant(staff, scope.institutionId, perm))) return true;
  if (level === "INSTITUTION") return false;
  if (level === "SHARED" && !scope.tournamentId && !scope.matchId) return false;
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
  if (staff.role !== "OFFICIAL" && !roles.some((r) => r === "REFEREE" || r === "SCORER" || r === "TOURNAMENT_ADMIN" || r === "ORGANIZER")) return false;
  // Tournament-wide match staff (organisers run any match; referees/scorers scoped to the tournament or a court).
  const wide = assignments.filter((a) => ["REFEREE", "SCORER", "TOURNAMENT_ADMIN", "ORGANIZER"].includes(a.role) && rolesGrant("", [a.role], perm));
  if (wide.some((a) => a.role === "TOURNAMENT_ADMIN" || a.role === "ORGANIZER" || a.scopeType === "TOURNAMENT" || (a.scopeType === "COURT" && a.scopeId === courtId))) return true;
  // Otherwise only an active assignment to this match, with a duty that allows it (replaced / declined rows don't count).
  const { SCORING_DUTIES, APPROVING_DUTIES, ACTIVE_OFFICIAL } = await import("./match-config");
  const duties = perm === "results.approve" ? APPROVING_DUTIES : perm === "matches.score" ? SCORING_DUTIES : null;
  if (staff.role !== "OFFICIAL" && !roles.length) return false;
  return !!(await prisma.matchOfficial.findFirst({ where: { matchId: scope.matchId, staffId: staff.id, status: { in: [...ACTIVE_OFFICIAL] }, ...(duties ? { duty: { in: [...duties] } } : {}) }, select: { id: true } }));
}

/** Read-only institution permissions: still held while the institution is suspended, archived or merged. */
const INSTITUTION_READ: ReadonlySet<Permission> = new Set(["institutions.view", "representatives.view", "delegations.view", "invitations.view", "institution_documents.view", "institution_documents.download", "registrations.view", "registrations.export"]);

/**
 * Does the staff member hold `perm` for this institution through an approved representative authorisation?
 * Needs BOTH an active, unexpired UNIVERSITY_REPRESENTATIVE assignment scoped to the institution AND the matching
 * representative record still APPROVED (revoking either ends access on the next request). A suspended / archived /
 * merged / rejected institution leaves its representatives read-only access.
 */
async function institutionGrant(staff: PermissionSubject, institutionId: string, perm: Permission): Promise<boolean> {
  if (!ROLE_PERMS.UNIVERSITY_REPRESENTATIVE.has(perm)) return false;
  const now = new Date();
  const a = await prisma.roleAssignment.findFirst({ where: { staffId: staff.id, role: "UNIVERSITY_REPRESENTATIVE", scopeType: "INSTITUTION", scopeId: institutionId, status: "ACTIVE", OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] }, select: { id: true } });
  if (!a) return false;
  const rep = await prisma.institutionRepresentative.findFirst({ where: { roleAssignmentId: a.id, staffId: staff.id, institutionId, status: "APPROVED" }, select: { id: true } });
  if (!rep) return false;
  if (INSTITUTION_READ.has(perm)) return true;
  const inst = await prisma.institution.findUnique({ where: { id: institutionId }, select: { status: true } });
  return inst?.status === "VERIFIED";
}

/** Institutions this staff member currently represents (approved and active). */
export async function myInstitutionIds(staff: PermissionSubject): Promise<string[]> {
  const now = new Date();
  const rows = await prisma.roleAssignment.findMany({ where: { staffId: staff.id, role: "UNIVERSITY_REPRESENTATIVE", scopeType: "INSTITUTION", status: "ACTIVE", OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] }, select: { id: true, scopeId: true } });
  if (!rows.length) return [];
  const ok = await prisma.institutionRepresentative.findMany({ where: { roleAssignmentId: { in: rows.map((r) => r.id) }, status: "APPROVED" }, select: { institutionId: true } });
  return [...new Set(ok.map((r) => r.institutionId))];
}

/** For API routes: throws 403 (and records the refusal) unless allowed. */
export async function requirePermission(staff: PermissionSubject & { name?: string }, perm: Permission, scope: PermissionScope = {}): Promise<void> {
  if (await can(staff, perm, scope)) return;
  await audit({
    actor: { type: "STAFF", id: staff.id, name: staff.name ?? "Staff", role: staff.role as never }, action: "ACCESS_DENIED", outcome: "DENIED",
    entityType: scope.matchId ? "Match" : scope.teamId ? "Team" : scope.institutionId ? "Institution" : scope.tournamentId ? "Tournament" : "Platform", entityId: scope.matchId ?? scope.teamId ?? scope.institutionId ?? scope.tournamentId ?? undefined,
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
  return PERMISSIONS.filter((p) => !["PLATFORM", "INSTITUTION"].includes(PERMISSION_INFO[p].level) && rolesGrant(staff.role, roles, p));
}

/** Permissions held for one institution (through an approved representative authorisation). */
export async function institutionPermissions(staff: PermissionSubject, institutionId: string): Promise<Permission[]> {
  const out: Permission[] = [];
  for (const p of ROLE_PERMS.UNIVERSITY_REPRESENTATIVE) if (await can(staff, p, { institutionId })) out.push(p);
  return out;
}

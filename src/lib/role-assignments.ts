// Scoped role assignments: who holds which role, where, until when, given by whom. Rows are never deleted: revoking
// keeps the row (status REVOKED, who, when, why) so access history stays answerable.
//
// Safeguards (all enforced here, on the server):
//  - nobody assigns or revokes their own roles;
//  - the target must be an ACTIVE staff account (not suspended / pending / deactivated);
//  - TOURNAMENT_ADMIN is given and taken only by platform administrators; ORGANIZER also by that tournament's admin;
//  - anyone else may only hand out a role whose permissions they themselves hold in that tournament (no passing on
//    more than you have);
//  - roles of modules that don't exist yet (UNIVERSITY_REPRESENTATIVE) can't be assigned;
//  - expiry must be in the future; revoking needs a reason; an identical active assignment isn't duplicated.
// (Relative imports only.)
import { prisma } from "./prisma";
import { ApiError } from "./api";
import { audit, type Actor } from "./audit";
import { ASSIGNABLE_ROLES, LEGACY_ROLE, ROLE_INFO, TOURNAMENT_ROLE_LABEL, can, effectivePermissions, isGlobalAdmin, permissionsOfRole, type AssignableRole } from "./permissions";

type StaffActor = Extract<Actor, { type: "STAFF" }>;
export type AssignInput = {
  staffId: string;
  role: AssignableRole;
  tournamentId: string;
  /** Limit to one court of the tournament (tournament roles only). */
  courtId?: string | null;
  /** For TEAM_MANAGER: the team. */
  teamId?: string | null;
  expiresAt?: Date | null;
  note?: string | null;
};

async function mayManageRole(actor: StaffActor, role: AssignableRole, tournamentId: string): Promise<string | null> {
  if (isGlobalAdmin(actor)) return null;
  if (role === "TOURNAMENT_ADMIN") return "Only platform administrators can assign or revoke tournament administrators.";
  if (!(await can(actor, "tournament_staff.assign", { tournamentId }))) return "You can't manage staff in this tournament.";
  if (role === "ORGANIZER") {
    const mine = await prisma.roleAssignment.findFirst({ where: { staffId: actor.id, tournamentId, role: "TOURNAMENT_ADMIN", status: "ACTIVE", OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] } });
    if (!mine) return "Only a platform administrator or this tournament's administrator can assign or revoke organisers.";
    return null;
  }
  const have = new Set(await effectivePermissions(actor, tournamentId));
  const missing = permissionsOfRole(role).filter((p) => !have.has(p));
  if (missing.length) return `You can't give out the ${ROLE_INFO[role].label} role: it includes permissions you don't hold here (${missing.join(", ")}).`;
  return null;
}

async function denied(actor: StaffActor, message: string, details: Record<string, unknown>, ip: string | null): Promise<never> {
  await audit({ actor, action: "ACCESS_DENIED", outcome: "DENIED", entityType: "RoleAssignment", summary: `Role change refused: ${message}`, details, ip }).catch(() => {});
  throw new ApiError(403, message);
}

/** Gives a staff member a scoped role. Returns the (new or existing identical) assignment. */
export async function assignRole(input: AssignInput, actor: StaffActor, ip: string | null) {
  const role = (LEGACY_ROLE[input.role] ?? input.role) as AssignableRole;
  if (!(ASSIGNABLE_ROLES as readonly string[]).includes(role)) throw new ApiError(400, "Unknown role.");
  const info = ROLE_INFO[role];
  if (!info.available) throw new ApiError(409, `${info.label} can't be assigned yet: it arrives with a later module.`);
  if (input.staffId === actor.id) return denied(actor, "You can't change your own roles. Ask another administrator.", { role, tournamentId: input.tournamentId }, ip);
  const reason = await mayManageRole(actor, role, input.tournamentId);
  if (reason) return denied(actor, reason, { role, tournamentId: input.tournamentId, staffId: input.staffId }, ip);

  const [t, s] = await Promise.all([prisma.tournament.findUnique({ where: { id: input.tournamentId } }), prisma.staffUser.findUnique({ where: { id: input.staffId } })]);
  if (!t || !s) throw new ApiError(404, "Tournament or staff member not found.");
  if (s.status !== "ACTIVE" || !s.active) throw new ApiError(409, `This account is ${s.status.toLowerCase().replace("_", " ")}; it can't be given roles until it is active.`);
  if (input.expiresAt && input.expiresAt.getTime() <= Date.now()) throw new ApiError(400, "The end date must be in the future.", { expiresAt: "Must be in the future" });

  let scopeType = "TOURNAMENT";
  let scopeId = t.id;
  if (role === "TEAM_MANAGER") {
    if (s.role !== "TEAM_MANAGER") throw new ApiError(409, "Only team-manager accounts can manage a team.");
    if (!input.teamId) throw new ApiError(400, "Choose the team.", { teamId: "Required" });
    const team = await prisma.team.findUnique({ where: { id: input.teamId }, include: { event: { select: { tournamentId: true } } } });
    if (!team || team.event.tournamentId !== t.id) throw new ApiError(400, "That team isn't in this tournament.");
    scopeType = "TEAM";
    scopeId = team.id;
  } else {
    if (s.role === "TEAM_MANAGER") throw new ApiError(409, "Team managers can't hold tournament roles; they manage their own squads only.");
    if (input.courtId) {
      if (!(await prisma.court.findUnique({ where: { id: input.courtId } }))) throw new ApiError(400, "Court not found.");
      scopeType = "COURT";
      scopeId = input.courtId;
    }
  }

  const now = new Date();
  const same = await prisma.roleAssignment.findFirst({ where: { staffId: s.id, role, tournamentId: t.id, status: "ACTIVE", OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] } });
  if (same) {
    if (same.scopeType === scopeType && same.scopeId === scopeId && +(same.expiresAt ?? 0) === +(input.expiresAt ?? 0)) return same;
    throw new ApiError(409, `${s.name} already holds ${info.label} here${same.scopeType === "COURT" ? " (limited to a court)" : ""}. Revoke it first to change it.`);
  }
  const a = await prisma.roleAssignment.create({
    data: { staffId: s.id, role, scopeType, scopeId, tournamentId: t.id, assignedById: actor.id, expiresAt: input.expiresAt ?? null, note: input.note?.trim() || null },
  });
  await audit({
    actor, action: "ROLE_ASSIGNED", entityType: "RoleAssignment", entityId: a.id, ip,
    summary: `${s.name} is ${info.label} of ${t.name}${scopeType === "COURT" ? " (one court)" : ""}${a.expiresAt ? ` until ${a.expiresAt.toISOString().slice(0, 10)}` : ""}`,
    after: { staffId: s.id, role, scopeType, scopeId, tournamentId: t.id, expiresAt: a.expiresAt },
  });
  return a;
}

/** Revokes an assignment (kept, marked REVOKED). */
export async function revokeRole(assignmentId: string, reasonText: string, actor: StaffActor, ip: string | null) {
  const reason = reasonText.trim();
  if (reason.length < 3) throw new ApiError(400, "Give a reason for removing this role.", { reason: "Required" });
  const a = await prisma.roleAssignment.findUnique({ where: { id: assignmentId } });
  if (!a || a.status !== "ACTIVE") throw new ApiError(404, "This assignment isn't active.");
  if (a.staffId === actor.id) return denied(actor, "You can't change your own roles. Ask another administrator.", { assignmentId }, ip);
  const why = a.tournamentId ? await mayManageRole(actor, a.role as AssignableRole, a.tournamentId) : isGlobalAdmin(actor) ? null : "Only platform administrators can do this.";
  if (why) return denied(actor, why, { assignmentId }, ip);
  const r = await prisma.roleAssignment.update({ where: { id: a.id }, data: { status: "REVOKED", revokedAt: new Date(), revokedById: actor.id, revokeReason: reason } });
  const [s, t] = await Promise.all([prisma.staffUser.findUnique({ where: { id: a.staffId }, select: { name: true } }), a.tournamentId ? prisma.tournament.findUnique({ where: { id: a.tournamentId }, select: { name: true } }) : null]);
  await audit({
    actor, action: "ROLE_REVOKED", entityType: "RoleAssignment", entityId: a.id, reason, ip,
    summary: `${s?.name ?? "Staff"} is no longer ${TOURNAMENT_ROLE_LABEL[a.role] ?? a.role}${t ? ` of ${t.name}` : ""}`,
    before: { staffId: a.staffId, role: a.role, scopeType: a.scopeType, scopeId: a.scopeId, status: "ACTIVE" },
  });
  return r;
}

/** Assignments with names, for staff screens. `activeOnly` hides revoked and expired ones. */
export async function listAssignments(where: { tournamentId?: string; staffId?: string }, activeOnly = true) {
  const now = new Date();
  const rows = await prisma.roleAssignment.findMany({
    where: { ...where, ...(activeOnly ? { status: "ACTIVE", OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] } : {}) },
    orderBy: [{ status: "asc" }, { assignedAt: "desc" }],
  });
  const ids = [...new Set(rows.flatMap((r) => [r.staffId, r.assignedById, r.revokedById].filter((x): x is string => !!x)))];
  const tIds = [...new Set(rows.map((r) => r.tournamentId).filter((x): x is string => !!x))];
  const [people, ts, courts, teams] = await Promise.all([
    prisma.staffUser.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, email: true } }),
    prisma.tournament.findMany({ where: { id: { in: tIds } }, select: { id: true, name: true } }),
    prisma.court.findMany({ where: { id: { in: rows.filter((r) => r.scopeType === "COURT").map((r) => r.scopeId) } }, include: { venue: true } }),
    prisma.team.findMany({ where: { id: { in: rows.filter((r) => r.scopeType === "TEAM").map((r) => r.scopeId) } }, select: { id: true, name: true } }),
  ]);
  const name = new Map(people.map((p) => [p.id, p]));
  const tName = new Map(ts.map((t) => [t.id, t.name]));
  const scopeLabel = (r: (typeof rows)[number]) =>
    r.scopeType === "COURT" ? (courts.find((c) => c.id === r.scopeId) ? `${courts.find((c) => c.id === r.scopeId)!.venue.name} · ${courts.find((c) => c.id === r.scopeId)!.name}` : "One court")
      : r.scopeType === "TEAM" ? teams.find((x) => x.id === r.scopeId)?.name ?? "Team" : "Whole tournament";
  return rows.map((r) => ({
    ...r,
    staffName: name.get(r.staffId)?.name ?? "Unknown", staffEmail: name.get(r.staffId)?.email ?? "",
    assignedByName: name.get(r.assignedById)?.name ?? "Unknown", revokedByName: r.revokedById ? name.get(r.revokedById)?.name ?? "Unknown" : null,
    tournamentName: r.tournamentId ? tName.get(r.tournamentId) ?? "" : "", roleLabel: TOURNAMENT_ROLE_LABEL[r.role] ?? r.role, scopeLabel: scopeLabel(r),
    expired: !!r.expiresAt && r.expiresAt <= now,
  }));
}

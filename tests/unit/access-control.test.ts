// Part 1 — accounts, roles and permissions, through the real code and database.
// Covers: the permission matrix, tournament isolation, expiry and revocation, court-limited and per-match scoring,
// assignment safeguards (self-assignment, escalation, admin-only roles, unavailable roles), account status and the
// last-super-admin guard, invitations and one-time links, session invalidation, sign-in lockout, the backfill, and
// that audit records hold no secrets.
import { test, after, before } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../../src/lib/prisma";
import { ApiError } from "../../src/lib/api";
import type { Actor } from "../../src/lib/audit";
import { can, effectivePermissions, rolesGrant, permissionsOfRole, PERMISSIONS, PERMISSION_INFO, TOURNAMENT_ROLES, type Permission } from "../../src/lib/permissions";
import { assignRole, revokeRole } from "../../src/lib/role-assignments";
import { changeBaseRole, completeToken, createResetLink, inspectToken, inviteStaff, recordFailedLogin, requestPasswordReset, revokeSessions, setParticipantStatus, setStaffStatus, LOCK_AFTER_FAILURES } from "../../src/lib/accounts";
import { upgradeAccessControl } from "../../src/lib/upgrade";

type StaffActor = Extract<Actor, { type: "STAFF" }>;
const tag = `ac${Date.now()}`;
const ids = { staff: [] as string[], tournaments: [] as string[], sport: "", events: [] as string[], venue: "", courts: [] as string[], students: [] as string[] };
const status = (p: Promise<unknown>, code: number) => assert.rejects(p, (e: unknown) => e instanceof ApiError && e.status === code);
const actorOf = (u: { id: string; name: string; role: string }): StaffActor => ({ type: "STAFF", id: u.id, name: u.name, role: u.role as StaffActor["role"] });
async function mk(name: string, role: string, extra: Record<string, unknown> = {}) {
  const u = await prisma.staffUser.create({ data: { email: `${name.toLowerCase().replace(/\s/g, "")}-${tag}@t.example`, name, role, passwordHash: "x", ...extra } });
  ids.staff.push(u.id);
  return u;
}

let superA: Awaited<ReturnType<typeof mk>>, superB: Awaited<ReturnType<typeof mk>>, admin: Awaited<ReturnType<typeof mk>>;
let T1 = "", T2 = "", match1 = "", match2 = "", court1 = "", court2 = "";

before(async () => {
  superA = await mk("Super A", "SUPER_ADMIN");
  superB = await mk("Super B", "SUPER_ADMIN");
  admin = await mk("Plain Admin", "ADMIN");
  for (const n of ["One", "Two"]) {
    const t = await prisma.tournament.create({ data: { name: `Cup ${n} ${tag}`, slug: `cup-${n}-${tag}`.toLowerCase(), season: "2026-27", status: "DRAFT" } });
    ids.tournaments.push(t.id);
  }
  [T1, T2] = ids.tournaments;
  const sport = await prisma.sport.create({ data: { name: `Sport ${tag}`, slug: `sport-${tag}` } });
  ids.sport = sport.id;
  const venue = await prisma.venue.create({ data: { name: `Venue ${tag}` } });
  ids.venue = venue.id;
  court1 = (await prisma.court.create({ data: { venueId: venue.id, name: "Court 1" } })).id;
  court2 = (await prisma.court.create({ data: { venueId: venue.id, name: "Court 2" } })).id;
  ids.courts.push(court1, court2);
  for (const t of [T1, T2]) {
    const e = await prisma.event.create({ data: { sportId: sport.id, tournamentId: t, name: "Open", gender: "MIXED" } });
    ids.events.push(e.id);
  }
  match1 = (await prisma.match.create({ data: { eventId: ids.events[0], round: 1, roundLabel: "R1", slot: 1, courtId: court1 } })).id;
  match2 = (await prisma.match.create({ data: { eventId: ids.events[0], round: 1, roundLabel: "R1", slot: 2, courtId: court2 } })).id;
});

after(async () => {
  await prisma.matchOfficial.deleteMany({ where: { matchId: { in: [match1, match2] } } });
  await prisma.match.deleteMany({ where: { eventId: { in: ids.events } } });
  await prisma.event.deleteMany({ where: { id: { in: ids.events } } });
  await prisma.sport.deleteMany({ where: { id: ids.sport } });
  await prisma.court.deleteMany({ where: { id: { in: ids.courts } } });
  await prisma.venue.deleteMany({ where: { id: ids.venue } });
  await prisma.roleAssignment.deleteMany({ where: { OR: [{ staffId: { in: ids.staff } }, { tournamentId: { in: ids.tournaments } }] } });
  await prisma.tournamentStaff.deleteMany({ where: { tournamentId: { in: ids.tournaments } } });
  await prisma.tournament.deleteMany({ where: { id: { in: ids.tournaments } } });
  await prisma.authToken.deleteMany({ where: { staffId: { in: ids.staff } } });
  await prisma.accountStatusChange.deleteMany({ where: { accountId: { in: [...ids.staff, ...ids.students] } } });
  await prisma.auditLog.deleteMany({ where: { OR: [{ actorId: { in: ids.staff } }, { entityId: { in: [...ids.staff, ...ids.students] } }] } });
  await prisma.student.deleteMany({ where: { id: { in: ids.students } } });
  await prisma.staffUser.deleteMany({ where: { id: { in: ids.staff } } });
  await prisma.$disconnect();
});

test("permission matrix: each tournament role gets exactly its permissions", () => {
  const has = (role: string, p: Permission) => rolesGrant("MEDICAL", [role], p); // MEDICAL base grants nothing
  // Referee: score and confirm, check in. Not settings, registrations, documents, staff.
  for (const p of ["matches.score", "results.approve", "checkin.record", "matches.view"] as Permission[]) assert.ok(has("REFEREE", p), `referee ${p}`);
  for (const p of ["tournaments.update", "registrations.review", "participants.documents.view", "tournament_staff.assign", "fixtures.manage", "certificates.issue"] as Permission[]) assert.ok(!has("REFEREE", p), `referee must not ${p}`);
  assert.ok(has("SCORER", "matches.score") && !has("SCORER", "results.approve"), "scorer scores but does not confirm");
  assert.deepEqual(permissionsOfRole("VOLUNTEER").sort(), ["checkin.record", "matches.view", "tournaments.view"]);
  assert.ok(has("REGISTRATION_OFFICER", "registrations.review") && !has("REGISTRATION_OFFICER", "fixtures.manage") && !has("REGISTRATION_OFFICER", "matches.score"));
  assert.ok(has("VERIFICATION_OFFICER", "participants.verify") && !has("VERIFICATION_OFFICER", "participants.verify_override") && !has("VERIFICATION_OFFICER", "registrations.review"));
  assert.ok(has("VENUE_COORDINATOR", "schedule.manage") && !has("VENUE_COORDINATOR", "fixtures.manage"));
  assert.ok(!has("ORGANIZER", "participants.documents.view"), "organisers don't open identity documents by default");
  assert.ok(has("REGISTRATION_MANAGER", "registrations.review"), "legacy role name still maps");
  // No tournament role grants anything platform- or institution-level.
  for (const r of TOURNAMENT_ROLES) for (const p of PERMISSIONS) if (PERMISSION_INFO[p].level === "PLATFORM" || PERMISSION_INFO[p].level === "INSTITUTION") assert.ok(!has(r, p), `${r} must not ${p}`);
  // Base roles: medical, coach, team manager hold no tournament permissions.
  for (const base of ["MEDICAL", "COACH", "TEAM_MANAGER"]) for (const p of PERMISSIONS) if (PERMISSION_INFO[p].level === "TOURNAMENT") assert.ok(!rolesGrant(base, [], p), `${base} must not ${p}`);
});

test("platform administrators: everything; only super administrators manage admin accounts", async () => {
  assert.ok(await can(admin, "tournaments.update", { tournamentId: T1 }));
  assert.ok(await can(admin, "users.suspend"));
  assert.ok(!(await can(admin, "users.manage_admins")));
  assert.ok(await can(superA, "users.manage_admins"));
});

test("assignments are scoped: a role in one tournament gives nothing in another; expiry and revocation remove it", async () => {
  const off = await mk("Official Isolation", "OFFICIAL");
  const a = await assignRole({ staffId: off.id, role: "ORGANIZER", tournamentId: T1 }, actorOf(superA), null);
  assert.ok(await can(off, "tournaments.update", { tournamentId: T1 }));
  assert.ok(!(await can(off, "tournaments.update", { tournamentId: T2 })), "no carry-over to another tournament");
  assert.ok(!(await can(off, "users.view")), "tournament roles never give platform access");
  assert.ok(!(await can(off, "delegations.create", { institutionId: "none" })), "tournament roles give no institution permissions");
  // Revocation keeps the row and needs a reason.
  await status(revokeRole(a.id, "", actorOf(superA), null), 400);
  await revokeRole(a.id, "Event finished", actorOf(superA), null);
  const row = await prisma.roleAssignment.findUniqueOrThrow({ where: { id: a.id } });
  assert.equal(row.status, "REVOKED");
  assert.equal(row.revokeReason, "Event finished");
  assert.ok(!(await can(off, "tournaments.update", { tournamentId: T1 })));
  // Expiry: an assignment past its end date grants nothing (set directly: the service refuses past dates).
  await status(assignRole({ staffId: off.id, role: "VOLUNTEER", tournamentId: T1, expiresAt: new Date(Date.now() - 1000) }, actorOf(superA), null), 400);
  const v = await assignRole({ staffId: off.id, role: "VOLUNTEER", tournamentId: T1, expiresAt: new Date(Date.now() + 3_600_000) }, actorOf(superA), null);
  assert.ok(await can(off, "checkin.record", { tournamentId: T1 }));
  await prisma.roleAssignment.update({ where: { id: v.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
  assert.ok(!(await can({ id: off.id, role: "MEDICAL" }, "checkin.record", { tournamentId: T1 })), "expired assignment gives nothing");
});

test("match-level scoring: court-limited referees score only their court; per-match duties; scorers can't confirm", async () => {
  const ref = await mk("Court Referee", "MEDICAL");
  await assignRole({ staffId: ref.id, role: "REFEREE", tournamentId: T1, courtId: court1 }, actorOf(superA), null);
  assert.ok(await can(ref, "matches.score", { matchId: match1 }));
  assert.ok(await can(ref, "results.approve", { matchId: match1 }));
  assert.ok(!(await can(ref, "matches.score", { matchId: match2 })), "other court");
  assert.ok(!(await can(ref, "matches.score", { tournamentId: T1 })), "match permission needs the match");
  const off = await mk("Duty Official", "OFFICIAL");
  assert.ok(!(await can(off, "matches.score", { matchId: match2 })), "official without a duty");
  await prisma.matchOfficial.create({ data: { matchId: match2, staffId: off.id, duty: "SCOREKEEPER", assignedById: admin.id } });
  assert.ok(await can(off, "matches.score", { matchId: match2 }));
  assert.ok(!(await can(off, "results.approve", { matchId: match2 })), "scorekeeper duty doesn't confirm");
});

test("assignment safeguards: no self-assignment, no escalation, admin-only roles, unavailable roles", async () => {
  const org = await mk("Organiser", "OFFICIAL");
  const tadmin = await mk("Tournament Admin", "OFFICIAL");
  const target = await mk("Target", "OFFICIAL");
  await assignRole({ staffId: org.id, role: "ORGANIZER", tournamentId: T1 }, actorOf(superA), null);
  await assignRole({ staffId: tadmin.id, role: "TOURNAMENT_ADMIN", tournamentId: T1 }, actorOf(admin), null);
  // Self-assignment, even by a platform admin.
  await status(assignRole({ staffId: admin.id, role: "REFEREE", tournamentId: T1 }, actorOf(admin), null), 403);
  await status(assignRole({ staffId: org.id, role: "TOURNAMENT_ADMIN", tournamentId: T1 }, actorOf(org), null), 403);
  // Organisers can't create tournament admins or other organisers, or roles with permissions they lack.
  await status(assignRole({ staffId: target.id, role: "TOURNAMENT_ADMIN", tournamentId: T1 }, actorOf(org), null), 403);
  await status(assignRole({ staffId: target.id, role: "ORGANIZER", tournamentId: T1 }, actorOf(org), null), 403);
  await status(assignRole({ staffId: target.id, role: "REGISTRATION_OFFICER", tournamentId: T1 }, actorOf(org), null), 403);
  // …but can give roles within their own permissions, in their own tournament only.
  const ref = await assignRole({ staffId: target.id, role: "REFEREE", tournamentId: T1 }, actorOf(org), null);
  await status(assignRole({ staffId: target.id, role: "REFEREE", tournamentId: T2 }, actorOf(org), null), 403);
  // A tournament admin may appoint organisers in that tournament.
  await assignRole({ staffId: target.id, role: "ORGANIZER", tournamentId: T1 }, actorOf(tadmin), null);
  // Duplicates aren't created.
  const again = await assignRole({ staffId: target.id, role: "REFEREE", tournamentId: T1 }, actorOf(org), null);
  assert.equal(again.id, ref.id);
  assert.equal(await prisma.roleAssignment.count({ where: { staffId: target.id, role: "REFEREE", status: "ACTIVE" } }), 1);
  // Organisers can't revoke a tournament admin.
  const ta = await prisma.roleAssignment.findFirstOrThrow({ where: { staffId: tadmin.id, role: "TOURNAMENT_ADMIN" } });
  await status(revokeRole(ta.id, "trying", actorOf(org), null), 403);
  // Roles of modules that don't exist yet, and team managers in tournament roles.
  await status(assignRole({ staffId: target.id, role: "UNIVERSITY_REPRESENTATIVE", tournamentId: T1 }, actorOf(superA), null), 409);
  const tm = await mk("Team Manager", "TEAM_MANAGER", { institution: "Some College" });
  await status(assignRole({ staffId: tm.id, role: "REFEREE", tournamentId: T1 }, actorOf(superA), null), 409);
  // Refusals are recorded.
  assert.ok((await prisma.auditLog.count({ where: { actorId: org.id, action: "ACCESS_DENIED", outcome: "DENIED" } })) >= 4);
});

test("account status: reasons, history, no self-change, admins only by super admins, last super admin protected", async () => {
  const off = await mk("Status Official", "OFFICIAL");
  await assignRole({ staffId: off.id, role: "SCORER", tournamentId: T1 }, actorOf(superA), null);
  await status(setStaffStatus(off.id, "SUSPENDED", "", actorOf(admin), null), 400);
  const before = (await prisma.staffUser.findUniqueOrThrow({ where: { id: off.id } })).sessionVersion;
  await setStaffStatus(off.id, "SUSPENDED", "Under review", actorOf(admin), null);
  const u = await prisma.staffUser.findUniqueOrThrow({ where: { id: off.id } });
  assert.equal(u.status, "SUSPENDED");
  assert.equal(u.active, false);
  assert.equal(u.sessionVersion, before + 1, "existing sessions end");
  assert.ok(await prisma.accountStatusChange.findFirst({ where: { accountId: off.id, toStatus: "SUSPENDED", reason: "Under review" } }));
  // Role assignments are kept (not deleted) while suspended, and a suspended account can't be given new roles.
  assert.equal(await prisma.roleAssignment.count({ where: { staffId: off.id, status: "ACTIVE" } }), 1);
  await status(assignRole({ staffId: off.id, role: "VOLUNTEER", tournamentId: T1 }, actorOf(superA), null), 409);
  await setStaffStatus(off.id, "ACTIVE", "Cleared", actorOf(admin), null);

  await status(setStaffStatus(admin.id, "SUSPENDED", "self", actorOf(admin), null), 403);
  await status(setStaffStatus(superB.id, "SUSPENDED", "admin cannot", actorOf(admin), null), 403);
  await status(changeBaseRole(off.id, "ADMIN", "promote", {}, actorOf(admin), null), 403);
  await status(inviteStaff({ name: "New Admin", email: `newadmin-${tag}@t.example`, role: "ADMIN" }, actorOf(admin), null), 403);

  // Last active super administrator: make the other super admins inactive, then try.
  const others = await prisma.staffUser.findMany({ where: { role: "SUPER_ADMIN", status: "ACTIVE", id: { notIn: [superA.id, superB.id] } } });
  await prisma.staffUser.updateMany({ where: { id: { in: others.map((o) => o.id) } }, data: { status: "SUSPENDED" } });
  try {
    await setStaffStatus(superB.id, "SUSPENDED", "rotation", actorOf(superA), null); // superA still active: allowed
    await status(changeBaseRole(superA.id, "ADMIN", "demote", {}, actorOf(superA), null), 403); // self
    await setStaffStatus(superB.id, "ACTIVE", "back", actorOf(superA), null);
    await setStaffStatus(superA.id, "DEACTIVATED", "leaving", actorOf(superB), null);
    await status(setStaffStatus(superB.id, "SUSPENDED", "last one", actorOf(superA), null), 409); // superB is the last one
    await status(changeBaseRole(superB.id, "ADMIN", "last one", {}, actorOf(superA), null), 409);
  } finally {
    await prisma.staffUser.updateMany({ where: { id: { in: [...others.map((o) => o.id), superA.id] } }, data: { status: "ACTIVE", active: true } });
  }
});

test("base role change: to team manager only after tournament roles are removed", async () => {
  const off = await mk("Role Change", "OFFICIAL");
  const a = await assignRole({ staffId: off.id, role: "VOLUNTEER", tournamentId: T1 }, actorOf(superA), null);
  await status(changeBaseRole(off.id, "TEAM_MANAGER", "moving", { institution: "X College" }, actorOf(admin), null), 409);
  await revokeRole(a.id, "moving to team manager", actorOf(admin), null);
  await changeBaseRole(off.id, "TEAM_MANAGER", "moving", { institution: "X College" }, actorOf(admin), null);
  assert.equal((await prisma.staffUser.findUniqueOrThrow({ where: { id: off.id } })).role, "TEAM_MANAGER");
});

test("invitations and one-time links: no usable password until set, single use, hashed, expiring", async () => {
  const { user, link } = await inviteStaff({ name: "Invited Person", email: `Invited-${tag}@T.example`, role: "OFFICIAL" }, actorOf(admin), null);
  ids.staff.push(user.id);
  assert.equal(user.email, `invited-${tag}@t.example`, "email normalised");
  assert.equal(user.status, "PENDING_VERIFICATION");
  assert.equal(user.active, false);
  const token = new URL(link).searchParams.get("token")!;
  // Only a hash is stored; the raw token appears in no table we write.
  assert.equal(await prisma.authToken.count({ where: { tokenHash: token } }), 0);
  assert.equal(await prisma.auditLog.count({ where: { OR: [{ summary: { contains: token } }, { details: { contains: token } }, { after: { contains: token } }] } }), 0);
  assert.equal((await inspectToken(token))?.purpose, "INVITE");
  await status(completeToken(token, "short", null), 400);
  const r = await completeToken(token, "Str0ngPassword", null);
  assert.ok(r.activated);
  const u = await prisma.staffUser.findUniqueOrThrow({ where: { id: user.id } });
  assert.equal(u.status, "ACTIVE");
  assert.ok(u.emailVerifiedAt);
  assert.ok(!u.passwordHash.includes("Str0ngPassword") && u.passwordHash.startsWith("$2"), "bcrypt hash, never the password");
  await status(completeToken(token, "An0therPassword", null), 410); // single use
  assert.equal(await prisma.auditLog.count({ where: { OR: [{ summary: { contains: "Str0ngPassword" } }, { details: { contains: "Str0ngPassword" } }] } }), 0);
  // Reset link: newest link only; expired links fail.
  const one = new URL((await createResetLink(user.id, actorOf(admin), null)).link).searchParams.get("token")!;
  const two = new URL((await createResetLink(user.id, actorOf(admin), null)).link).searchParams.get("token")!;
  await status(completeToken(one, "Newer1Password", null), 410);
  await prisma.authToken.updateMany({ where: { staffId: user.id, usedAt: null }, data: { expiresAt: new Date(Date.now() - 1000) } });
  await status(completeToken(two, "Newer1Password", null), 410);
});

test("forgot password never reveals whether an account exists", async () => {
  const known = await requestPasswordReset(`invited-${tag}@t.example`, null);
  const unknown = await requestPasswordReset(`nobody-${tag}@t.example`, null);
  assert.deepEqual(known, unknown);
});

test("sessions: sign-out-everywhere and password changes move the session version on", async () => {
  const off = await mk("Session Person", "OFFICIAL");
  await revokeSessions(off.id, actorOf(off), null);
  assert.equal((await prisma.staffUser.findUniqueOrThrow({ where: { id: off.id } })).sessionVersion, 1);
});

test("sign-in lockout after repeated wrong passwords (stored in the database)", async () => {
  const off = await mk("Lockout Person", "OFFICIAL");
  for (let i = 0; i < LOCK_AFTER_FAILURES; i++) await recordFailedLogin(off.id, null);
  const u = await prisma.staffUser.findUniqueOrThrow({ where: { id: off.id } });
  assert.ok(u.lockedUntil && u.lockedUntil > new Date());
  assert.ok(await prisma.auditLog.findFirst({ where: { entityId: off.id, action: "LOGIN_LOCKED" } }));
});

test("participant accounts can be suspended with a reason; only platform administrators may", async () => {
  const s = await prisma.student.create({ data: { studentType: "OUTSIDE_INDIAN", email: `p-${tag}@t.example` } });
  ids.students.push(s.id);
  const off = await mk("Not Admin", "OFFICIAL");
  await status(setParticipantStatus(s.id, "SUSPENDED", "spam", actorOf(off), null), 403);
  await setParticipantStatus(s.id, "SUSPENDED", "Duplicate account", actorOf(admin), null);
  const after1 = await prisma.student.findUniqueOrThrow({ where: { id: s.id } });
  assert.equal(after1.accountStatus, "SUSPENDED");
  assert.equal(after1.sessionVersion, 1);
});

test("effective permissions match what can() enforces", async () => {
  const off = await mk("Effective", "OFFICIAL");
  await assignRole({ staffId: off.id, role: "VENUE_COORDINATOR", tournamentId: T1 }, actorOf(superA), null);
  const perms = await effectivePermissions(off, T1);
  for (const p of PERMISSIONS) {
    if (PERMISSION_INFO[p].level === "MATCH") continue; // need a match
    assert.equal(perms.includes(p), await can(off, p, { tournamentId: T1 }), p);
  }
});

test("backfill copies old tournament staff once, maps old names, keeps the old rows", async () => {
  const off = await mk("Legacy Staff", "OFFICIAL");
  const off2 = await mk("Switched Off", "OFFICIAL", { active: false });
  const old = await prisma.tournamentStaff.create({ data: { tournamentId: T2, staffId: off.id, role: "REGISTRATION_MANAGER", courtId: court2, assignedById: admin.id } });
  await upgradeAccessControl();
  await upgradeAccessControl(); // re-run is a no-op
  const copies = await prisma.roleAssignment.findMany({ where: { legacyId: old.id } });
  assert.equal(copies.length, 1);
  assert.equal(copies[0].role, "REGISTRATION_OFFICER");
  assert.equal(copies[0].scopeType, "COURT");
  assert.ok(await prisma.tournamentStaff.findUnique({ where: { id: old.id } }), "old row kept");
  assert.equal((await prisma.staffUser.findUniqueOrThrow({ where: { id: off2.id } })).status, "DEACTIVATED");
});

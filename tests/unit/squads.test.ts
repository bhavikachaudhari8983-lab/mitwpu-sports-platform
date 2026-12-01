// Part 7 — team & squad management against a real database: rules from settings (or "not configured"), player
// selection with reasons, access, validation summary, submission, review, override, correction, lock / unlock,
// leadership, replacements with history and limits, withdrawal, export and the upgrade.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../../src/lib/prisma";
import { ApiError } from "../../src/lib/api";
import type { Viewer } from "../../src/lib/registration-workflow";
import { registerTeam, submitRegistration, withdrawRegistration } from "../../src/lib/registration-service";
import {
  addPlayer, approveSquad, candidates, decideReplacement, exportRosters, listTeams, lockSquad, removePlayer, requestReplacement, requestSquadCorrection, resubmitSquad, setLeader, squadDetail, unlockSquad, updatePlayer, validateSquad,
} from "../../src/lib/squad-management";
import { upgradeSquads } from "../../src/lib/upgrade";

const tag = `p7${Date.now().toString(36)}`;
const day = 86_400_000;
const rejects = (p: Promise<unknown>, status: number, msg?: RegExp) => assert.rejects(p, (e: unknown) => e instanceof ApiError && e.status === status && (!msg || msg.test(e.message)));
const ids = { tournaments: [] as string[], students: [] as string[], staff: [] as string[], institutions: [] as string[], sports: [] as string[] };
const S: Record<string, string> = {};
type SV = Viewer & { type: "STAFF" };
let admin: SV, org: SV, org2: SV, outsider: SV, mgrA: SV, mgrB: SV, repA: SV;

async function mkStaff(role: string, name: string, institutionId?: string) {
  const u = await prisma.staffUser.create({ data: { email: `${name.toLowerCase().replace(/\W/g, "")}-${tag}@t.example`, name: `${name} ${tag}`, passwordHash: "x", role, institutionId: institutionId ?? null } });
  ids.staff.push(u.id);
  return { type: "STAFF" as const, id: u.id, name: u.name, role };
}
async function mkStudent(name: string, institutionId: string, extra: Record<string, unknown> = {}) {
  const s = await prisma.student.create({ data: { studentType: "OUTSIDE_INDIAN", status: "APPROVED", fullName: `${name} ${tag}`, gender: "MALE", dob: "2003-01-01", dobLocked: true, institutionId, sportsId: `P7-${tag.slice(-5)}-${ids.students.length}`.toUpperCase(), ...extra } });
  ids.students.push(s.id);
  return s.id;
}
const team = (id: string) => prisma.team.findUniqueOrThrow({ where: { id }, include: { members: true } });

before(async () => {
  admin = await mkStaff("ADMIN", "Admin");
  const A = await prisma.institution.create({ data: { officialName: `Epsilon University ${tag}`, normalizedName: `epsilon university ${tag}`, type: "UNIVERSITY", status: "VERIFIED" } });
  const B = await prisma.institution.create({ data: { officialName: `Zeta College ${tag}`, normalizedName: `zeta college ${tag}`, type: "COLLEGE", status: "VERIFIED" } });
  ids.institutions.push(A.id, B.id); S.A = A.id; S.B = B.id;
  org = await mkStaff("MEDICAL", "Organiser"); org2 = await mkStaff("MEDICAL", "Second organiser"); outsider = await mkStaff("MEDICAL", "Outsider");
  mgrA = await mkStaff("TEAM_MANAGER", "Manager A", A.id); mgrB = await mkStaff("TEAM_MANAGER", "Manager B", B.id);
  repA = await mkStaff("REPRESENTATIVE", "Rep A");
  const ra = await prisma.roleAssignment.create({ data: { staffId: repA.id, role: "UNIVERSITY_REPRESENTATIVE", scopeType: "INSTITUTION", scopeId: A.id, assignedById: admin.id } });
  await prisma.institutionRepresentative.create({ data: { staffId: repA.id, institutionId: A.id, repType: "SPORTS_OFFICER", fullName: repA.name, designation: "Officer", officialEmail: `${repA.id}@i.example`, status: "APPROVED", roleAssignmentId: ra.id } });
  const sp = await prisma.sport.create({ data: { name: `Hockey ${tag}`, slug: `hockey-${tag}`, isTeam: true } });
  ids.sports.push(sp.id);
  const mkT = async (name: string) => { const t = await prisma.tournament.create({ data: { name: `${name} ${tag}`, slug: `${name.toLowerCase().replace(/\W+/g, "-")}-${tag}`, season: "2026-27", status: "REGISTRATION_OPEN", scope: "INTER_UNIVERSITY", registrationOpensAt: new Date(Date.now() - day), registrationClosesAt: new Date(Date.now() + 20 * day), startDate: new Date(Date.now() + 30 * day).toISOString().slice(0, 10) } }); ids.tournaments.push(t.id); return t.id; };
  S.T = await mkT("P7 Cup"); S.T2 = await mkT("P7 Unconfigured");
  S.ev = (await prisma.event.create({ data: { sportId: sp.id, tournamentId: S.T, name: "Men", gender: "MALE" } })).id;
  S.ev2 = (await prisma.event.create({ data: { sportId: sp.id, tournamentId: S.T2, name: "Men", gender: "MALE" } })).id;
  for (const [s, t] of [[org, S.T], [org2, S.T], [outsider, S.T2]] as const) await prisma.roleAssignment.create({ data: { staffId: s.id, role: "ORGANIZER", scopeType: "TOURNAMENT", scopeId: t, tournamentId: t, assignedById: admin.id } });
  // Squad rules as the (fictional) competition rules state them.
  await prisma.tournamentSettings.create({ data: { tournamentId: S.T, teams: JSON.stringify({ minTeamSize: 3, maxTeamSize: 5, starters: 2, substitutes: 2, maxReserves: 1, captainRequired: true, positions: "GK, Outfield", mandatoryPositions: "GK", replacementLimit: 1, overridesAllowed: true }) } });
  for (let i = 0; i < 8; i++) S[`a${i}`] = await mkStudent(`Alpha${i}`, A.id);
  S.pending = await mkStudent("PendingProfile", A.id, { status: "PENDING" });
  S.woman = await mkStudent("Woman", A.id, { gender: "FEMALE" });
  S.draft = await mkStudent("DraftProfile", A.id, { status: "DRAFT" });
  S.bee = await mkStudent("Beta", B.id);
  S.inel = await mkStudent("Ineligible", A.id);
  await prisma.verificationCase.create({ data: { tournamentId: S.T, studentId: S.inel, institutionId: A.id, eligibility: "INELIGIBLE", status: "VERIFIED", reasons: JSON.stringify(["Age: does not meet the configured age requirement"]) } });
});

after(async () => {
  const t = ids.tournaments;
  const teamIds = (await prisma.team.findMany({ where: { tournamentId: { in: t } }, select: { id: true } })).map((x) => x.id);
  const caseIds = (await prisma.verificationCase.findMany({ where: { tournamentId: { in: t } }, select: { id: true } })).map((c) => c.id);
  await prisma.verificationReview.deleteMany({ where: { caseId: { in: caseIds } } });
  await prisma.verificationRequirement.deleteMany({ where: { caseId: { in: caseIds } } });
  await prisma.verificationCase.deleteMany({ where: { id: { in: caseIds } } });
  for (const m of [prisma.registrationHistory, prisma.registrationReview, prisma.registrationSubmission, prisma.registrationDocument] as unknown as Array<{ deleteMany: (a: unknown) => Promise<unknown> }>) await m.deleteMany({ where: { teamId: { in: teamIds } } });
  await prisma.replacementRequest.deleteMany({ where: { teamId: { in: teamIds } } });
  await prisma.team.deleteMany({ where: { id: { in: teamIds } } });
  for (const m of [prisma.tournamentSettings, prisma.tournamentActivity, prisma.event] as unknown as Array<{ deleteMany: (a: unknown) => Promise<unknown> }>) await m.deleteMany({ where: { tournamentId: { in: t } } });
  await prisma.sport.deleteMany({ where: { id: { in: ids.sports } } });
  await prisma.notification.deleteMany({ where: { studentId: { in: ids.students } } });
  await prisma.student.deleteMany({ where: { id: { in: ids.students } } });
  await prisma.staffNotification.deleteMany({ where: { staffId: { in: ids.staff } } });
  await prisma.institutionRepresentative.deleteMany({ where: { staffId: { in: ids.staff } } });
  await prisma.roleAssignment.deleteMany({ where: { staffId: { in: ids.staff } } });
  await prisma.auditLog.deleteMany({ where: { actorId: { in: ids.staff } } });
  await prisma.tournament.deleteMany({ where: { id: { in: t } } });
  await prisma.staffUser.deleteMany({ where: { id: { in: ids.staff } } });
  await prisma.institution.deleteMany({ where: { id: { in: ids.institutions } } });
  await prisma.$disconnect();
});

test("rules come from the tournament; an unconfigured tournament says so instead of inventing limits", async () => {
  const u = await registerTeam({ eventId: S.ev2, name: `Free ${tag}`, shortName: "FRE" }, mgrA, null);
  const v = await validateSquad(u.id);
  assert.equal(v.rules.configured, false);
  assert.equal(v.checks.find((c) => c.key === "rules")?.state, "WARN");
  assert.ok(!v.checks.some((c) => c.key === "min" || c.key === "max" || c.key === "starters"), "no size check is invented");
  S.t = (await registerTeam({ eventId: S.ev, name: `Epsilon A ${tag}`, shortName: "EPA" }, mgrA, null)).id;
  S.t2 = (await registerTeam({ eventId: S.ev, name: `Epsilon B ${tag}`, shortName: "EPB" }, repA, null).catch(async () => registerTeam({ eventId: S.ev, name: `Epsilon B ${tag}`, shortName: "EPB" }, mgrA, null))).id;
  const r = (await validateSquad(S.t)).rules;
  assert.deepEqual([r.min, r.max, r.startersExact, r.maxSubstitutes, r.maxReserves, r.captainRequired], [3, 5, 2, 2, 1, true]);
  assert.equal((await team(S.t)).institutionId, S.A, "an institution may register more than one team (no rule limits it here)");
});

test("player selection explains every refusal; nobody is just disabled", async () => {
  await addPlayer(S.t2, { studentId: S.a7 }, {}, mgrA, null);
  const list = await candidates(S.t, mgrA);
  const why = (id: string) => list.find((c) => c.id === id)?.blocking.join(" ") ?? "(not listed)";
  assert.match(why(S.draft), /not submitted/);
  assert.match(why(S.woman), /category/);
  assert.match(why(S.inel), /Ineligible/);
  assert.match(why(S.a7), /Already in/);
  assert.ok(!list.some((c) => c.id === S.bee), "another institution's athletes aren't listed");
  assert.match(list.find((c) => c.id === S.pending)!.warnings.join(" "), /Verification pending/);
  assert.equal(list.find((c) => c.id === S.a0)!.blocking.length, 0);
});

test("access: only this team's manager or institution builds it; restrictions enforced on the server", async () => {
  await rejects(addPlayer(S.t, { studentId: S.a0 }, {}, mgrB, null), 404);
  await rejects(addPlayer(S.t, { studentId: S.a0 }, {}, outsider, null), 404);
  await rejects(addPlayer(S.t, { studentId: S.a0 }, {}, org, null), 403); // organisers review, they don't build
  await rejects(addPlayer(S.t, { studentId: S.bee }, {}, mgrA, null), 409, /another institution/);
  await rejects(addPlayer(S.t, { studentId: S.inel }, {}, mgrA, null), 409, /Ineligible/);
  await rejects(addPlayer(S.t, { sportsId: "NOPE-123" }, {}, mgrA, null), 404, /register first/);
  await rejects(addPlayer(S.t, { studentId: S.a7 }, {}, mgrA, null), 409, /Already in/);
});

test("validation summary drives the squad status; submission is refused until every rule is met", async () => {
  await addPlayer(S.t, { studentId: S.a0 }, { squadRole: "STARTER", position: "GK", shirt: 1 }, mgrA, null);
  await rejects(addPlayer(S.t, { studentId: S.a1 }, { squadRole: "STARTER", shirt: 1 }, mgrA, null), 409, /Shirt 1/);
  await rejects(addPlayer(S.t, { studentId: S.a1 }, { position: "Striker" }, mgrA, null), 400, /Position/);
  await addPlayer(S.t, { studentId: S.a1 }, { squadRole: "STARTER", position: "Outfield" }, mgrA, null);
  assert.equal((await team(S.t)).squadStatus, "INCOMPLETE");
  await rejects(submitRegistration("team", S.t, mgrA, null), 400); // below 3 players, no captain
  await addPlayer(S.t, { studentId: S.pending }, { squadRole: "SUBSTITUTE" }, mgrA, null);
  await rejects(setLeader(S.t, "CAPTAIN", S.a5, mgrA, null), 400); // not in the squad
  await setLeader(S.t, "CAPTAIN", S.a0, mgrA, null);
  await rejects(setLeader(S.t, "VICE", S.a0, mgrA, null), 400);
  await setLeader(S.t, "VICE", S.a1, mgrA, null);
  const v = await validateSquad(S.t);
  assert.ok(v.ready, v.blocking.map((b) => b.detail).join("; "));
  assert.equal((await team(S.t)).squadStatus, "READY");
  assert.match(v.checks.find((c) => c.key === "verified")!.detail, /2\/3 verified; 1 awaiting/);
  assert.equal(v.checks.find((c) => c.key === "subs")!.detail, "1/2 selected");
  await addPlayer(S.t, { studentId: S.a2 }, { squadRole: "STARTER", position: "Outfield" }, mgrA, null);
  assert.equal((await validateSquad(S.t)).checks.find((c) => c.key === "starters")!.state, "BLOCK", "3 starters where the rules say 2");
  await updatePlayer(S.t, S.a2, { squadRole: "RESERVE" }, mgrA, null);
  assert.ok((await validateSquad(S.t)).ready);
});

test("submission, review with override, correction, resubmission and versions", async () => {
  await submitRegistration("team", S.t, mgrA, null);
  let t = await team(S.t);
  assert.equal(t.squadStatus, "PENDING_REVIEW");
  assert.equal(t.squadVersion, 1);
  await rejects(addPlayer(S.t, { studentId: S.a3 }, {}, mgrA, null), 409); // submitted: no direct edits
  await rejects(approveSquad(S.t, null, mgrA, null), 403); // a manager can see the team but can't approve
  await rejects(approveSquad(S.t, null, org, null), 409, /not yet verified/); // a player awaits verification
  await rejects(approveSquad(S.t, null, org, null, { reason: "short" }), 400);
  await requestSquadCorrection(S.t, "Replace the substitute who isn't verified yet", null, org, null);
  t = await team(S.t);
  assert.equal(t.squadStatus, "CORRECTION_REQUESTED");
  await removePlayer(S.t, S.pending, "Not verified in time", mgrA, null);
  await addPlayer(S.t, { studentId: S.a3 }, { squadRole: "SUBSTITUTE", position: "Outfield" }, mgrA, null);
  await resubmitSquad(S.t, "Swapped the substitute for a verified player", mgrA, null);
  t = await team(S.t);
  assert.equal(t.squadStatus, "PENDING_REVIEW");
  const versions = await prisma.squadVersion.findMany({ where: { teamId: S.t }, orderBy: { version: "asc" } });
  assert.deepEqual(versions.map((x) => x.kind), ["SUBMITTED", "RESUBMITTED"]);
  assert.ok(JSON.parse(versions[0].snapshot).players.some((p: { studentId: string }) => p.studentId === S.pending), "the original squad is kept");
  await approveSquad(S.t, "Valid squad", org, null);
  t = await team(S.t);
  assert.equal(t.squadStatus, "APPROVED");
  assert.equal(t.squadApprovedById, org.id);
});

test("lock and unlock: locked squads change only by replacement or an authorised, reasoned exception", async () => {
  await lockSquad(S.t, org, null);
  assert.equal((await team(S.t)).squadStatus, "LOCKED");
  await rejects(addPlayer(S.t, { studentId: S.a4 }, {}, mgrA, null), 409, /locked/);
  await rejects(setLeader(S.t, "CAPTAIN", S.a1, mgrA, null), 409);
  await rejects(unlockSquad(S.t, "x", org, null), 400);
  await unlockSquad(S.t, "Committee allowed a correction of shirt numbers", org, null);
  assert.equal((await team(S.t)).squadStatus, "APPROVED");
  await lockSquad(S.t, org, null);
});

test("replacements: validated, decided by an organiser, roster updated, history kept, limit enforced", async () => {
  await rejects(requestReplacement(S.t, { outStudentId: S.a3, inStudentId: S.inel, reasonCategory: "INJURY", reason: "Knee injury in training" }, mgrA, null), 409, /Ineligible/);
  await rejects(requestReplacement(S.t, { outStudentId: S.a3, inStudentId: S.bee, reasonCategory: "INJURY", reason: "Knee injury in training" }, mgrA, null), 409, /another institution/);
  const r = await requestReplacement(S.t, { outStudentId: S.a3, inStudentId: S.a4, reasonCategory: "INJURY", reason: "Knee injury in training" }, mgrA, null);
  await rejects(decideReplacement(r.id, "APPROVED", "ok", mgrA, null), 403); // the manager can't approve their own request
  await rejects(decideReplacement(r.id, "REJECTED", "", org, null), 400);
  await decideReplacement(r.id, "APPROVED", "Medical certificate seen", org, null);
  const t = await team(S.t);
  assert.ok(t.members.some((m) => m.studentId === S.a4) && !t.members.some((m) => m.studentId === S.a3), "the live roster changed");
  assert.equal(t.members.find((m) => m.studentId === S.a4)!.squadRole, "SUBSTITUTE", "the newcomer takes the outgoing player's place");
  const ev = await prisma.squadEvent.findFirst({ where: { teamId: S.t, action: "PLAYER_REPLACED" } });
  assert.equal(ev?.studentId, S.a3, "the replaced player's record is kept");
  assert.match(ev?.details ?? "", new RegExp(org.name));
  const last = await prisma.squadVersion.findFirst({ where: { teamId: S.t }, orderBy: { version: "desc" } });
  assert.equal(last?.kind, "REPLACEMENT");
  assert.equal(t.squadStatus, "LOCKED", "the squad stays locked");
  await rejects(requestReplacement(S.t, { outStudentId: S.a4, inStudentId: S.a5, reasonCategory: "ILLNESS", reason: "Fever on match day" }, mgrA, null), 409, /used its 1 replacement/);
});

test("override: an authorised organiser may approve a squad that breaks a rule, with a reason, where allowed", async () => {
  const t3 = (await registerTeam({ eventId: S.ev, name: `Epsilon C ${tag}`, shortName: "EPC" }, mgrA, null)).id;
  await addPlayer(t3, { studentId: S.a5 }, { squadRole: "STARTER", position: "GK" }, mgrA, null);
  await addPlayer(t3, { studentId: S.a6 }, { squadRole: "STARTER", position: "Outfield" }, mgrA, null);
  await addPlayer(t3, { studentId: S.pending }, { squadRole: "SUBSTITUTE" }, mgrA, null);
  await setLeader(t3, "CAPTAIN", S.a5, mgrA, null);
  await submitRegistration("team", t3, mgrA, null);
  await rejects(approveSquad(t3, null, org, null), 409);
  await approveSquad(t3, null, org, null, { reason: "Profile check delayed by the desk; documents seen in person by the referee" });
  assert.equal((await team(t3)).squadStatus, "APPROVED");
  const o = await prisma.squadEvent.findFirst({ where: { teamId: t3, action: "OVERRIDE" } });
  assert.ok(o && o.actorId === org.id && /verified/.test(o.details), "the override names the rule, the user and the reason");
  assert.ok(await prisma.auditLog.findFirst({ where: { actorId: org.id, entityId: t3, summary: { contains: "override" } } }));
});

test("lists, privacy and roster export", async () => {
  const d = await squadDetail(S.t, mgrA);
  assert.equal(d.role, "MANAGER");
  await rejects(squadDetail(S.t, mgrB), 404);
  const list = await listTeams(S.T, { squad: "LOCKED" }, org);
  assert.ok(list.rows.some((r) => r.id === S.t));
  await rejects(listTeams(S.T, {}, outsider), 404);
  const { csv } = await exportRosters(S.T, {}, org, null);
  assert.ok(csv.includes("Squad role") && csv.includes(`Alpha0 ${tag}`) && !csv.includes("2003-01-01"), "rosters without dates of birth");
  await rejects(exportRosters(S.T, {}, mgrA, null), 404);
});

test("team withdrawal withdraws the squad (kept); the upgrade gives older teams a squad status", async () => {
  await withdrawRegistration("team", S.t2, "We can't travel to the venue", mgrA, null);
  assert.equal((await team(S.t2)).squadStatus, "WITHDRAWN");
  assert.equal((await team(S.t2)).members.length, 1, "nothing is deleted");
  const legacy = await prisma.team.create({ data: { eventId: S.ev, tournamentId: S.T, name: `Legacy ${tag}`, shortName: "LEG", status: "APPROVED", lockedAt: new Date(), institutionId: S.A } });
  await prisma.teamMember.create({ data: { teamId: legacy.id, studentId: S.a6 } });
  await upgradeSquads();
  const up = await prisma.team.findUniqueOrThrow({ where: { id: legacy.id } });
  assert.equal(up.squadStatus, "LOCKED");
  assert.equal(await prisma.squadVersion.count({ where: { teamId: legacy.id } }), 1);
  await upgradeSquads();
  assert.equal(await prisma.squadVersion.count({ where: { teamId: legacy.id } }), 1, "safe to re-run");
});

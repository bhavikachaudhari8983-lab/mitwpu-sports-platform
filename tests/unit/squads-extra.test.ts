// Part 7 — further cases from the brief's test list: team creation edge cases and limits, mandatory positions and
// substitute counts, a concurrent-assignment race, replacement deadline / unauthorised / rejection, unauthorised
// unlock, deadline locks, scope-limited bulk lock, captain deadline, withdraw / disqualify / eliminate with impact,
// eligibility change → re-review, cancellation and postponement, and the fixture / match integration points.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../../src/lib/prisma";
import { ApiError } from "../../src/lib/api";
import type { Viewer } from "../../src/lib/registration-workflow";
import { registerTeam, submitRegistration } from "../../src/lib/registration-service";
import { closeRegistrationsForTournament } from "../../src/lib/registration-review";
import { syncCase } from "../../src/lib/verification";
import {
  addPlayer, approveSquad, decideReplacement, disqualifyTeam, fixtureReadyTeams, lockSquads, markEliminated, requestReplacement, runSquadJobs, setLeader, squadForMatch, unlockSquad, validateSquad, withdrawTeam, clearSquadReview,
} from "../../src/lib/squad-management";

const tag = `p7x${Date.now().toString(36)}`;
const day = 86_400_000;
const rejects = (p: Promise<unknown>, status: number, msg?: RegExp) => assert.rejects(p, (e: unknown) => e instanceof ApiError && e.status === status && (!msg || msg.test(e.message)));
const ids = { tournaments: [] as string[], students: [] as string[], staff: [] as string[], institutions: [] as string[], sports: [] as string[] };
const S: Record<string, string> = {};
type SV = Viewer & { type: "STAFF" };
let admin: SV, org: SV, officer: SV, mgrA: SV, mgrB: SV, noInst: SV;

async function mkStaff(role: string, name: string, institutionId?: string) {
  const u = await prisma.staffUser.create({ data: { email: `${name.toLowerCase().replace(/\W/g, "")}-${tag}@t.example`, name: `${name} ${tag}`, passwordHash: "x", role, institutionId: institutionId ?? null } });
  ids.staff.push(u.id);
  return { type: "STAFF" as const, id: u.id, name: u.name, role };
}
async function mkStudent(name: string, institutionId: string, extra: Record<string, unknown> = {}) {
  const s = await prisma.student.create({ data: { studentType: "OUTSIDE_INDIAN", status: "APPROVED", fullName: `${name} ${tag}`, gender: "MALE", dob: "2003-01-01", dobLocked: true, institutionId, sportsId: `PX-${tag.slice(-5)}-${ids.students.length}`.toUpperCase(), ...extra } });
  ids.students.push(s.id);
  return s.id;
}
async function mkTournament(name: string, teams: Record<string, unknown>, registration: Record<string, unknown> = {}) {
  const t = await prisma.tournament.create({ data: { name: `${name} ${tag}`, slug: `${name.toLowerCase().replace(/\W+/g, "-")}-${tag}`, season: "2026-27", status: "REGISTRATION_OPEN", scope: "INTER_UNIVERSITY", registrationOpensAt: new Date(Date.now() - day), registrationClosesAt: new Date(Date.now() + 20 * day), startDate: new Date(Date.now() + 30 * day).toISOString().slice(0, 10) } });
  ids.tournaments.push(t.id);
  await prisma.tournamentSettings.create({ data: { tournamentId: t.id, teams: JSON.stringify(teams), registration: JSON.stringify(registration) } });
  await prisma.roleAssignment.create({ data: { staffId: org.id, role: "ORGANIZER", scopeType: "TOURNAMENT", scopeId: t.id, tournamentId: t.id, assignedById: admin.id } });
  await prisma.roleAssignment.create({ data: { staffId: officer.id, role: "REGISTRATION_OFFICER", scopeType: "TOURNAMENT", scopeId: t.id, tournamentId: t.id, assignedById: admin.id } });
  return t.id;
}
const ev = async (tid: string, name: string, sportId = ids.sports[0]) => (await prisma.event.create({ data: { sportId, tournamentId: tid, name, gender: "MALE" } })).id;
/** A valid squad of n (first two starters, rest substitutes), captain set, submitted and approved. */
async function approvedTeam(eventId: string, name: string, players: string[], approve = true) {
  const id = (await registerTeam({ eventId, name: `${name} ${tag}`, shortName: name.slice(0, 4).toUpperCase() }, mgrA, null)).id;
  for (const [i, p] of players.entries()) await addPlayer(id, { studentId: p }, { squadRole: i < 2 ? "STARTER" : "SUBSTITUTE" }, mgrA, null);
  await setLeader(id, "CAPTAIN", players[0], mgrA, null);
  await submitRegistration("team", id, mgrA, null);
  if (approve) await approveSquad(id, null, org, null);
  return id;
}
const team = (id: string) => prisma.team.findUniqueOrThrow({ where: { id }, include: { members: true } });

before(async () => {
  admin = await mkStaff("ADMIN", "Admin");
  org = await mkStaff("MEDICAL", "Organiser"); officer = await mkStaff("MEDICAL", "Officer");
  const A = await prisma.institution.create({ data: { officialName: `Eta University ${tag}`, normalizedName: `eta university ${tag}`, type: "UNIVERSITY", status: "VERIFIED" } });
  const B = await prisma.institution.create({ data: { officialName: `Theta College ${tag}`, normalizedName: `theta college ${tag}`, type: "COLLEGE", status: "VERIFIED" } });
  ids.institutions.push(A.id, B.id); S.A = A.id; S.B = B.id;
  mgrA = await mkStaff("TEAM_MANAGER", "Manager A", A.id); mgrB = await mkStaff("TEAM_MANAGER", "Manager B", B.id); noInst = await mkStaff("TEAM_MANAGER", "Unlinked manager");
  const sp = await prisma.sport.create({ data: { name: `Netball ${tag}`, slug: `netball-${tag}`, isTeam: true } });
  const ind = await prisma.sport.create({ data: { name: `Archery ${tag}`, slug: `archery-${tag}` } });
  ids.sports.push(sp.id, ind.id);
  for (let i = 0; i < 16; i++) S[`p${i}`] = await mkStudent(`Eta${i}`, A.id);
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
  for (const m of [prisma.tournamentSettings, prisma.tournamentActivity, prisma.tournamentDeadline, prisma.tournamentStatusChange, prisma.event] as unknown as Array<{ deleteMany: (a: unknown) => Promise<unknown> }>) await m.deleteMany({ where: { tournamentId: { in: t } } });
  await prisma.sport.deleteMany({ where: { id: { in: ids.sports } } });
  await prisma.notification.deleteMany({ where: { studentId: { in: ids.students } } });
  await prisma.student.deleteMany({ where: { id: { in: ids.students } } });
  await prisma.staffNotification.deleteMany({ where: { staffId: { in: ids.staff } } });
  await prisma.roleAssignment.deleteMany({ where: { staffId: { in: ids.staff } } });
  await prisma.auditLog.deleteMany({ where: { actorId: { in: ids.staff } } });
  await prisma.tournament.deleteMany({ where: { id: { in: t } } });
  await prisma.staffUser.deleteMany({ where: { id: { in: ids.staff } } });
  await prisma.institution.deleteMany({ where: { id: { in: ids.institutions } } });
  await prisma.$disconnect();
});

test("team creation: invalid event / sport, unlinked manager, duplicate name, institution team limit", async () => {
  const T = await mkTournament("PX Create", { minTeamSize: 2, maxTeamSize: 4, starters: 2, substitutes: 2 }, { perInstitutionTeams: 1 });
  S.T = T;
  S.ev = await ev(T, "Open");
  await rejects(registerTeam({ eventId: "does-not-exist", name: "X", shortName: "XX" }, mgrA, null), 404);
  const archery = (await prisma.event.create({ data: { sportId: ids.sports[1], tournamentId: T, name: "Recurve", gender: "MALE" } })).id;
  await rejects(registerTeam({ eventId: archery, name: "X", shortName: "XX" }, mgrA, null), 409, /individual sport/);
  await rejects(registerTeam({ eventId: S.ev, name: "X", shortName: "XX" }, noInst, null), 409, /isn't linked to an institution/);
  const first = await approvedTeam(S.ev, "Eta One", [S.p0, S.p1]);
  await rejects(registerTeam({ eventId: S.ev, name: `Eta One ${tag}`, shortName: "DUP" }, mgrA, null), 409, /already in the event/);
  const second = (await registerTeam({ eventId: S.ev, name: `Eta Two ${tag}`, shortName: "TWO" }, mgrA, null)).id;
  await addPlayer(second, { studentId: S.p2 }, { squadRole: "STARTER" }, mgrA, null);
  await addPlayer(second, { studentId: S.p3 }, { squadRole: "STARTER" }, mgrA, null);
  await rejects(submitRegistration("team", second, mgrA, null), 409, /teams? limit|limit \(1\)/);
  // Without the limit, multiple teams of one institution are allowed.
  await prisma.tournamentSettings.update({ where: { tournamentId: T }, data: { registration: JSON.stringify({}) } });
  await submitRegistration("team", second, mgrA, null);
  assert.equal((await team(second)).squadStatus, "PENDING_REVIEW");
  assert.equal((await team(first)).squadStatus, "APPROVED");
});

test("squad rules: mandatory positions, substitute counts, valid substitutes", async () => {
  const T = await mkTournament("PX Rules", { minTeamSize: 3, maxTeamSize: 6, starters: 2, substitutes: 1, positions: "GK, Field", mandatoryPositions: "GK" });
  const e = await ev(T, "Open");
  const id = (await registerTeam({ eventId: e, name: `Rules ${tag}`, shortName: "RUL" }, mgrA, null)).id;
  await addPlayer(id, { studentId: S.p4 }, { squadRole: "STARTER", position: "Field" }, mgrA, null);
  await addPlayer(id, { studentId: S.p5 }, { squadRole: "STARTER", position: "Field" }, mgrA, null);
  await addPlayer(id, { studentId: S.p6 }, { squadRole: "SUBSTITUTE" }, mgrA, null);
  let v = await validateSquad(id);
  assert.equal(v.checks.find((c) => c.key === "positions")?.state, "BLOCK", "GK not filled");
  assert.equal(v.checks.find((c) => c.key === "subs")?.state, "OK", "1/1 substitutes is valid");
  await addPlayer(id, { studentId: S.p7 }, { squadRole: "BENCH" }, mgrA, null);
  v = await validateSquad(id);
  assert.equal(v.checks.find((c) => c.key === "subs")?.state, "BLOCK", "2 substitutes where 1 is allowed");
  assert.match(v.checks.find((c) => c.key === "subs")!.detail, /2\/1/);
});

test("race: two managers adding the same player to two teams of one event at once — one wins", async () => {
  const T = await mkTournament("PX Race", { maxTeamSize: 5 });
  const e = await ev(T, "Open");
  const a = (await registerTeam({ eventId: e, name: `Race A ${tag}`, shortName: "RA" }, mgrA, null)).id;
  const b = (await registerTeam({ eventId: e, name: `Race B ${tag}`, shortName: "RB" }, mgrA, null)).id;
  const r = await Promise.allSettled([addPlayer(a, { studentId: S.p8 }, {}, mgrA, null), addPlayer(b, { studentId: S.p8 }, {}, mgrA, null)]);
  assert.equal(r.filter((x) => x.status === "fulfilled").length, 1);
  assert.equal(await prisma.teamMember.count({ where: { studentId: S.p8, team: { eventId: e } } }), 1);
});

test("replacements: deadline passed, unauthorised requester, rejection recorded", async () => {
  const T = await mkTournament("PX Repl", { minTeamSize: 2, maxTeamSize: 4, starters: 2, substitutes: 2 });
  const e = await ev(T, "Open");
  const id = await approvedTeam(e, "Repl", [S.p9, S.p10]);
  await rejects(requestReplacement(id, { outStudentId: S.p10, inStudentId: S.p11, reasonCategory: "INJURY", reason: "Hurt in training" }, mgrB, null), 404);
  const r = await requestReplacement(id, { outStudentId: S.p10, inStudentId: S.p11, reasonCategory: "INJURY", reason: "Hurt in training" }, mgrA, null);
  await decideReplacement(r.id, "REJECTED", "No medical evidence provided", org, null);
  assert.equal((await prisma.replacementRequest.findUniqueOrThrow({ where: { id: r.id } })).status, "REJECTED");
  assert.ok((await team(id)).members.some((m) => m.studentId === S.p10), "roster unchanged");
  await prisma.tournamentDeadline.create({ data: { tournamentId: T, kind: "REPLACEMENT", at: new Date(Date.now() - 1000) } });
  await rejects(requestReplacement(id, { outStudentId: S.p10, inStudentId: S.p11, reasonCategory: "INJURY", reason: "Hurt again in training" }, mgrA, null), 409, /deadline/);
});

test("locks: unauthorised unlock refused; scoped bulk lock leaves other events alone; final-roster deadline locks and blocks edits", async () => {
  const T = await mkTournament("PX Locks", { minTeamSize: 2, maxTeamSize: 4, starters: 2, substitutes: 2 });
  const e1 = await ev(T, "Event One"), e2 = await ev(T, "Event Two");
  const t1 = await approvedTeam(e1, "Lock One", [S.p12, S.p13]);
  const t2 = await approvedTeam(e2, "Lock Two", [S.p14, S.p15]);
  const res = await lockSquads(T, { eventId: e1 }, org, null);
  assert.deepEqual(res.locked.length, 1);
  assert.equal((await team(t1)).squadStatus, "LOCKED");
  assert.equal((await team(t2)).squadStatus, "APPROVED", "the other event isn't locked");
  await rejects(unlockSquad(t1, "Committee approved a late shirt change", officer, null), 403); // can view, not unlock
  await rejects(lockSquads(T, {}, officer, null), 403);
  await prisma.tournamentDeadline.create({ data: { tournamentId: T, kind: "SQUAD_FINAL", eventId: e2, at: new Date(Date.now() - 1000) } });
  await runSquadJobs();
  assert.equal((await team(t2)).squadStatus, "LOCKED", "the final roster deadline locks approved squads of that event");
  await unlockSquad(t2, "Committee approved a late shirt change", org, null);
  await rejects(setLeader(t2, "CAPTAIN", S.p15, mgrA, null), 409); // approved: no direct edits; deadline also passed
  assert.ok(await prisma.squadEvent.findFirst({ where: { teamId: t2, action: "STATUS", toValue: "APPROVED", reason: { contains: "authorised exception" } } }), "the exception is recorded");
});

test("captain deadline: managers stop at the deadline; the organiser may still designate, with a reason", async () => {
  const T = await mkTournament("PX Captain", { minTeamSize: 2, maxTeamSize: 4 });
  const e = await ev(T, "Open");
  const id = (await registerTeam({ eventId: e, name: `Cap ${tag}`, shortName: "CAP" }, mgrA, null)).id;
  await addPlayer(id, { studentId: S.p0 }, {}, mgrA, null);
  await addPlayer(id, { studentId: S.p1 }, {}, mgrA, null);
  await prisma.tournamentDeadline.create({ data: { tournamentId: T, kind: "CAPTAIN_SELECTION", at: new Date(Date.now() - 1000) } });
  await rejects(setLeader(id, "CAPTAIN", S.p0, mgrA, null), 409, /captain selection deadline/);
  await rejects(setLeader(id, "CAPTAIN", S.p0, org, null), 400);
  await setLeader(id, "CAPTAIN", S.p0, org, null, "Team asked by email before the deadline");
  assert.equal((await team(id)).captainId, S.p0);
});

test("withdraw / disqualify / eliminate: permissions, impact recorded, team kept, squad follows; fixture readiness", async () => {
  const T = await mkTournament("PX Status", { minTeamSize: 2, maxTeamSize: 4, starters: 2, substitutes: 2 });
  const e = await ev(T, "Open");
  const a = await approvedTeam(e, "Stat A", [S.p2, S.p3]);
  const b = await approvedTeam(e, "Stat B", [S.p4, S.p5]);
  const c = await approvedTeam(e, "Stat C", [S.p6, S.p7]);
  const { decide } = await import("../../src/lib/entries");
  for (const x of [a, b, c]) await decide("team", x, "APPROVED", null, { type: "STAFF", id: org.id, name: org.name, role: "MEDICAL" as never }, null);
  await rejects(disqualifyTeam(a, "Fielded an ineligible player", mgrA, null), 403);
  const impact = await disqualifyTeam(a, "Fielded an ineligible player in the pool match", org, null);
  assert.ok(typeof impact.scheduledMatches === "number");
  const ta = await team(a);
  assert.equal(ta.status, "DISQUALIFIED");
  assert.equal(ta.squadStatus, "WITHDRAWN");
  assert.ok(ta.members.length === 2, "nothing deleted");
  assert.ok(await prisma.squadEvent.findFirst({ where: { teamId: a, action: "TEAM_DISQUALIFIED" } }));
  await withdrawTeam(b, "University exams clash with the finals", org, null);
  await markEliminated(c, "Lost the semi-final", org, null);
  const ready = await fixtureReadyTeams(T, e);
  assert.equal(ready.length, 0, "disqualified, withdrawn and eliminated teams aren't offered to fixtures");
  const d = await approvedTeam(e, "Stat D", [S.p8, S.p9]);
  await decide("team", d, "APPROVED", null, { type: "STAFF", id: org.id, name: org.name, role: "MEDICAL" as never }, null);
  const r2 = await fixtureReadyTeams(T, e);
  assert.equal(r2.length, 1);
  assert.equal(r2[0].eligibleRoster.length, 2);
  const sheet = await squadForMatch(d);
  assert.equal(sheet.starters.length, 2);
});

test("eligibility change after approval flags the squad for re-review (once); cancellation and postponement", async () => {
  const T = await mkTournament("PX Elig", { minTeamSize: 2, maxTeamSize: 4, starters: 2, substitutes: 2 });
  const e = await ev(T, "Open");
  const id = await approvedTeam(e, "Elig", [S.p10, S.p11]);
  assert.equal((await prisma.verificationCase.findUniqueOrThrow({ where: { tournamentId_studentId: { tournamentId: T, studentId: S.p10 } } })).eligibility, "ELIGIBLE");
  await prisma.student.update({ where: { id: S.p10 }, data: { status: "REJECTED", statusReason: "Forged ID card" } });
  await syncCase(T, S.p10, { actor: { type: "STAFF", id: org.id, name: org.name, role: "MEDICAL" as never } });
  const t = await team(id);
  assert.equal(t.squadReviewNeeded, true);
  assert.match(t.squadReviewReason ?? "", /no longer eligible/);
  await syncCase(T, S.p10, {});
  assert.equal(await prisma.squadEvent.count({ where: { teamId: id, action: "REVIEW_NEEDED" } }), 1, "no duplicate flags");
  await clearSquadReview(id, "Replacement requested for the player", org);
  assert.equal((await team(id)).squadReviewNeeded, false);
  await prisma.student.update({ where: { id: S.p10 }, data: { status: "APPROVED", statusReason: null } });
  // Postponed tournament: team submission is paused.
  const P = await mkTournament("PX Postponed", { minTeamSize: 2, maxTeamSize: 4 });
  const pe = await ev(P, "Open");
  const pt = (await registerTeam({ eventId: pe, name: `Post ${tag}`, shortName: "PST" }, mgrA, null)).id;
  await addPlayer(pt, { studentId: S.p12 }, {}, mgrA, null);
  await addPlayer(pt, { studentId: S.p13 }, {}, mgrA, null);
  await prisma.tournament.update({ where: { id: P }, data: { status: "POSTPONED" } });
  await rejects(submitRegistration("team", pt, mgrA, null), 409, /postponed/);
  // Cancelled tournament: teams are cancelled and their squads withdrawn, nothing deleted.
  await closeRegistrationsForTournament(T, "Tournament cancelled: venue unavailable", { type: "SYSTEM" });
  const after = await team(id);
  assert.equal(after.status, "CANCELLED");
  assert.equal(after.squadStatus, "WITHDRAWN");
  assert.equal(after.members.length, 2);
});

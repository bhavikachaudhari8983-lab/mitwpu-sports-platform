// Entries, verification checklist, team managers and replacements, against a real database.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../../src/lib/prisma";
import { ApiError } from "../../src/lib/api";
import { setEntryStatus, approveEntriesAfterVerification, entriesSubmitted, canMoveEntry } from "../../src/lib/entries";
import { checklistFor, decide, verificationBlocker } from "../../src/lib/verification-checklist";
import { managerCreateTeam, managerAddPlayer, managerSubmitTeam, managerSetCaptain, decideTeam, requestReplacement, decideReplacement } from "../../src/lib/team-registration";
import { entrantsFor } from "../../src/lib/competition";
import { approveSquad } from "../../src/lib/squad-management";
import type { Actor } from "../../src/lib/audit";

const tag = `r${Date.now()}`;
const made = { students: [] as string[], staff: [] as string[], sport: "", sportT: "", event: "", eventT: "", tournament: "", institution: "" };
let admin: Actor & { type: "STAFF" };
let manager: Actor & { type: "STAFF" };
const rejects = (p: Promise<unknown>, status: number) => assert.rejects(p, (e: unknown) => e instanceof ApiError && e.status === status);

before(async () => {
  const t = await prisma.tournament.create({ data: { name: `Reg test ${tag}`, slug: `reg-${tag}`, season: "2026-27", status: "REGISTRATION_OPEN", scope: "INTER_UNIVERSITY", entryFee: 200 } });
  made.tournament = t.id;
  const sp = await prisma.sport.create({ data: { name: `Chess ${tag}`, slug: `chess-${tag}` } });
  const spT = await prisma.sport.create({ data: { name: `Football ${tag}`, slug: `football-${tag}`, isTeam: true } });
  made.sport = sp.id; made.sportT = spT.id;
  made.event = (await prisma.event.create({ data: { sportId: sp.id, tournamentId: t.id, name: "Open", gender: "MIXED", maxEntries: 1, format: "LEAGUE" } })).id;
  made.eventT = (await prisma.event.create({ data: { sportId: spT.id, tournamentId: t.id, name: "Men", gender: "MALE", rosterMin: 2, rosterMax: 3 } })).id;
  const inst = await prisma.institution.create({ data: { officialName: `COEP ${tag}`, normalizedName: `coep ${tag}`, type: "UNIVERSITY", status: "VERIFIED" } });
  made.institution = inst.id;
  for (const [i, uni] of ["COEP", "COEP", "COEP", "COEP"].entries()) {
    const s = await prisma.student.create({ data: { studentType: "OUTSIDE_INDIAN", status: "APPROVED", fullName: `Player${i} ${tag}`, universityName: uni, institutionId: inst.id, sportsId: `TST-${tag.slice(-6)}-${i}`.toUpperCase() } });
    made.students.push(s.id);
    await prisma.registration.createMany({ data: [{ studentId: s.id, eventId: made.eventT, status: "APPROVED" }] });
  }
  const a = await prisma.staffUser.create({ data: { email: `adm-${tag}@t.example`, name: "Admin T", passwordHash: "x", role: "ADMIN" } });
  const m = await prisma.staffUser.create({ data: { email: `mgr-${tag}@t.example`, name: "Manager T", passwordHash: "x", role: "TEAM_MANAGER", institution: "COEP", institutionId: inst.id } });
  made.staff.push(a.id, m.id);
  admin = { type: "STAFF", id: a.id, name: a.name, role: "ADMIN" };
  manager = { type: "STAFF", id: m.id, name: m.name, role: "TEAM_MANAGER" };
});

after(async () => {
  await prisma.replacementRequest.deleteMany({ where: { team: { eventId: made.eventT } } });
  const regIds = (await prisma.registration.findMany({ where: { studentId: { in: made.students } }, select: { id: true } })).map((r) => r.id);
  const teamIds = (await prisma.team.findMany({ where: { eventId: made.eventT }, select: { id: true } })).map((t) => t.id);
  await prisma.registrationHistory.deleteMany({ where: { OR: [{ registrationId: { in: regIds } }, { teamId: { in: teamIds } }] } });
  for (const m of [prisma.registrationReview, prisma.registrationSubmission, prisma.registrationCorrection, prisma.registrationDocument, prisma.registrationDeclaration, prisma.registrationResponse] as unknown as Array<{ deleteMany: (a: unknown) => Promise<unknown> }>) await m.deleteMany({ where: { OR: [{ registrationId: { in: regIds } }, { teamId: { in: teamIds } }] } });
  await prisma.staffNotification.deleteMany({ where: { tournamentId: made.tournament } });
  await prisma.team.deleteMany({ where: { eventId: made.eventT } });
  await prisma.verificationDecision.deleteMany({ where: { studentId: { in: made.students } } });
  await prisma.notification.deleteMany({ where: { studentId: { in: made.students } } });
  await prisma.registration.deleteMany({ where: { studentId: { in: made.students } } });
  await prisma.event.deleteMany({ where: { id: { in: [made.event, made.eventT] } } });
  await prisma.sport.deleteMany({ where: { id: { in: [made.sport, made.sportT] } } });
  await prisma.student.deleteMany({ where: { id: { in: made.students } } });
  await prisma.auditLog.deleteMany({ where: { actorId: { in: made.staff } } });
  await prisma.staffUser.deleteMany({ where: { id: { in: made.staff } } });
  await prisma.tournamentActivity.deleteMany({ where: { tournamentId: made.tournament } });
  await prisma.tournamentSettings.deleteMany({ where: { tournamentId: made.tournament } });
  await prisma.tournament.deleteMany({ where: { id: made.tournament } });
  await prisma.institution.deleteMany({ where: { id: made.institution } });
  await prisma.$disconnect();
});

test("entry moves follow the rules; reasons are required; history is kept", async () => {
  assert.equal(canMoveEntry("WITHDRAWN", "APPROVED"), false);
  assert.equal(canMoveEntry("WAITLISTED", "APPROVED"), true);
  const [s0, s1] = made.students;
  const r0 = await prisma.registration.create({ data: { studentId: s0, eventId: made.event } });
  const r1 = await prisma.registration.create({ data: { studentId: s1, eventId: made.event } });
  await entriesSubmitted(s0);
  const after0 = await prisma.registration.findUniqueOrThrow({ where: { id: r0.id } });
  assert.equal(after0.status, "PENDING_REVIEW");
  assert.equal(after0.tournamentId, made.tournament);
  assert.match(after0.regNumber ?? "", /^REG-\d{2}-[A-Z0-9]{6}$/);
  // maxEntries = 1 and the place is held by the first entry: without a waitlist the second submission is refused…
  await rejects(entriesSubmitted(s1), 409);
  assert.equal((await prisma.registration.findUniqueOrThrow({ where: { id: r1.id } })).status, "DRAFT", "nothing changed");
  // …with a waitlist configured, it goes on the waitlist.
  await prisma.tournamentSettings.upsert({ where: { tournamentId: made.tournament }, create: { tournamentId: made.tournament, registration: JSON.stringify({ waitlistEnabled: true }) }, update: { registration: JSON.stringify({ waitlistEnabled: true }) } });
  await entriesSubmitted(s1);
  assert.equal((await prisma.registration.findUniqueOrThrow({ where: { id: r1.id } })).status, "WAITLISTED");
  await approveEntriesAfterVerification(s0, admin);
  assert.equal((await prisma.registration.findUniqueOrThrow({ where: { id: r0.id } })).status, "APPROVED");
  await rejects(setEntryStatus(r1.id, "APPROVED", null, admin, null), 409); // full
  await rejects(setEntryStatus(r0.id, "WITHDRAWN", null, admin, null), 400); // reason needed
  await setEntryStatus(r0.id, "WITHDRAWN", "Athlete has exams that week", admin, null);
  await setEntryStatus(r1.id, "APPROVED", null, admin, null); // place opened
  const h = await prisma.registrationHistory.findMany({ where: { registrationId: r0.id }, orderBy: { createdAt: "asc" } });
  assert.deepEqual(h.map((x) => x.toStatus), ["SUBMITTED", "PENDING_REVIEW", "APPROVED", "WITHDRAWN"]);
  const ents = await entrantsFor(made.event);
  assert.deepEqual(ents.map((e) => e.studentId), [s1], "withdrawn entries never reach fixtures");
});

test("checklist: nothing about AIU is required unless configured; payment for a fee; failures block; overrides need a reason", async () => {
  const s = made.students[1];
  const list = await checklistFor(s);
  assert.equal(list.find((r) => r.item === "AIU")?.required, false, "no AIU check is invented (Part 4)");
  assert.equal(list.find((r) => r.item === "ELIGIBILITY")?.required, false, "inter-university scope alone adds nothing");
  assert.equal(list.find((r) => r.item === "PAYMENT")?.required, true);
  await rejects(decide(s, "AIU", "PASSED", null, admin, { canOverride: true, ip: null }), 409); // no AIU ID entered
  await rejects(decide(s, "AGE", "FAILED", null, admin, { canOverride: true, ip: null }), 400); // note required
  await decide(s, "AGE", "FAILED", "DOB on 10th certificate differs", admin, { canOverride: true, ip: null });
  assert.match((await verificationBlocker(s)) ?? "", /Age/);
  await rejects(decide(s, "AGE", "OVERRIDDEN", "Birth certificate confirms", admin, { canOverride: false, ip: null }), 403);
  await decide(s, "AGE", "OVERRIDDEN", "Birth certificate confirms the DOB", admin, { canOverride: true, ip: null });
  assert.equal(await verificationBlocker(s), null);
  const age = (await checklistFor(s)).find((r) => r.item === "AGE")!;
  assert.equal(age.history.length, 2, "both decisions kept");
  await prisma.student.update({ where: { id: s }, data: { aiuStudentId: "AIU-2026-12345" } });
  await decide(s, "AIU", "PASSED", null, admin, { canOverride: true, ip: null });
  assert.ok((await prisma.student.findUniqueOrThrow({ where: { id: s } })).aiuCheckedAt);
});

test("team manager: own institution only, squad limits, submit locks, organiser approves, replacement swaps after approval", async () => {
  await prisma.tournamentSettings.update({ where: { tournamentId: made.tournament }, data: { teams: JSON.stringify({ captainRequired: true }) } });
  const t = await managerCreateTeam({ eventId: made.eventT, name: `COEP ${tag}`, shortName: "COEP", coachName: "Coach", contactPhone: null }, manager, null);
  assert.equal(t.institutionId, made.institution, "the team belongs to the manager's institution record");
  assert.equal(t.status, "DRAFT");
  const ids = await prisma.student.findMany({ where: { id: { in: made.students } }, select: { id: true, sportsId: true }, orderBy: { fullName: "asc" } });
  await managerAddPlayer(t.id, ids[0].sportsId!, manager, null);
  await rejects(managerSubmitTeam(t.id, manager, null), 400); // no captain (required by the settings)
  await managerSetCaptain(t.id, ids[0].id, manager, null);
  await rejects(managerSubmitTeam(t.id, manager, null), 400); // below rosterMin 2
  await managerAddPlayer(t.id, ids[1].sportsId!, manager, null);
  await managerSubmitTeam(t.id, manager, null);
  const team = await prisma.team.findUniqueOrThrow({ where: { id: t.id } });
  assert.equal(team.status, "PENDING_REVIEW");
  assert.ok(team.lockedAt);
  assert.equal((await entrantsFor(made.eventT)).length, 0, "unapproved teams aren't entrants");
  await rejects(decideTeam(t.id, "APPROVED", null, admin, null), 409); // Part 7: the squad is reviewed first
  assert.equal((await prisma.team.findUniqueOrThrow({ where: { id: t.id } })).squadStatus, "PENDING_REVIEW");
  await approveSquad(t.id, null, { type: "STAFF", id: admin.id, name: admin.name, role: "ADMIN" }, null);
  await decideTeam(t.id, "APPROVED", null, admin, null);
  assert.equal((await entrantsFor(made.eventT)).length, 1);
  const req = await requestReplacement(t.id, ids[1].id, ids[2].sportsId!, "Hamstring injury", manager, null);
  const before = await prisma.team.findUniqueOrThrow({ where: { id: t.id }, include: { members: true } });
  assert.ok(before.members.some((m) => m.studentId === ids[1].id), "nothing changes until approved");
  await decideReplacement(req.id, true, "Medical note seen", admin, null);
  const swapped = await prisma.team.findUniqueOrThrow({ where: { id: t.id }, include: { members: true } });
  assert.deepEqual(swapped.members.map((m) => m.studentId).sort(), [ids[0].id, ids[2].id].sort());
  assert.ok(swapped.lockedAt, "squad stays locked after the swap");
  // A different manager can't touch this team.
  const other: Actor & { type: "STAFF" } = { type: "STAFF", id: made.staff[0], name: "Admin T", role: "ADMIN" };
  await rejects(managerAddPlayer(t.id, ids[3].sportsId!, other, null), 404);
});

// A whole tournament, start to archive, through the real code and database: configuration, staff roles,
// registration, verification, entry decisions, lifecycle guards, fixtures, a postponement with notifications,
// offline-style scoring, a protest, confirmation, final positions, certificates (with the verified-results gate),
// reports and archive. If any stage's rule is broken, this test fails.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../../src/lib/prisma";
import { ApiError } from "../../src/lib/api";
import type { Actor } from "../../src/lib/audit";
import { transitionTournament, tournamentHistory } from "../../src/lib/tournament-lifecycle";
import { updateTournamentConfig, assignTournamentStaff } from "../../src/lib/tournament-config";
import { can } from "../../src/lib/permissions";
import { entriesSubmitted, approveEntriesAfterVerification, setEntryStatus } from "../../src/lib/entries";
import { decide } from "../../src/lib/verification-checklist";
import { generateFixtures, matchesFor, suggestPlacings, finaliseResults } from "../../src/lib/competition";
import { setMatchStatus, scheduleMatch, scheduleHistory } from "../../src/lib/match-management";
import { syncScoreEvents, submitResult, confirmResult, raiseDispute, resolveDispute, type IncomingEvent } from "../../src/lib/live-scoring";
import { issueForEvent, verifyCertificate } from "../../src/lib/certificates";
import { checkIn } from "../../src/lib/attendance";
import { reportRows } from "../../src/lib/tournament-reports";

const tag = `e${Date.now()}`;
const ids = { tournament: "", sport: "", event: "", students: [] as string[], staff: [] as string[] };
const rejects = (p: Promise<unknown>, status: number) => assert.rejects(p, (e: unknown) => e instanceof ApiError && e.status === status);
let seq = 0;
const ev = (kind: string, side: "HOME" | "AWAY" | null, extra: Partial<IncomingEvent> = {}): IncomingEvent => ({ id: `${tag}-${++seq}`, seq, kind, side, at: new Date(Date.now() + seq * 10).toISOString(), ...extra });

after(async () => {
  const matchIds = (await prisma.match.findMany({ where: { eventId: ids.event }, select: { id: true } })).map((m) => m.id);
  const regIds = (await prisma.registration.findMany({ where: { eventId: ids.event }, select: { id: true } })).map((r) => r.id);
  await prisma.certificate.deleteMany({ where: { eventId: ids.event } });
  await prisma.placing.deleteMany({ where: { eventId: ids.event } });
  await prisma.attendance.deleteMany({ where: { matchId: { in: matchIds } } });
  await prisma.scoreEvent.deleteMany({ where: { matchId: { in: matchIds } } });
  await prisma.syncBatch.deleteMany({ where: { matchId: { in: matchIds } } });
  await prisma.dispute.deleteMany({ where: { matchId: { in: matchIds } } });
  await prisma.scheduleChange.deleteMany({ where: { matchId: { in: matchIds } } });
  await prisma.matchOfficial.deleteMany({ where: { matchId: { in: matchIds } } });
  await prisma.match.deleteMany({ where: { eventId: ids.event } });
  await prisma.registrationHistory.deleteMany({ where: { registrationId: { in: regIds } } });
  await prisma.registration.deleteMany({ where: { eventId: ids.event } });
  await prisma.notification.deleteMany({ where: { studentId: { in: ids.students } } });
  await prisma.verificationDecision.deleteMany({ where: { studentId: { in: ids.students } } });
  await prisma.event.deleteMany({ where: { id: ids.event } });
  await prisma.sport.deleteMany({ where: { id: ids.sport } });
  await prisma.student.deleteMany({ where: { id: { in: ids.students } } });
  await prisma.roleAssignment.deleteMany({ where: { tournamentId: ids.tournament } });
  await prisma.tournamentStaff.deleteMany({ where: { tournamentId: ids.tournament } });
  await prisma.tournamentStatusChange.deleteMany({ where: { tournamentId: ids.tournament } });
  await prisma.scoringDevice.deleteMany({ where: { staffId: { in: ids.staff } } });
  await prisma.auditLog.deleteMany({ where: { OR: [{ actorId: { in: ids.staff } }, { entityId: ids.tournament }] } });
  await prisma.tournament.deleteMany({ where: { id: ids.tournament } });
  await prisma.staffUser.deleteMany({ where: { id: { in: ids.staff } } });
  await prisma.$disconnect();
});

test("a badminton tournament from creation to archive", async () => {
  // ---- staff
  const mk = async (name: string, role: string) => (await prisma.staffUser.create({ data: { email: `${name}-${tag}@t.example`, name, role, passwordHash: "x" } })).id;
  const adminId = await mk("Admin", "ADMIN"), refId = await mk("Referee", "OFFICIAL"), venueId = await mk("Venue", "OFFICIAL");
  ids.staff.push(adminId, refId, venueId);
  const admin: Actor & { type: "STAFF" } = { type: "STAFF", id: adminId, name: "Admin", role: "ADMIN" };
  const referee: Actor & { type: "STAFF" } = { type: "STAFF", id: refId, name: "Referee", role: "OFFICIAL" };

  // ---- create + configure
  const t = await prisma.tournament.create({ data: { name: `Shuttle Cup ${tag}`, slug: `shuttle-${tag}`, season: "2026-27", status: "DRAFT", scope: "INTER_UNIVERSITY" } });
  ids.tournament = t.id;
  const sport = await prisma.sport.create({ data: { name: `Badminton ${tag}`, slug: `badminton-${tag}` } });
  ids.sport = sport.id;
  const event = await prisma.event.create({ data: { sportId: sport.id, tournamentId: t.id, name: "Women's singles", gender: "FEMALE", format: "KNOCKOUT", seeding: "SEEDED", rules: JSON.stringify({ bestOf: 1, pointsPerSet: 3, winBy: 1, cap: null }) } });
  ids.event = event.id;
  await rejects(transitionTournament(t.id, "PUBLISHED", { actor: admin }), 409); // no dates yet
  await updateTournamentConfig(t.id, { description: "Inter-university shuttle cup", contactEmail: "sports@mitwpu.example", entryFee: 0 }, admin, null);
  await prisma.tournament.update({ where: { id: t.id }, data: { startDate: "2027-01-15", endDate: "2027-01-16", category: "CHAMPIONSHIP", registrationOpensAt: new Date(Date.now() - 86_400_000), registrationClosesAt: new Date("2027-01-10T12:00:00Z") } });
  await rejects(transitionTournament(t.id, "PUBLISHED", { actor: admin }), 409); // Part 3: no organiser assigned yet
  await assignTournamentStaff(t.id, venueId, "ORGANIZER", null, admin, null);
  await transitionTournament(t.id, "PUBLISHED", { actor: admin });
  await transitionTournament(t.id, "REGISTRATION_OPEN", { actor: admin });

  // ---- staff roles: a tournament referee and a venue coordinator
  await assignTournamentStaff(t.id, refId, "REFEREE", null, admin, null);
  await assignTournamentStaff(t.id, venueId, "VENUE_COORDINATOR", null, admin, null);
  assert.equal(await can({ id: refId, role: "OFFICIAL" }, "tournaments.update", { tournamentId: t.id }), false);
  assert.equal(await can({ id: venueId, role: "OFFICIAL" }, "schedule.manage", { tournamentId: t.id }), true);

  // ---- registration: 5 athletes enter; one is later withdrawn
  for (let i = 0; i < 5; i++) {
    const s = await prisma.student.create({ data: { studentType: "OUTSIDE_INDIAN", status: "PENDING", fullName: `Athlete ${i} ${tag}`, universityName: i % 2 ? "COEP" : "MIT-WPU" } });
    ids.students.push(s.id);
    await prisma.registration.create({ data: { studentId: s.id, eventId: event.id, seed: i + 1 } });
    await entriesSubmitted(s.id);
  }
  await transitionTournament(t.id, "REGISTRATION_CLOSED", { actor: admin });
  await transitionTournament(t.id, "VERIFICATION", { actor: admin });
  await rejects(transitionTournament(t.id, "PARTICIPANTS_CONFIRMED", { actor: admin }), 409); // entries still pending

  // ---- verification: checklist, approval, entries follow
  for (const sid of ids.students) {
    for (const item of ["IDENTITY", "AGE", "INSTITUTION", "STUDENT_STATUS", "DOCUMENTS", "CATEGORY", "ELIGIBILITY"] as const) await decide(sid, item, "PASSED", null, admin, { canOverride: true, ip: null });
    await prisma.student.update({ where: { id: sid }, data: { status: "APPROVED" } });
    await approveEntriesAfterVerification(sid, admin);
  }
  const r4 = await prisma.registration.findFirstOrThrow({ where: { studentId: ids.students[4], eventId: event.id } });
  await setEntryStatus(r4.id, "WITHDRAWN", "Injured before the draw", admin, null);
  await transitionTournament(t.id, "PARTICIPANTS_CONFIRMED", { actor: admin });

  // ---- fixtures from confirmed entrants only (4 → semi-finals + final), seeds 1 and 2 apart
  await rejects(transitionTournament(t.id, "FIXTURES_GENERATED", { actor: admin }), 409); // no fixtures yet
  assert.equal(await generateFixtures(event.id, admin, null), 3);
  // Part 8: the draft draw is approved and published before anyone is told about schedule changes.
  {
    const { currentDraw, approveDraw, publishDraw } = await import("../../src/lib/draws");
    const d = (await currentDraw(event.id))!;
    await approveDraw(d.id, admin, null);
    await publishDraw(d.id, admin, null);
  }
  await transitionTournament(t.id, "FIXTURES_GENERATED", { actor: admin });
  let ms = await matchesFor(event.id);
  const semis = ms.filter((m) => m.roundLabel === "Semi-final");
  assert.equal(semis.length, 2);
  assert.ok(!ms.some((m) => m.homeStudentId === ids.students[4] || m.awayStudentId === ids.students[4]), "withdrawn athlete has no match");
  const final = ms.find((m) => m.roundLabel === "Final")!;
  for (const m of semis) await prisma.matchOfficial.create({ data: { matchId: m.id, staffId: refId, duty: "REFEREE", assignedById: adminId } });

  // ---- schedule, then a rain postponement and reschedule: history kept, athletes notified
  const venueActor: Actor = { type: "STAFF", id: venueId, name: "Venue", role: "OFFICIAL" };
  await scheduleMatch(semis[0].id, { scheduledAt: new Date("2027-01-15T04:00:00Z"), courtId: null, durationMin: 30 }, venueActor, null);
  await setMatchStatus(semis[0].id, "POSTPONED", "Roof leak over the court", venueActor, null);
  await scheduleMatch(semis[0].id, { scheduledAt: new Date("2027-01-15T07:00:00Z"), courtId: null, durationMin: 30, reason: "Moved after repairs" }, venueActor, null);
  const hist = await scheduleHistory(semis[0].id);
  assert.deepEqual(hist.map((h) => h.kind).reverse(), ["SCHEDULED", "POSTPONED", "RESCHEDULED"]);
  assert.equal(hist[0].before.scheduledAt, "2027-01-15T04:00:00.000Z", "old time preserved");
  const notified = await prisma.notification.count({ where: { matchId: semis[0].id, kind: "SCHEDULE_CHANGE" } });
  assert.equal(notified, 4, "both athletes told about the postponement and the new time");
  await transitionTournament(t.id, "TOURNAMENT_IN_PROGRESS", { actor: admin });

  // ---- check-in: QR identifies, eligibility is re-checked; a withdrawn athlete can't be checked in
  const semi0 = await prisma.match.findUniqueOrThrow({ where: { id: semis[0].id } });
  await checkIn(semis[0].id, { type: "STUDENT", id: semi0.homeStudentId! }, "PRESENT", "QR", {}, referee, null);
  await rejects(checkIn(semis[0].id, { type: "STUDENT", id: ids.students[4] }, "PRESENT", "QR", {}, referee, null), 409);

  // ---- scoring the semis (first to 3), with a replayed batch and an undo. Part 9: each match is started first.
  const { moveOp, startMatch } = await import("../../src/lib/match-ops");
  const begin = async (id: string) => { await moveOp(id, "CHECK_IN_OPEN", referee); await moveOp(id, "READY", referee); await startMatch(id, referee); };
  for (const m of semis) {
    await begin(m.id);
    const batch = [ev("POINT", "HOME"), ev("POINT", "AWAY"), ev("POINT", "HOME")];
    await syncScoreEvents(m.id, `dev${tag}`.slice(0, 20), batch, referee);
    await syncScoreEvents(m.id, `dev${tag}`.slice(0, 20), batch, referee); // network retry: duplicates ignored
    const wrong = ev("POINT", "AWAY");
    await syncScoreEvents(m.id, `dev${tag}`.slice(0, 20), [wrong, ev("NOTE", null, { reversesId: wrong.id }), ev("POINT", "HOME")], referee);
    await submitResult(m.id, null, referee, null);
  }
  // A protest on semi 1 holds it; rejecting the protest confirms it.
  await raiseDispute(semis[1].id, "Coach of the away player", "Service fault on the final point not called", referee, null);
  await rejects(transitionTournament(t.id, "COMPLETED", { actor: admin }), 409); // final not played
  await confirmResult(semis[0].id, admin, null); // the referee submitted it, so someone else approves
  const d = await prisma.dispute.findFirstOrThrow({ where: { matchId: semis[1].id } });
  await resolveDispute(d.id, "REJECTED", "Referee's call stands", admin, null); // decided by someone other than the protesting official
  // Part 9: rejecting the protest returns the (never reviewed) result to review; it still needs approving.
  assert.equal((await prisma.match.findUniqueOrThrow({ where: { id: semis[1].id } })).opStatus, "RESULT_PENDING_REVIEW");
  await confirmResult(semis[1].id, admin, null);
  ms = await matchesFor(event.id);
  const fin = ms.find((m) => m.id === final.id)!;
  assert.ok(fin.homeStudentId && fin.awayStudentId, "both winners advanced to the final");

  // ---- the final: submitted by the admin, approved independently by the referee
  await begin(final.id);
  await syncScoreEvents(final.id, `dev${tag}`.slice(0, 20), [ev("POINT", "AWAY"), ev("POINT", "AWAY"), ev("POINT", "AWAY")], admin);
  await submitResult(final.id, "Great final", admin, null);
  await rejects(confirmResult(final.id, admin, null), 403); // independent approval
  await confirmResult(final.id, referee, null);
  await transitionTournament(t.id, "COMPLETED", { actor: admin });

  // ---- results verified: needs final positions
  await rejects(transitionTournament(t.id, "RESULTS_VERIFIED", { actor: admin }), 409);
  // Medal certificates are refused before results are verified (only participation would be issued).
  const { placings } = await suggestPlacings(event.id);
  assert.equal(placings.filter((p) => p.position === 1).length, 1);
  await finaliseResults(event.id, placings, admin, null);
  const early = await issueForEvent(event.id, admin, null);
  assert.equal(await prisma.certificate.count({ where: { eventId: event.id, kind: { in: ["GOLD", "SILVER", "BRONZE"] } } }), 0, "no medal certificates before results are verified");
  assert.equal(early, 4, "participation certificates for the four who played");
  await transitionTournament(t.id, "RESULTS_VERIFIED", { actor: admin });
  await issueForEvent(event.id, admin, null);
  const gold = await prisma.certificate.findFirstOrThrow({ where: { eventId: event.id, kind: "GOLD" } });
  assert.equal((await verifyCertificate(gold.code, null)).state, "VALID");
  await transitionTournament(t.id, "CERTIFICATES_ISSUED", { actor: admin });
  await transitionTournament(t.id, "ARCHIVED", { actor: admin });

  // ---- the record: full history, reports
  const h = await tournamentHistory(t.id);
  assert.deepEqual(h.map((x) => x.toStatus), ["PUBLISHED", "REGISTRATION_OPEN", "REGISTRATION_CLOSED", "VERIFICATION", "PARTICIPANTS_CONFIRMED", "FIXTURES_GENERATED", "TOURNAMENT_IN_PROGRESS", "COMPLETED", "RESULTS_VERIFIED", "CERTIFICATES_ISSUED", "ARCHIVED"]);
  const results = await reportRows(t.id, "results");
  assert.equal(results.length - 1, 3, "three results in the report");
  const medals = await reportRows(t.id, "medals");
  assert.ok(medals.length >= 2);
  const sc = await reportRows(t.id, "schedule-changes");
  assert.equal(sc.length - 1, 3);
});

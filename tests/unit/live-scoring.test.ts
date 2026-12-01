// Live scoring against a real database: idempotent offline sync, one scoring device, result confirmation, disputes,
// standings counting only confirmed results, knockout advancement, permissions.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../../src/lib/prisma";
import { ApiError } from "../../src/lib/api";
import { confirmResult, raiseDispute, resolveDispute, submitResult, syncScoreEvents, setPrimaryDevice, stateOf, toEngineEvents, type IncomingEvent } from "../../src/lib/live-scoring";
import { replay, rulesFor } from "../../src/lib/sport-rules";
import { matchesFor, standings } from "../../src/lib/competition";
import { can } from "../../src/lib/permissions";
import type { Actor } from "../../src/lib/audit";

const tag = `t${Date.now()}`;
const ids: { sport?: string; event?: string; students: string[]; matches: string[]; staff: string[]; tournament?: string } = { students: [], matches: [], staff: [] };
let scorer: Actor & { type: "STAFF" };
let referee: Actor & { type: "STAFF" };
let finalId = "";
let semiId = "";

let seq = 0;
const pt = (side: "HOME" | "AWAY", extra: Partial<IncomingEvent> = {}): IncomingEvent => ({ id: `${tag}-e${++seq}`, seq, kind: "POINT", side, at: new Date(Date.now() + seq).toISOString(), ...extra });

before(async () => {
  const t = await prisma.tournament.create({ data: { name: `Scoring test ${tag}`, slug: `scoring-${tag}`, season: "2026-27", status: "TOURNAMENT_IN_PROGRESS" } });
  ids.tournament = t.id;
  const sport = await prisma.sport.create({ data: { name: `Badminton ${tag}`, slug: `badminton-${tag}` } });
  ids.sport = sport.id;
  const ev = await prisma.event.create({ data: { sportId: sport.id, tournamentId: t.id, name: "Singles", gender: "FEMALE", format: "KNOCKOUT", rules: JSON.stringify({ bestOf: 1, pointsPerSet: 5, winBy: 1, cap: null }) } });
  ids.event = ev.id;
  for (const n of ["Asha", "Bina", "Chitra"]) {
    const s = await prisma.student.create({ data: { studentType: "OUR_INDIAN", status: "APPROVED", fullName: `${n} ${tag}` } });
    ids.students.push(s.id);
  }
  const fin = await prisma.match.create({ data: { eventId: ev.id, round: 2, roundLabel: "Final", slot: 0, awayStudentId: ids.students[2] } });
  const semi = await prisma.match.create({ data: { eventId: ev.id, round: 1, roundLabel: "Semi-final", slot: 0, homeStudentId: ids.students[0], awayStudentId: ids.students[1], nextMatchId: fin.id, nextSide: "HOME" } });
  finalId = fin.id; semiId = semi.id;
  ids.matches.push(fin.id, semi.id);
  const mk = async (name: string) => (await prisma.staffUser.create({ data: { email: `${name}-${tag}@test.example`, name, passwordHash: "x", role: "OFFICIAL" } })).id;
  const sId = await mk("Scorer"), rId = await mk("Referee");
  ids.staff.push(sId, rId);
  await prisma.matchOfficial.createMany({ data: [{ matchId: semi.id, staffId: sId, duty: "SCOREKEEPER", assignedById: sId }, { matchId: semi.id, staffId: rId, duty: "REFEREE", assignedById: sId }] });
  scorer = { type: "STAFF", id: sId, name: "Scorer", role: "OFFICIAL" };
  referee = { type: "STAFF", id: rId, name: "Referee", role: "OFFICIAL" };
});

after(async () => {
  await prisma.scoreEvent.deleteMany({ where: { matchId: { in: ids.matches } } });
  await prisma.syncBatch.deleteMany({ where: { matchId: { in: ids.matches } } });
  await prisma.dispute.deleteMany({ where: { matchId: { in: ids.matches } } });
  for (const t of ["syncConflict", "matchResult", "matchStatusChange", "matchIncident", "matchSubstitution"] as const) await (prisma[t] as unknown as { deleteMany: (a: unknown) => Promise<unknown> }).deleteMany({ where: { matchId: { in: ids.matches } } });
  await prisma.matchOfficial.deleteMany({ where: { matchId: { in: ids.matches } } });
  await prisma.match.deleteMany({ where: { id: { in: ids.matches } } });
  await prisma.event.deleteMany({ where: { id: ids.event } });
  await prisma.sport.deleteMany({ where: { id: ids.sport } });
  await prisma.student.deleteMany({ where: { id: { in: ids.students } } });
  await prisma.scoringDevice.deleteMany({ where: { staffId: { in: ids.staff } } });
  await prisma.auditLog.deleteMany({ where: { actorId: { in: ids.staff } } });
  await prisma.staffUser.deleteMany({ where: { id: { in: ids.staff } } });
  await prisma.tournament.deleteMany({ where: { id: ids.tournament } });
  await prisma.$disconnect();
});

test("permissions: the assigned scorer may score but not confirm; the referee may confirm; others neither", async () => {
  assert.equal(await can(scorer, "matches.score", { matchId: semiId }), true);
  assert.equal(await can(scorer, "results.approve", { matchId: semiId }), false);
  assert.equal(await can(referee, "results.approve", { matchId: semiId }), true);
  assert.equal(await can(scorer, "matches.score", { matchId: finalId }), false, "not assigned to the final");
  assert.equal(await can(scorer, "tournaments.update", { tournamentId: ids.tournament }), false);
  assert.equal(await can(scorer, "participants.documents.view", { tournamentId: ids.tournament }), false);
});

test("offline replay is idempotent; a second device is refused; nothing is double-counted", async () => {
  // Part 9: scoring starts only once the match is running.
  await assert.rejects(syncScoreEvents(semiId, "deviceAAAA01", [pt("HOME")], scorer).then((r) => { if (r.conflicts[0]?.kind === "NOT_IN_PROGRESS") throw new ApiError(409, r.conflicts[0].reason); }), (e: unknown) => e instanceof ApiError && e.status === 409);
  const { moveOp, startMatch } = await import("../../src/lib/match-ops");
  await moveOp(semiId, "CHECK_IN_OPEN", referee);
  await moveOp(semiId, "READY", referee);
  await startMatch(semiId, referee);
  const batch = [pt("HOME"), pt("HOME"), pt("AWAY")];
  const r1 = await syncScoreEvents(semiId, "deviceAAAA01", batch, scorer);
  assert.equal(r1.accepted.length, 3);
  // The phone lost the response and sends the same batch again (plus one new point).
  const r2 = await syncScoreEvents(semiId, "deviceAAAA01", [...batch, pt("HOME")], scorer);
  assert.deepEqual([r2.accepted.length, r2.duplicates.length, r2.conflicts.length], [1, 3, 0]);
  assert.equal(r2.state.parts[0].home, 3);
  // Another phone tries to score the same match.
  const r3 = await syncScoreEvents(semiId, "deviceBBBB02", [pt("AWAY")], scorer);
  assert.equal(r3.conflicts.length, 1);
  assert.equal(r3.conflicts[0].kind, "NOT_PRIMARY");
  assert.equal(await prisma.syncConflict.count({ where: { matchId: semiId, status: "OPEN" } }), 2, "the refused events are kept for review (including the rejected first attempt)");
  assert.equal(r3.state.parts[0].away, 1, "the other device's point is not counted");
  // Same id, different content → conflict, original kept.
  const tampered = { ...batch[0], side: "AWAY" as const };
  const r4 = await syncScoreEvents(semiId, "deviceAAAA01", [tampered], scorer);
  assert.equal(r4.conflicts.length, 1);
  const batches = await prisma.syncBatch.count({ where: { matchId: semiId } });
  assert.equal(batches, 5, "every upload is recorded");
});

test("undo is a reversal row; submit needs a decided match; result waits for the referee", async () => {
  const last = await prisma.scoreEvent.findFirst({ where: { matchId: semiId, deviceId: "deviceAAAA01" }, orderBy: { seq: "desc" } });
  await syncScoreEvents(semiId, "deviceAAAA01", [pt("HOME", { kind: "NOTE", side: null, reversesId: last!.clientId })], scorer);
  let { state } = await stateOf(semiId);
  assert.equal(state.parts[0].home, 2, "reversed point no longer counts");
  assert.ok(await prisma.scoreEvent.findUnique({ where: { clientId: last!.clientId } }), "original event still stored");
  await assert.rejects(submitResult(semiId, null, scorer, null), (e: unknown) => e instanceof ApiError && e.status === 409);
  await syncScoreEvents(semiId, "deviceAAAA01", [pt("HOME"), pt("HOME"), pt("HOME")], scorer); // 5–1, set to 5 → decided
  ({ state } = await stateOf(semiId));
  assert.equal(state.finished, true);
  await submitResult(semiId, "Clean match", scorer, null);
  let semi = await prisma.match.findUniqueOrThrow({ where: { id: semiId } });
  assert.equal(semi.resultStatus, "PENDING_CONFIRMATION");
  let fin = await prisma.match.findUniqueOrThrow({ where: { id: finalId } });
  assert.equal(fin.homeStudentId, null, "winner doesn't advance before confirmation");
  const ms = await matchesFor(ids.event!);
  assert.equal(standings(ms, 3, 1).find((r) => r.studentId === ids.students[0])?.p ?? 0, 0, "unconfirmed results don't count in standings");
  await confirmResult(semiId, referee, null);
  semi = await prisma.match.findUniqueOrThrow({ where: { id: semiId } });
  fin = await prisma.match.findUniqueOrThrow({ where: { id: finalId } });
  assert.equal(semi.resultStatus, "CONFIRMED");
  assert.equal(fin.homeStudentId, ids.students[0], "winner advanced to the final");
});

test("a dispute hides the result until resolved; rejecting it confirms the result again", async () => {
  await raiseDispute(semiId, "Bina's coach", "Line call on match point was wrong", referee, null);
  let semi = await prisma.match.findUniqueOrThrow({ where: { id: semiId } });
  assert.equal(semi.resultStatus, "DISPUTED");
  const ms = await matchesFor(ids.event!);
  assert.equal(standings(ms, 3, 1).find((r) => r.studentId === ids.students[0])?.p ?? 0, 0, "disputed result not counted");
  await assert.rejects(confirmResult(semiId, referee, null), (e: unknown) => e instanceof ApiError && e.status === 409);
  const d = await prisma.dispute.findFirstOrThrow({ where: { matchId: semiId } });
  // The official who lodged the protest can't decide it; someone else does.
  await assert.rejects(resolveDispute(d.id, "REJECTED", "Video shows the shuttle was in", referee, null), (e: unknown) => e instanceof ApiError && e.status === 403);
  await resolveDispute(d.id, "REJECTED", "Video shows the shuttle was in", scorer, null);
  semi = await prisma.match.findUniqueOrThrow({ where: { id: semiId } });
  assert.equal(semi.resultStatus, "CONFIRMED");
});

test("handing scoring to another device is recorded and lets that device score", async () => {
  await setPrimaryDevice(finalId, "deviceCCCC03", "Scorer's phone battery died", scorer, null);
  const m = await prisma.match.findUniqueOrThrow({ where: { id: finalId } });
  assert.equal(m.primaryDeviceId, "deviceCCCC03");
  await assert.rejects(setPrimaryDevice(finalId, null, "no", scorer, null), (e: unknown) => e instanceof ApiError && e.status === 400);
});

test("legacy +1/−1 taps keep their score under the sport engine", () => {
  const row = (id: string, side: string, delta: number) => ({ clientId: id, kind: "POINT", side, delta, note: null, reversesId: null });
  const rows = [row("a", "HOME", 1), row("b", "AWAY", 1), row("c", "HOME", 1), row("d", "HOME", -1), row("e", "HOME", 1)];
  const s = replay(rulesFor("football"), toEngineEvents(rows, "PERIODS"));
  assert.deepEqual([s.home, s.away], [2, 1]);
});

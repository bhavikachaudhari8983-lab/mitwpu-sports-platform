// Part 9 — match operations & live scoring against a real database: officials (assignment, confirmation, replacement
// history, match-scoped permissions), check-in with eligibility flags and exceptions, versioned team sheets against
// the approved squad, readiness and the state machine, live scoring with operation events from an "offline" device,
// substitutions and incidents, pause / suspend / reschedule / resume without losing events, results with independent
// approval, corrections, finalisation and formal corrections, walkovers and abandonment, knockout progression,
// protests, multi-device conflicts and their resolution, unsupported sports, public live data, notifications, upgrade.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../../src/lib/prisma";
import { ApiError } from "../../src/lib/api";
import type { Actor } from "../../src/lib/audit";
import { can } from "../../src/lib/permissions";
import {
  assignOfficial, decideException, endAssignment, markReady, matchReadiness, moveOp, onField, openCheckIn, recordCheckin, recordIncident, requestException,
  respondAssignment, reviewTeamSheet, startMatch, submitTeamSheet, suspendMatch, type SheetInput,
} from "../../src/lib/match-ops";
import { approveResult, decideCorrection, finalizeResult, raiseDispute, rejectResult, requestCorrection, submitResult, submitSpecialResult, updateDispute, answerDispute } from "../../src/lib/match-results";
import { resolveConflict, stateOf, syncScoreEvents, type IncomingEvent } from "../../src/lib/live-scoring";
import { scheduleMatch } from "../../src/lib/match-management";
import { matchesFor, standings } from "../../src/lib/competition";
import { publicLiveMatches } from "../../src/lib/public-live";
import { upgradeMatchOps } from "../../src/lib/upgrade";

const tag = `p9${Date.now().toString(36)}`;
const rejects = (p: Promise<unknown>, status: number, msg?: RegExp) => assert.rejects(p, (e: unknown) => e instanceof ApiError && e.status === status && (!msg || msg.test(e.message)));
type SA = Actor & { type: "STAFF" };
const ids = { tournaments: [] as string[], students: [] as string[], staff: [] as string[], sports: [] as string[], institutions: [] as string[] };
const S: Record<string, string> = {};
const P: Record<string, string[]> = {};
let admin: SA, tadmin: SA, org: SA, referee: SA, scorer: SA, scorer2: SA, outsider: SA, mgrA: SA, mgrX: SA;

let seq = 0;
const ev = (kind: string, side: "HOME" | "AWAY" | null = null, extra: Partial<IncomingEvent> = {}): IncomingEvent => ({ id: `${tag}-${++seq}`, seq, kind, side, at: new Date(Date.now() + seq * 10).toISOString(), ...extra });
async function mkStaff(role: string, name: string) {
  const u = await prisma.staffUser.create({ data: { email: `${name.toLowerCase().replace(/\W/g, "")}-${tag}@t.example`, name: `${name} ${tag}`, passwordHash: "x", role } });
  ids.staff.push(u.id);
  return { type: "STAFF" as const, id: u.id, name: u.name, role: role as never };
}
async function mkStudent(name: string, status = "APPROVED") {
  const s = await prisma.student.create({ data: { studentType: "OUTSIDE_INDIAN", status, fullName: `${name} ${tag}`, gender: "MALE", universityName: "Test U", sportsId: `P9-${tag.slice(-5)}-${ids.students.length}`.toUpperCase() } });
  ids.students.push(s.id);
  return s.id;
}
const reload = (id: string) => prisma.match.findUniqueOrThrow({ where: { id } });
const sheet = (team: "A" | "B", starters: number[], subs: number[], captain?: number): SheetInput => ({ players: [...starters.map((i, n) => ({ studentId: P[team][i], role: "STARTER" as const, shirt: n + 1 })), ...subs.map((i, n) => ({ studentId: P[team][i], role: "SUBSTITUTE" as const, shirt: 20 + n }))], captainId: captain != null ? P[team][captain] : null });

before(async () => {
  admin = await mkStaff("ADMIN", "Admin"); tadmin = await mkStaff("MEDICAL", "TAdmin"); org = await mkStaff("MEDICAL", "Organiser");
  referee = await mkStaff("OFFICIAL", "Referee"); scorer = await mkStaff("OFFICIAL", "Scorer"); scorer2 = await mkStaff("OFFICIAL", "Scorer two"); outsider = await mkStaff("OFFICIAL", "Outsider");
  mgrA = await mkStaff("TEAM_MANAGER", "Manager A"); mgrX = await mkStaff("TEAM_MANAGER", "Manager X");
  const t = await prisma.tournament.create({ data: { name: `P9 Cup ${tag}`, slug: `p9-cup-${tag}`, season: "2026-27", status: "TOURNAMENT_IN_PROGRESS", scope: "INTER_UNIVERSITY", visibility: "PUBLIC" } });
  ids.tournaments.push(t.id); S.T = t.id;
  for (const [s, role] of [[tadmin, "TOURNAMENT_ADMIN"], [org, "ORGANIZER"]] as const) await prisma.roleAssignment.create({ data: { staffId: s.id, role, scopeType: "TOURNAMENT", scopeId: t.id, tournamentId: t.id, assignedById: admin.id } });
  const football = await prisma.sport.create({ data: { name: `Football ${tag}`, slug: `football-${tag}`, isTeam: true } });
  const badminton = await prisma.sport.create({ data: { name: `Badminton ${tag}`, slug: `badminton-${tag}` } });
  const kho = await prisma.sport.create({ data: { name: `Kho-kho ${tag}`, slug: `khokho-${tag}`, isTeam: true } });
  ids.sports.push(football.id, badminton.id, kho.id);
  S.ev = (await prisma.event.create({ data: { sportId: football.id, tournamentId: t.id, name: "Men 3-a-side", gender: "MALE", format: "LEAGUE", breakMinutes: 0, rules: JSON.stringify({ playersOnField: 3, squadMax: 5, substitutes: 2, periods: 2, periodMinutes: 10 }) } })).id;
  S.ko = (await prisma.event.create({ data: { sportId: badminton.id, tournamentId: t.id, name: "Singles", gender: "MALE", format: "KNOCKOUT", rules: JSON.stringify({ bestOf: 1, pointsPerSet: 3, winBy: 1, cap: null }) } })).id;
  S.kho = (await prisma.event.create({ data: { sportId: kho.id, tournamentId: t.id, name: "Kho-kho", gender: "MALE", format: "LEAGUE" } })).id;
  for (const team of ["A", "B"] as const) {
    P[team] = [];
    for (let i = 0; i < 5; i++) P[team].push(await mkStudent(`${team}${i}`));
    const tm = await prisma.team.create({ data: { eventId: S.ev, tournamentId: t.id, name: `Team ${team} ${tag}`, shortName: `T${team}`, squadStatus: "APPROVED", managerId: team === "A" ? mgrA.id : null } });
    S[team] = tm.id;
    for (const sid of P[team]) await prisma.teamMember.create({ data: { teamId: tm.id, studentId: sid } });
  }
  P.extra = [await mkStudent("NotInSquad")];
  S.m = (await prisma.match.create({ data: { eventId: S.ev, round: 1, roundLabel: "Matchday 1", slot: 1, matchNumber: 1, homeTeamId: S.A, awayTeamId: S.B, publishedAt: new Date(), scheduledAt: new Date(Date.now() + 30 * 60_000) } })).id;
  S.other = (await prisma.match.create({ data: { eventId: S.ev, round: 2, roundLabel: "Matchday 2", slot: 1, matchNumber: 2, homeTeamId: S.B, awayTeamId: S.A, publishedAt: new Date() } })).id;
  // Knockout: semi → final.
  P.ko = [await mkStudent("K1"), await mkStudent("K2"), await mkStudent("K3")];
  for (const sid of P.ko) await prisma.registration.create({ data: { studentId: sid, eventId: S.ko, status: "APPROVED" } });
  S.final = (await prisma.match.create({ data: { eventId: S.ko, round: 2, roundLabel: "Final", slot: 1, matchNumber: 2, awayStudentId: P.ko[2], publishedAt: new Date() } })).id;
  S.semi = (await prisma.match.create({ data: { eventId: S.ko, round: 1, roundLabel: "Semi-final", slot: 1, matchNumber: 1, homeStudentId: P.ko[0], awayStudentId: P.ko[1], nextMatchId: S.final, nextSide: "HOME", publishedAt: new Date(), scheduledAt: new Date(Date.now() + 10 * 60_000) } })).id;
  S.khoMatch = (await prisma.match.create({ data: { eventId: S.kho, round: 1, roundLabel: "Matchday 1", slot: 1, homeTeamId: S.A, awayTeamId: S.B, publishedAt: new Date() } })).id;
});

after(async () => {
  const evs = (await prisma.event.findMany({ where: { tournamentId: { in: ids.tournaments } }, select: { id: true } })).map((e) => e.id);
  const ms = (await prisma.match.findMany({ where: { eventId: { in: evs } }, select: { id: true } })).map((m) => m.id);
  await prisma.notification.deleteMany({ where: { studentId: { in: ids.students } } });
  await prisma.staffNotification.deleteMany({ where: { staffId: { in: ids.staff } } });
  for (const t of ["scoreEvent", "syncBatch", "syncConflict", "matchResult", "resultCorrection", "matchStatusChange", "matchIncident", "matchSubstitution", "dispute", "attendance", "matchOfficial", "scheduleChange"] as const) await (prisma[t] as unknown as { deleteMany: (a: unknown) => Promise<unknown> }).deleteMany({ where: { matchId: { in: ms } } });
  await prisma.matchTeamSheetPlayer.deleteMany({ where: { sheet: { matchId: { in: ms } } } });
  await prisma.matchTeamSheet.deleteMany({ where: { matchId: { in: ms } } });
  await prisma.match.deleteMany({ where: { id: { in: ms } } });
  await prisma.verificationCase.deleteMany({ where: { tournamentId: { in: ids.tournaments } } });
  await prisma.registration.deleteMany({ where: { eventId: { in: evs } } });
  await prisma.teamMember.deleteMany({ where: { team: { eventId: { in: evs } } } });
  await prisma.team.deleteMany({ where: { eventId: { in: evs } } });
  await prisma.event.deleteMany({ where: { id: { in: evs } } });
  await prisma.tournamentSettings.deleteMany({ where: { tournamentId: { in: ids.tournaments } } });
  await prisma.roleAssignment.deleteMany({ where: { staffId: { in: ids.staff } } });
  await prisma.scoringDevice.deleteMany({ where: { staffId: { in: ids.staff } } });
  await prisma.tournament.deleteMany({ where: { id: { in: ids.tournaments } } }).catch(() => {});
  await prisma.student.deleteMany({ where: { id: { in: ids.students } } }).catch(() => {});
  await prisma.sport.deleteMany({ where: { id: { in: ids.sports } } }).catch(() => {});
});

test("state machine: only listed moves; every change has a history row", async () => {
  await rejects(moveOp(S.other, "IN_PROGRESS", org), 409, /can't become in progress/);
  await rejects(startMatch(S.other, org), 409, /Open check-in/);
  await moveOp(S.other, "POSTPONED", org, { reason: "Ground unavailable" });
  assert.equal((await reload(S.other)).status, "POSTPONED", "legacy status kept in step");
  await moveOp(S.other, "SCHEDULED", org, { reason: "New date found" });
  const h = await prisma.matchStatusChange.findMany({ where: { matchId: S.other }, orderBy: { createdAt: "asc" } });
  assert.deepEqual(h.map((x) => x.toStatus), ["POSTPONED", "SCHEDULED"]);
  assert.equal(h[0].reason, "Ground unavailable");
});

test("officials: duty must suit the sport; confirm / decline; replacement keeps history; permissions follow active assignments", async () => {
  await rejects(assignOfficial(S.m, "LINE_JUDGE", scorer.id, null, org, null), 400, /isn't a duty used/);
  await rejects(assignOfficial(S.m, "REFEREE", mgrA.id, null, org, null), 400, /Only officials/);
  const ref = await assignOfficial(S.m, "REFEREE", referee.id, null, org, null);
  const sc = await assignOfficial(S.m, "SCOREKEEPER", outsider.id, null, org, null);
  await rejects(respondAssignment(ref.id, true, null, scorer, null), 403);
  await respondAssignment(ref.id, true, null, referee, null);
  await rejects(respondAssignment(sc.id, false, null, outsider, null), 400);
  assert.equal(await can(outsider, "matches.score", { matchId: S.m }), true);
  await endAssignment(sc.id, scorer.id, "Unwell on match day", org, null);
  assert.equal(await can(outsider, "matches.score", { matchId: S.m }), false, "replaced official loses the match");
  assert.equal(await can(scorer, "matches.score", { matchId: S.m }), true);
  assert.equal(await can(scorer, "matches.score", { matchId: S.other }), false, "not another match");
  assert.equal(await can(scorer, "results.approve", { matchId: S.m }), false, "a scorer doesn't approve");
  assert.equal(await can(referee, "results.approve", { matchId: S.m }), true);
  assert.equal(await can(org, "results.approve", { matchId: S.m }), true, "organisers run every match of their tournament");
  const rows = await prisma.matchOfficial.findMany({ where: { matchId: S.m } });
  assert.equal(rows.find((r) => r.staffId === outsider.id)?.status, "REPLACED");
  assert.equal(rows.find((r) => r.staffId === outsider.id)?.endReason, "Unwell on match day");
});

test("check-in, eligibility flags, exceptions, team sheets against the approved squad, readiness", async () => {
  await openCheckIn(S.m, org, { organiser: true });
  assert.equal((await reload(S.m)).opStatus, "AWAITING_TEAM_SHEETS");
  // Sheets: squad players only, the sport's numbers, unique shirts.
  await rejects(submitTeamSheet(S.m, S.A, { players: [...sheet("A", [0, 1], []).players, { studentId: P.extra[0], role: "STARTER", shirt: 9 }] }, mgrA, null), 400, /approved squad/);
  await rejects(submitTeamSheet(S.m, S.A, sheet("A", [0, 1], [3]), mgrA, null), 400, /starts with 3/);
  await rejects(submitTeamSheet(S.m, S.A, sheet("A", [0, 1, 2], [3, 4, 0]), mgrA, null), 400, /listed twice/);
  // A player who became ineligible is flagged — on the sheet and at check-in — until an exception is approved.
  await prisma.verificationCase.create({ data: { tournamentId: S.T, studentId: P.A[4], eligibility: "INELIGIBLE", status: "VERIFIED", reasons: "[]" } });
  await rejects(submitTeamSheet(S.m, S.A, sheet("A", [0, 1, 2], [3, 4], 0), mgrA, null), 400, /Not eligible/);
  const flagged = await recordCheckin(S.m, { type: "STUDENT", id: P.A[4] }, "PRESENT", null, referee, null);
  assert.equal(flagged.row.status, "NOT_ELIGIBLE");
  await requestException(S.m, P.A[4], "Verification document accepted by the federation by email", referee, null);
  await rejects(decideException(S.m, P.A[4], true, "OK by me", referee, null), 403, /asked/);
  await decideException(S.m, P.A[4], true, "Federation email checked", tadmin, null);
  const v1 = await submitTeamSheet(S.m, S.A, sheet("A", [0, 1, 2], [3, 4], 0), mgrA, null);
  const v2 = await submitTeamSheet(S.m, S.A, sheet("A", [0, 1, 3], [2, 4], 0), mgrA, null);
  assert.equal((await prisma.matchTeamSheet.findUniqueOrThrow({ where: { id: v1.id } })).status, "SUPERSEDED", "earlier version kept");
  await rejects(reviewTeamSheet(v2.id, false, null, referee, null), 400);
  await reviewTeamSheet(v2.id, true, null, referee, null);
  const b = await submitTeamSheet(S.m, S.B, sheet("B", [0, 1, 2], [3, 4], 1), referee, null);
  await reviewTeamSheet(b.id, true, null, referee, null);
  let r = await matchReadiness(S.m);
  assert.ok(!r.ready && r.items.some((i) => i.key === "arrived-Home" && !i.ok));
  await rejects(markReady(S.m, referee), 409, /checked in/);
  await recordCheckin(S.m, { type: "TEAM", id: S.A }, "PRESENT", null, referee, null);
  await recordCheckin(S.m, { type: "TEAM", id: S.B }, "LATE", "Bus delayed", referee, null);
  r = await matchReadiness(S.m);
  assert.ok(r.ready, JSON.stringify(r.items.filter((i) => !i.ok)));
  await markReady(S.m, referee);
  assert.equal((await reload(S.m)).opStatus, "READY");
});

test("an offline device starts, scores, substitutes, records incidents and pauses; the server validates every event", async () => {
  const dev = `devA${tag}`.slice(0, 20);
  const batch = [
    ev("MATCH_START"), ev("CLOCK_START"), ev("SCORE", "HOME", { value: 1, studentId: P.A[0] }),
    ev("SCORE", "AWAY", { value: 1, studentId: P.extra[0] }), // not on the sheet → held
    ev("SUBSTITUTION", "HOME", { detail: JSON.stringify({ out: P.A[1], in: P.A[2] }) }),
    ev("SUBSTITUTION", "HOME", { detail: JSON.stringify({ out: P.A[0], in: P.extra[0] }) }), // not on the sheet
    ev("CARD", "AWAY", { detail: "YELLOW", studentId: P.B[0] }),
    ev("INCIDENT", "HOME", { studentId: P.A[3], detail: JSON.stringify({ type: "INJURY", description: "Twisted ankle, treated", sensitive: true }) }),
    ev("INTERRUPTION", null, { detail: "Weather" }),
    ev("SCORE", "AWAY", { value: 1 }), // while paused → held
    ev("RESUME"),
  ];
  const r = await syncScoreEvents(S.m, dev, batch, scorer);
  assert.equal(r.opStatus, "IN_PROGRESS");
  assert.deepEqual(r.conflicts.map((c) => c.kind).sort(), ["INVALID_PLAYER", "NOT_IN_PROGRESS", "SUBSTITUTION_RULE"]);
  assert.equal(r.state.home, 1); assert.equal(r.state.away, 0);
  // Replay of the same batch (lost response): nothing doubles, held events stay held.
  const again = await syncScoreEvents(S.m, dev, batch, scorer);
  assert.equal(again.accepted.length, 0);
  assert.equal((await stateOf(S.m)).state.home, 1);
  assert.equal(await prisma.syncConflict.count({ where: { matchId: S.m } }), 3);
  const subs = await prisma.matchSubstitution.findMany({ where: { matchId: S.m } });
  assert.equal(subs.length, 1);
  assert.ok((await onField(S.m, S.A)).field.has(P.A[2]));
  const inc = await prisma.matchIncident.findMany({ where: { matchId: S.m } });
  assert.deepEqual(inc.map((i) => i.type).sort(), ["INJURY", "YELLOW_CARD"]);
  assert.ok(inc.find((i) => i.type === "INJURY")!.sensitive);
  const hist = (await prisma.matchStatusChange.findMany({ where: { matchId: S.m, source: "SYNC" } })).map((h) => h.toStatus);
  assert.deepEqual(hist, ["IN_PROGRESS", "PAUSED", "IN_PROGRESS"]);
  // Substitution rules: a player who came off can't return (football), limit of 2.
  const r2 = await syncScoreEvents(S.m, dev, [ev("SUBSTITUTION", "HOME", { detail: JSON.stringify({ out: P.A[2], in: P.A[1] }) })], scorer);
  assert.match(r2.conflicts[0].reason, /can't return/);
  await syncScoreEvents(S.m, dev, [ev("SUBSTITUTION", "HOME", { detail: JSON.stringify({ out: P.A[3], in: P.A[4] }) })], scorer);
  const r3 = await syncScoreEvents(S.m, dev, [ev("SUBSTITUTION", "HOME", { detail: JSON.stringify({ out: P.A[0], in: P.A[1] }) })], scorer);
  assert.ok(r3.conflicts.length === 1, "third substitution refused");
  // Undo of a substitution marks it reversed (kept), and the period end gives a period break.
  const sub = await prisma.matchSubstitution.findFirstOrThrow({ where: { matchId: S.m, inStudentId: P.A[4] } });
  await syncScoreEvents(S.m, dev, [ev("NOTE", null, { reversesId: sub.clientEventId, reason: "Wrong player" })], scorer);
  assert.ok((await prisma.matchSubstitution.findUniqueOrThrow({ where: { id: sub.id } })).reversedAt);
  const pe = await syncScoreEvents(S.m, dev, [ev("PERIOD_END")], scorer);
  assert.equal(pe.opStatus, "PERIOD_BREAK");
  const next = await syncScoreEvents(S.m, dev, [ev("CLOCK_START"), ev("SCORE", "AWAY", { value: 1, studentId: P.B[1] })], scorer);
  assert.equal(next.opStatus, "IN_PROGRESS");
  assert.equal(next.state.away, 1);
  // A second device in primary-device mode is held for review, never counted.
  const other = await syncScoreEvents(S.m, `devB${tag}`.slice(0, 20), [ev("SCORE", "AWAY", { value: 1 })], scorer2);
  assert.equal(other.conflicts[0].kind, "NOT_PRIMARY");
  assert.equal(other.state.away, 1);
});

test("conflict review: an authorised person accepts a held event (applied) or rejects it (kept)", async () => {
  const held = await prisma.syncConflict.findFirstOrThrow({ where: { matchId: S.m, kind: "NOT_PRIMARY" } });
  await rejects(resolveConflict(held.id, true, "no", org, null), 400);
  await resolveConflict(held.id, true, "Second scorer's goal confirmed with the referee", org, null);
  assert.equal((await stateOf(S.m)).state.away, 2);
  const bad = await prisma.syncConflict.findFirstOrThrow({ where: { matchId: S.m, kind: "INVALID_PLAYER" } });
  await resolveConflict(bad.id, false, "Player not on the sheet", org, null);
  assert.equal((await prisma.syncConflict.findUniqueOrThrow({ where: { id: bad.id } })).status, "REJECTED");
  await rejects(resolveConflict(bad.id, true, "changed mind", org, null), 409);
});

test("suspension keeps every event; Part 8 rescheduling; restart continues the score", async () => {
  await suspendMatch(S.m, "Floodlight failure, can't continue tonight", true, referee);
  let m = await reload(S.m);
  assert.equal(m.opStatus, "POSTPONED"); assert.equal(m.status, "POSTPONED");
  const before = (await stateOf(S.m)).state;
  await scheduleMatch(S.m, { scheduledAt: new Date(Date.now() + 86_400_000), courtId: null, durationMin: 60, reason: "Resumes tomorrow" }, org, null);
  m = await reload(S.m);
  assert.equal(m.opStatus, "SCHEDULED");
  await openCheckIn(S.m, org, { organiser: true });
  await recordCheckin(S.m, { type: "TEAM", id: S.A }, "PRESENT", null, referee, null);
  await recordCheckin(S.m, { type: "TEAM", id: S.B }, "PRESENT", null, referee, null);
  await markReady(S.m, referee);
  await startMatch(S.m, referee);
  const after = (await stateOf(S.m)).state;
  assert.deepEqual([after.home, after.away], [before.home, before.away], "score carried over");
});

test("results: draw allowed in a league; independent approval; correction required; finalise; formal correction", async () => {
  const dev = `devA${tag}`.slice(0, 20);
  await syncScoreEvents(S.m, dev, [ev("SCORE", "HOME", { value: 1 }), ev("PERIOD_END")], scorer); // 2–2 after both periods → draw
  assert.equal((await stateOf(S.m)).state.winner, "DRAW");
  const r = await submitResult(S.m, "Fair game", scorer, null);
  assert.equal(r.resultType, "DRAW");
  assert.equal((await reload(S.m)).opStatus, "RESULT_PENDING_REVIEW");
  await rejectResult(S.m, "CORRECTION_REQUIRED", "Home's second goal was offside per the referee report", referee, null);
  assert.equal((await reload(S.m)).opStatus, "COMPLETED");
  // Correcting events need a reason.
  const lastHome = await prisma.scoreEvent.findFirstOrThrow({ where: { matchId: S.m, kind: "SCORE", side: "HOME", reversesId: null }, orderBy: { createdAt: "desc" } });
  const noReason = await syncScoreEvents(S.m, dev, [ev("NOTE", null, { reversesId: lastHome.clientId })], scorer);
  assert.equal(noReason.conflicts[0].kind, "MATCH_CLOSED");
  await syncScoreEvents(S.m, dev, [ev("NOTE", null, { reversesId: lastHome.clientId, reason: "Offside per referee" })], scorer);
  const r2 = await submitResult(S.m, null, scorer, null);
  assert.equal(r2.version, 2);
  assert.equal(r2.winner, "AWAY");
  await rejects(approveResult(S.m, null, scorer, null), 403, /someone other/);
  await approveResult(S.m, null, referee, null);
  let m = await reload(S.m);
  assert.equal(m.opStatus, "RESULT_APPROVED"); assert.equal(m.resultStatus, "CORRECTED", "an approved result after a sent-back version is marked corrected");
  const table = standings(await matchesFor(S.ev), 3, 1);
  assert.equal(table.find((x) => x.teamId === S.B)?.pts, 3);
  await finalizeResult(S.m, tadmin, null);
  m = await reload(S.m);
  assert.equal(m.resultStatus, "FINALIZED");
  // After finalisation: no scoring; only a formal correction, decided by someone else.
  const closed = await syncScoreEvents(S.m, dev, [ev("SCORE", "HOME", { value: 1, reason: "late" })], scorer);
  assert.equal(closed.conflicts[0].kind, "MATCH_CLOSED");
  const awayGoal = await prisma.scoreEvent.findFirstOrThrow({ where: { matchId: S.m, kind: "SCORE", side: "AWAY", reversesId: null }, orderBy: { createdAt: "desc" } });
  const c = await requestCorrection(S.m, "Video review: the last away goal crossed the line after the whistle", { reverseEventIds: [awayGoal.clientId] }, referee, null);
  await rejects(decideCorrection(c.id, true, "Agree", referee, null), 403);
  await decideCorrection(c.id, true, "Video reviewed by the jury", tadmin, null);
  m = await reload(S.m);
  assert.equal(m.winner, "DRAW"); assert.equal(m.resultStatus, "CORRECTED"); assert.equal(m.opStatus, "RESULT_APPROVED");
  assert.ok(await prisma.scoreEvent.findUnique({ where: { clientId: awayGoal.clientId } }), "original event kept");
  assert.equal((await prisma.matchResult.findMany({ where: { matchId: S.m } })).length, 3);
});

test("knockout: approval advances the winner; a draw or abandonment can't be approved; walkover needs approval", async () => {
  const dev = `devK${tag}`.slice(0, 20);
  await assignOfficial(S.semi, "SCOREKEEPER", scorer.id, null, org, null);
  await moveOp(S.semi, "CHECK_IN_OPEN", org); await moveOp(S.semi, "READY", org);
  await syncScoreEvents(S.semi, dev, [ev("MATCH_START"), ev("POINT", "HOME"), ev("POINT", "HOME")], scorer);
  // MATCH_END before it's decided is held; the match keeps going.
  const early = await syncScoreEvents(S.semi, dev, [ev("MATCH_END")], scorer);
  assert.equal(early.conflicts.length, 1);
  assert.equal((await reload(S.semi)).opStatus, "IN_PROGRESS");
  await syncScoreEvents(S.semi, dev, [ev("POINT", "HOME"), ev("MATCH_END", null, { detail: "Clean match" })], scorer);
  assert.equal((await reload(S.semi)).opStatus, "RESULT_PENDING_REVIEW", "ending the match on the device submitted the result");
  assert.equal((await reload(S.final)).homeStudentId, null, "not advanced before approval");
  await approveResult(S.semi, null, referee, null);
  assert.equal((await reload(S.final)).homeStudentId, P.ko[0], "advanced after approval");
  // The final: a walkover goes to review like any result.
  await submitSpecialResult(S.final, "WALKOVER", "AWAY", "Home player withdrew injured before the final", org, null);
  assert.equal((await reload(S.final)).opStatus, "RESULT_PENDING_REVIEW");
  await rejects(approveResult(S.final, null, org, null), 403);
  await approveResult(S.final, null, referee, null);
  const f = await reload(S.final);
  assert.equal(f.status, "WALKOVER"); assert.equal(f.winner, "AWAY");
});

test("protests: only participants' representatives; window; information request; acceptance sends the result back", async () => {
  await rejects(raiseDispute(S.m, { type: "TEAM", teamId: S.A, staff: mgrX }, { reason: "Not my team" }, null), 403);
  await rejects(raiseDispute(S.m, { type: "STUDENT", studentId: P.extra[0], name: "x" }, { reason: "Not in it" }, null), 404);
  const d = await raiseDispute(S.m, { type: "TEAM", teamId: S.A, staff: mgrA }, { reason: "Offside decision", description: "The goal at 8' was offside" }, null);
  assert.equal((await reload(S.m)).opStatus, "DISPUTED");
  assert.equal(standings(await matchesFor(S.ev), 3, 1).find((x) => x.teamId === S.A)?.p ?? 0, 0, "disputed results don't count");
  await updateDispute(d.id, "INFO_REQUIRED", { note: "Send the video clip timestamp" }, tadmin, null);
  await rejects(answerDispute(d.id, { type: "TEAM", teamId: S.B, staff: mgrX }, "x", null), 403);
  await answerDispute(d.id, { type: "TEAM", teamId: S.A, staff: mgrA }, "Clip at 08:12 on the venue camera", null);
  await updateDispute(d.id, "ACCEPTED", { note: "Video shows offside; correction needed" }, tadmin, null);
  const m = await reload(S.m);
  assert.equal(m.opStatus, "RESULT_PENDING_REVIEW");
  assert.equal(m.resultStatus, "UNDER_REVIEW", "the protest changed nothing in the score by itself");
});

test("an athlete in the match can protest from their own account and sees only their own protests", async () => {
  const { participantMatch } = await import("../../src/lib/match-views");
  const d = await raiseDispute(S.m, { type: "STUDENT", studentId: P.A[0], name: "A0" }, { reason: "Second goal came after the final whistle", description: "" }, null);
  const mine = await participantMatch(S.m, { type: "STUDENT", id: P.A[0] }, []);
  assert.ok(mine.disputes.some((x) => x.id === d.id));
  assert.ok(!mine.disputes.some((x) => x.reason === "Offside decision"), "the team manager's protest isn't listed for the athlete");
  const other = await participantMatch(S.m, { type: "STUDENT", id: P.B[0] }, []);
  assert.equal(other.disputes.length, 0);
  await updateDispute(d.id, "REJECTED", { note: "Timing confirmed by the match clock" }, tadmin, null);
});

test("multi-device mode: several scorers' devices, possible duplicates held, accepted on review", async () => {
  await prisma.tournamentSettings.upsert({ where: { tournamentId: S.T }, create: { tournamentId: S.T, matchOps: JSON.stringify({ scoringMode: "MULTI_DEVICE" }) }, update: { matchOps: JSON.stringify({ scoringMode: "MULTI_DEVICE" }) } });
  await assignOfficial(S.other, "REFEREE", referee.id, null, org, null);
  await assignOfficial(S.other, "SCOREKEEPER", scorer.id, null, org, null);
  await moveOp(S.other, "CHECK_IN_OPEN", org); await moveOp(S.other, "READY", org);
  const t0 = Date.now();
  const a = await syncScoreEvents(S.other, `devM1${tag}`.slice(0, 20), [{ ...ev("MATCH_START"), at: new Date(t0).toISOString() }, { ...ev("SCORE", "HOME", { value: 1 }), at: new Date(t0 + 1000).toISOString() }], scorer);
  assert.equal(a.state.home, 1);
  const b = await syncScoreEvents(S.other, `devM2${tag}`.slice(0, 20), [{ ...ev("SCORE", "HOME", { value: 1 }), at: new Date(t0 + 3000).toISOString() }, { ...ev("SCORE", "AWAY", { value: 1 }), at: new Date(t0 + 60_000).toISOString() }], referee);
  assert.equal(b.conflicts[0].kind, "POSSIBLE_DUPLICATE");
  assert.equal(b.state.home, 1, "the probable duplicate isn't counted");
  assert.equal(b.state.away, 1, "the other device's distinct action is counted");
  const c = await prisma.syncConflict.findFirstOrThrow({ where: { matchId: S.other, kind: "POSSIBLE_DUPLICATE" } });
  await resolveConflict(c.id, true, "Two goals in quick succession, confirmed", org, null);
  assert.equal((await stateOf(S.other)).state.home, 2);
  await prisma.tournamentSettings.update({ where: { tournamentId: S.T }, data: { matchOps: "{}" } });
});

test("unsupported sport: no live scoring, clearly refused; readiness says so", async () => {
  await rejects(syncScoreEvents(S.khoMatch, `devX${tag}`.slice(0, 20), [ev("SCORE", "HOME", { value: 1 })], admin), 409, /isn't available/);
  const r = await matchReadiness(S.khoMatch);
  assert.equal(r.items.find((i) => i.key === "engine")?.ok, false);
});

test("public live feed: published only, public fields only, can be switched off; sensitive incidents never included", async () => {
  await prisma.tournament.update({ where: { id: S.T }, data: { status: "TOURNAMENT_IN_PROGRESS" } });
  const live = await publicLiveMatches({ slug: `p9-cup-${tag}` });
  const one = live.find((x) => x.id === S.other)!;
  assert.ok(one && one.live && one.score === "2–1");
  assert.ok(!("incidents" in one) && !JSON.stringify(live).includes("Twisted ankle"), "no incident text");
  await prisma.match.update({ where: { id: S.khoMatch }, data: { publishedAt: null, scheduledAt: new Date() } });
  assert.ok(!(await publicLiveMatches({ slug: `p9-cup-${tag}` })).some((x) => x.id === S.khoMatch), "unpublished match hidden");
  await prisma.tournamentSettings.update({ where: { tournamentId: S.T }, data: { matchOps: JSON.stringify({ publicLiveScores: false }) } });
  assert.equal((await publicLiveMatches({ slug: `p9-cup-${tag}` })).find((x) => x.id === S.other)?.score, null);
  await prisma.tournamentSettings.update({ where: { tournamentId: S.T }, data: { matchOps: "{}" } });
});

test("notifications: one per person per event (no duplicates)", async () => {
  const before = await prisma.notification.count({ where: { matchId: S.other, dedupeKey: `match:${S.other}:started` } });
  assert.ok(before > 0);
  const { notifyParticipants } = await import("../../src/lib/match-ops");
  await notifyParticipants(S.other, "again", "again", "started");
  assert.equal(await prisma.notification.count({ where: { matchId: S.other, dedupeKey: `match:${S.other}:started` } }), before);
});

test("incident review and the upgrade of older matches", async () => {
  const i = await recordIncident(S.other, { type: "EQUIPMENT", description: "Net post loose, fixed" }, referee, null);
  assert.equal(i.sensitive, false);
  const old = await prisma.match.create({ data: { eventId: S.ev, round: 9, roundLabel: "Old", slot: 9, homeTeamId: S.A, awayTeamId: S.B, status: "COMPLETED", resultStatus: "CONFIRMED", winner: "HOME" } });
  await prisma.dispute.create({ data: { matchId: old.id, raisedBy: "old", reason: "old", status: "OPEN", createdById: admin.id } });
  await upgradeMatchOps();
  assert.equal((await reload(old.id)).opStatus, "RESULT_APPROVED");
  assert.equal((await prisma.dispute.findFirstOrThrow({ where: { matchId: old.id } })).status, "SUBMITTED");
});

test("special results: an abandoned knockout match can't be approved; a disqualification can", async () => {
  const fin = await prisma.match.create({ data: { eventId: S.ko, round: 2, roundLabel: "Final B", slot: 2, publishedAt: new Date() } });
  const sf = await prisma.match.create({ data: { eventId: S.ko, round: 1, roundLabel: "Semi-final B", slot: 2, homeStudentId: P.ko[1], awayStudentId: P.ko[2], nextMatchId: fin.id, nextSide: "HOME", publishedAt: new Date() } });
  await rejects(submitSpecialResult(sf.id, "ABANDONED", null, "Never started because of rain", org, null), 400, /postponed or cancelled/);
  await moveOp(sf.id, "CHECK_IN_OPEN", org); await moveOp(sf.id, "READY", org); await startMatch(sf.id, org);
  await submitSpecialResult(sf.id, "ABANDONED", null, "Abandoned: hall roof leaking, unsafe", org, null);
  await rejects(approveResult(sf.id, null, referee, null), 409, /must produce a winner/);
  await rejectResult(sf.id, "REJECTED", "Replay instead: organiser decision", referee, null);
  await submitSpecialResult(sf.id, "DISQUALIFICATION", "AWAY", "Home player disqualified for misconduct (report attached)", org, null);
  await approveResult(sf.id, null, referee, null);
  assert.equal((await reload(fin.id)).homeStudentId, P.ko[2], "disqualification winner advanced");
  assert.equal((await prisma.matchResult.findMany({ where: { matchId: sf.id } })).map((r) => r.status).sort().join(","), "APPROVED,REJECTED");
});

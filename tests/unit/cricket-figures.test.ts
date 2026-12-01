// Cricket batting and bowling figures: built by the engine from balls that name the striker and bowler (same code on
// the device and the server), undo removes a ball from the figures, and the server checks the striker belongs to the
// batting side and the bowler to the fielding side.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../../src/lib/prisma";
import type { Actor } from "../../src/lib/audit";
import { replay, rulesFor, type ScoreEventInput } from "../../src/lib/sport-rules";
import { stateOf, syncScoreEvents, type IncomingEvent } from "../../src/lib/live-scoring";
import { moveOp, startMatch, submitTeamSheet, reviewTeamSheet } from "../../src/lib/match-ops";

const r = rulesFor("cricket", JSON.stringify({ overs: 2, wicketsPerInnings: 3, playersOnField: 3, squadMax: 4 }), "LEAGUE");
let n = 0;
const ball = (value: number, o: Partial<ScoreEventInput> = {}): ScoreEventInput => ({ id: `b${++n}`, kind: "BALL", value, studentId: "bat1", bowlerId: "bowl1", ...o });

test("batting and bowling figures from named balls; extras and run outs handled; undo removes a ball", () => {
  const evs: ScoreEventInput[] = [
    ball(4), ball(6), ball(1, { extra: "WIDE" }), ball(2, { extra: "NO_BALL" }), ball(1, { extra: "LEG_BYE" }), ball(0),
    ball(0, { wicket: true, detail: "Caught" }), // over 1 done: bat1 out
    ball(3, { studentId: "bat2", bowlerId: "bowl2" }), ball(0, { studentId: "bat2", bowlerId: "bowl2", wicket: true, detail: "Run out" }),
    ball(1, { studentId: "bat3", bowlerId: "bowl2" }),
  ];
  const s = replay(r, evs);
  const inn = s.cricket!.innings[0];
  assert.deepEqual(inn.order, ["bat1", "bat2", "bat3"]);
  assert.deepEqual(inn.batters.bat1, { runs: 12, balls: 6, fours: 1, sixes: 1, out: true, how: "Caught" }, "4+6+2 off a no-ball; the wide isn't a ball faced; leg bye not the batter's");
  assert.equal(inn.bowlers.bowl1.balls, 5 + 0, "legal balls only (wide and no-ball don't count)");
  assert.equal(inn.bowlers.bowl1.runs, 4 + 6 + 2 + 3, "4 + 6 + wide (2) + no-ball (3); leg byes not conceded");
  assert.equal(inn.bowlers.bowl1.wickets, 1);
  assert.equal(inn.bowlers.bowl2.wickets, 0, "a run out isn't the bowler's wicket");
  assert.equal(inn.batters.bat2.how, "Run out");
  assert.equal(inn.runs, 4 + 6 + 2 + 3 + 1 + 0 + 0 + 3 + 0 + 1, "team total from every ball");
  assert.equal(inn.wickets, 2);
  // Undo the six: it disappears from the batter's and the bowler's figures.
  const six = evs[1].id;
  const undone = replay(r, [...evs, { id: "u1", kind: "NOTE", reversesId: six }]).cricket!.innings[0];
  assert.equal(undone.batters.bat1.sixes, 0);
  assert.equal(undone.batters.bat1.runs, 6);
  assert.equal(undone.bowlers.bowl1.runs, 9);
  // A ball without names still counts for the team, never for a player.
  const anon = replay(r, [{ id: "x1", kind: "BALL", value: 4 }]).cricket!.innings[0];
  assert.equal(anon.runs, 4);
  assert.deepEqual(anon.order, []);
});

// ---------------------------------------------------------------- server checks
const tag = `cr${Date.now().toString(36)}`;
const ids = { t: "", sport: "", students: [] as string[], staff: [] as string[], teams: [] as string[], match: "" };
let org: Actor & { type: "STAFF" };
let seq = 0;
const ev = (o: Partial<IncomingEvent>): IncomingEvent => ({ id: `${tag}-${++seq}`, seq, kind: "BALL", at: new Date(Date.now() + seq * 10).toISOString(), ...o });

before(async () => {
  const u = await prisma.staffUser.create({ data: { email: `org-${tag}@t.example`, name: `Org ${tag}`, passwordHash: "x", role: "ADMIN" } });
  ids.staff.push(u.id);
  org = { type: "STAFF", id: u.id, name: u.name, role: "ADMIN" };
  const t = await prisma.tournament.create({ data: { name: `Cricket ${tag}`, slug: `cricket-${tag}`, season: "2026-27", status: "TOURNAMENT_IN_PROGRESS" } });
  ids.t = t.id;
  const sp = await prisma.sport.create({ data: { name: `Cricket ${tag}`, slug: `cricket-${tag}`, isTeam: true } });
  ids.sport = sp.id;
  const evn = await prisma.event.create({ data: { sportId: sp.id, tournamentId: t.id, name: "T2", gender: "MALE", format: "LEAGUE", rules: JSON.stringify({ overs: 2, wicketsPerInnings: 3, playersOnField: 3, squadMax: 4 }) } });
  for (const side of ["H", "A"]) {
    const team = await prisma.team.create({ data: { eventId: evn.id, tournamentId: t.id, name: `${side} XI ${tag}`, shortName: side, squadStatus: "APPROVED" } });
    ids.teams.push(team.id);
    for (let i = 0; i < 3; i++) {
      const s = await prisma.student.create({ data: { studentType: "OUTSIDE_INDIAN", status: "APPROVED", fullName: `${side}${i} ${tag}` } });
      ids.students.push(s.id);
      await prisma.teamMember.create({ data: { teamId: team.id, studentId: s.id } });
    }
  }
  const m = await prisma.match.create({ data: { eventId: evn.id, round: 1, roundLabel: "Match 1", slot: 1, homeTeamId: ids.teams[0], awayTeamId: ids.teams[1], publishedAt: new Date() } });
  ids.match = m.id;
  for (const [k, team] of ids.teams.entries()) {
    const players = ids.students.slice(k * 3, k * 3 + 3).map((studentId) => ({ studentId, role: "STARTER" as const }));
    const sh = await submitTeamSheet(m.id, team, { players }, org, null);
    await reviewTeamSheet(sh.id, true, null, { ...org, id: `${org.id}`, name: "Reviewer" }, null);
  }
  await moveOp(m.id, "CHECK_IN_OPEN", org); await moveOp(m.id, "READY", org); await startMatch(m.id, org);
});

after(async () => {
  for (const t of ["scoreEvent", "syncBatch", "syncConflict", "matchStatusChange", "matchResult"] as const) await (prisma[t] as unknown as { deleteMany: (a: unknown) => Promise<unknown> }).deleteMany({ where: { matchId: ids.match } });
  await prisma.matchTeamSheetPlayer.deleteMany({ where: { sheet: { matchId: ids.match } } });
  await prisma.matchTeamSheet.deleteMany({ where: { matchId: ids.match } });
  await prisma.match.deleteMany({ where: { id: ids.match } });
  await prisma.teamMember.deleteMany({ where: { teamId: { in: ids.teams } } });
  await prisma.team.deleteMany({ where: { id: { in: ids.teams } } });
  await prisma.event.deleteMany({ where: { tournamentId: ids.t } });
  await prisma.sport.deleteMany({ where: { id: ids.sport } });
  await prisma.student.deleteMany({ where: { id: { in: ids.students } } });
  await prisma.scoringDevice.deleteMany({ where: { staffId: { in: ids.staff } } });
  await prisma.tournament.deleteMany({ where: { id: ids.t } });
  await prisma.staffUser.deleteMany({ where: { id: { in: ids.staff } } });
});

test("server: striker from the batting side, bowler from the fielding side; figures rebuilt on the server", async () => {
  const [h0, h1, , a0] = ids.students;
  const dev = `dev${tag}`.slice(0, 20);
  const r1 = await syncScoreEvents(ids.match, dev, [
    ev({ side: "HOME", value: 4, studentId: h0, bowlerId: a0 }),
    ev({ side: "HOME", value: 1, studentId: h0, bowlerId: h1 }), // bowler from the batting side → held
    ev({ side: "HOME", value: 1, studentId: a0, bowlerId: a0 }), // striker from the fielding side → held
  ], org);
  assert.deepEqual(r1.conflicts.map((c) => c.kind), ["INVALID_PLAYER", "INVALID_PLAYER"]);
  const inn = (await stateOf(ids.match)).state.cricket!.innings[0];
  assert.equal(inn.batters[h0].runs, 4);
  assert.equal(inn.bowlers[a0].runs, 4);
  assert.equal(inn.runs, 4, "held balls don't count");
  // Replaying the same balls (lost response) doesn't double anything.
  const again = await syncScoreEvents(ids.match, dev, [{ ...ev({}), id: `${tag}-1`, seq: 1, side: "HOME", value: 4, studentId: h0, bowlerId: a0 }], org);
  assert.equal(again.duplicates.length, 1);
});

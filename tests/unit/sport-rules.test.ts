// Scoring engine tests: each sport model, reversals (undo), shoot-outs, cricket chases. Pure, no database.
import { test } from "node:test";
import assert from "node:assert/strict";
import { replay, rulesFor, resultOf, validateRuleOverrides, controlsFor, clockOf, type ScoreEventInput, type Side } from "../../src/lib/sport-rules";

let n = 0;
const ev = (kind: string, side: Side | null = null, extra: Partial<ScoreEventInput> = {}): ScoreEventInput => ({ id: `e${++n}`, kind, side, ...extra });
const points = (side: Side, count: number) => Array.from({ length: count }, () => ev("POINT", side));

test("badminton: 21 points with 2-point lead, cap at 30, best of 3", () => {
  const r = rulesFor("badminton");
  // Set 1: 21–19 home. Set 2: deuce to 30–29 away (cap). Set 3: 21–10 home.
  const events = [...points("HOME", 20), ...points("AWAY", 19), ev("POINT", "HOME")];
  let s = replay(r, events);
  assert.deepEqual([s.home, s.away, s.parts[0].winner], [1, 0, "HOME"]);
const set2 = [...Array.from({ length: 29 }, () => [ev("POINT", "HOME"), ev("POINT", "AWAY")]).flat(), ev("POINT", "AWAY")];
  s = replay(r, [...events, ...set2]);
  assert.equal(s.parts[1].away, 30);
  assert.equal(s.parts[1].winner, "AWAY", "30 wins at the cap even with a 1-point lead");
s = replay(r, [...events, ...set2, ...points("AWAY", 10), ...points("HOME", 21), ...points("AWAY", 10)]);
  assert.equal(s.finished, true);
  assert.equal(s.winner, "HOME");
assert.equal(s.summary, "21–19, 29–30, 21–10");
  assert.equal(s.ignored.length, 10, "points after the match is decided are ignored, not counted");
});

test("deuce: 21–20 is not a set win", () => {
  const s = replay(rulesFor("badminton"), [...points("HOME", 20), ...points("AWAY", 20), ev("POINT", "HOME")]);
  assert.equal(s.parts[0].winner, null);
});

test("volleyball deciding set goes to 15", () => {
  const r = rulesFor("volleyball");
  const set = (w: Side) => points(w, 25);
  const s = replay(r, [...set("HOME"), ...set("AWAY"), ...set("HOME"), ...set("AWAY"), ...points("HOME", 15)]);
  assert.equal(s.finished, true);
  assert.equal(s.winner, "HOME");
  assert.equal(s.home, 3);
});

test("undo is a reversal: the reversed point no longer counts, nothing is deleted", () => {
  const r = rulesFor("table-tennis");
  const a = ev("POINT", "HOME"), b = ev("POINT", "HOME");
  const undo = ev("NOTE", null, { reversesId: b.id });
  const s = replay(r, [a, b, undo]);
  assert.equal(s.parts[0].home, 1);
});

test("football league: draw allowed after two halves; values other than 1 refused", () => {
  const r = rulesFor("football", null, "LEAGUE");
  const s = replay(r, [ev("SCORE", "HOME", { value: 1 }), ev("SCORE", "AWAY", { value: 1 }), ev("SCORE", "AWAY", { value: 3 }), ev("PERIOD_END"), ev("PERIOD_END")]);
  assert.equal(s.finished, true);
  assert.equal(s.winner, "DRAW");
  assert.equal(s.ignored.length, 1);
  assert.equal(resultOf(s)?.winner, "DRAW");
});

test("football knockout: extra time then penalties decide the winner", () => {
  const r = rulesFor("football", null, "KNOCKOUT");
  const regulation = [ev("SCORE", "HOME"), ev("SCORE", "AWAY"), ev("PERIOD_END"), ev("PERIOD_END")];
  let s = replay(r, regulation);
  assert.equal(s.phase, "EXTRA");
  const extra = [ev("PERIOD_END"), ev("PERIOD_END")];
  s = replay(r, [...regulation, ...extra]);
  assert.equal(s.phase, "SHOOTOUT");
// After 4 kicks each it's 3–2; home's 5th makes it 4–2 with one away kick left, so it's decided (the last kick is ignored).
  const kicks: ScoreEventInput[] = [];
  const homeK = [1, 1, 0, 1, 1], awayK = [1, 0, 1, 0, 1];
  for (let i = 0; i < 5; i++) { kicks.push(ev("SHOOTOUT", "HOME", { value: homeK[i] }), ev("SHOOTOUT", "AWAY", { value: awayK[i] })); }
  s = replay(r, [...regulation, ...extra, ...kicks]);
  assert.equal(s.finished, true);
  assert.equal(s.winner, "HOME");
assert.equal(s.summary, "1–1 (4–2 shoot-out)");
  assert.equal(s.ignored.length, 1);
  const res = resultOf(s)!;
  assert.deepEqual([res.homeScore, res.awayScore, res.homeTiebreak, res.awayTiebreak],[1, 1, 4, 2]);
});

test("basketball: 1/2/3-point scores, no draws, overtime until someone leads", () => {
  const r = rulesFor("basketball");
  const quarters = [ev("SCORE", "HOME", { value: 3 }), ev("SCORE", "AWAY", { value: 2 }), ev("SCORE", "AWAY", { value: 1 }), ev("PERIOD_END"), ev("PERIOD_END"), ev("PERIOD_END"), ev("PERIOD_END")];
  let s = replay(r, quarters);
  assert.equal(s.finished, false, "tied after four quarters goes to overtime");
  s = replay(r, [...quarters, ev("PERIOD_END")]);
  assert.equal(s.finished, false, "still tied after overtime: another overtime");
  s = replay(r, [...quarters, ev("PERIOD_END"), ev("SCORE", "AWAY", { value: 2 }), ev("PERIOD_END")]);
  assert.equal(s.winner, "AWAY");
  assert.equal(s.away, 5);
  const fouls = replay(r, [ev("FOUL", "HOME"), ev("FOUL", "HOME"), ev("TIMEOUT", "AWAY")]);
  assert.deepEqual([fouls.fouls.home, fouls.timeouts.away], [2, 1]);
});

test("cricket: chasing team wins by wickets; extras count; target logic", () => {
  const r = rulesFor("cricket", JSON.stringify({ overs: 1 }));
  const first = [ev("BALL", null, { value: 4 }), ev("BALL", null, { value: 0, extra: "WIDE" }), ev("BALL", null, { value: 1 }), ev("BALL", null, { value: 0, wicket: true }), ev("BALL", null, { value: 6 }), ev("BALL", null, { value: 0 }), ev("BALL", null, { value: 0 })];
  let s = replay(r, first);
  assert.equal(s.cricket!.innings.length, 2, "1 over done: second innings starts");
  assert.equal(s.cricket!.innings[0].runs, 12);
  assert.equal(s.cricket!.innings[0].extras, 1);
  s = replay(r, [...first, ev("BALL", null, { value: 6 }), ev("BALL", null, { value: 6 }), ev("BALL", null, { value: 1 })]);
  assert.equal(s.finished, true);
  assert.equal(s.winner, "AWAY");
  assert.match(s.method ?? "", /won by 10 wickets/);
});

test("cricket: defending team wins by runs", () => {
  const r = rulesFor("cricket", JSON.stringify({ overs: 1 }));
  const six = (v: number) => Array.from({ length: 6 }, () => ev("BALL", null, { value: v }));
  const s = replay(r, [...six(2), ...six(1)]);
  assert.equal(s.winner, "HOME");
  assert.match(s.method ?? "", /won by 6 runs/);
});

test("chess: a drawn single game is a draw, stored as 1–1", () => {
  const s = replay(rulesFor("chess", null, "LEAGUE"), [ev("GAME_RESULT", null, { value: 0.5 })]);
  assert.equal(s.winner, "DRAW");
  assert.deepEqual([resultOf(s)?.homeScore, resultOf(s)?.awayScore], [1, 1]);
});

test("esports best of 3", () => {
  const s = replay(rulesFor("esports"), [ev("GAME_RESULT", "AWAY"), ev("GAME_RESULT", "HOME"), ev("GAME_RESULT", "AWAY")]);
  assert.equal(s.winner, "AWAY");
  assert.equal(s.summary, "1–2");
});

test("bout: finish ends the match; penalties give the opponent a point", () => {
  const r = rulesFor("wrestling");
  const s = replay(r, [ev("SCORE", "HOME", { value: 2 }), ev("PENALTY", "HOME"), ev("FINISH", "AWAY", { detail: "Fall" })]);
  assert.equal(s.winner, "AWAY");
  assert.equal(s.away, 1);
  assert.match(s.summary, /Fall/);
});

test("overrides are applied and validated", () => {
  assert.equal(rulesFor("badminton", JSON.stringify({ pointsPerSet: 15, bestOf: 1 })).pointsPerSet, 15);
  assert.equal(validateRuleOverrides({ bestOf: 4 }), "bestOf must be odd");
  assert.match(validateRuleOverrides({ periods: 0 }) ?? "", /periods/);
  assert.equal(validateRuleOverrides({ pointsPerSet: 11 }), null);
  assert.equal(rulesFor("unknown-sport").model, "PERIODS");
});

test("each model offers its own controls (no generic +1/-1 everywhere)", () => {
  assert.ok(controlsFor(rulesFor("basketball")).some((c) => c.label === "+3"));
  assert.ok(controlsFor(rulesFor("cricket")).some((c) => c.label === "Wicket"));
  assert.ok(controlsFor(rulesFor("badminton")).every((c) => c.kind !== "SCORE"));
  assert.deepEqual(controlsFor(rulesFor("athletics")), []);
});

test("match clock: start/stop intervals add up, undo of a stop resumes, period end resets; score unaffected", () => {
  const t0 = Date.parse("2027-01-01T10:00:00Z");
  const at = (s: number) => new Date(t0 + s * 1000).toISOString();
  const evs = [
    { id: "c1", kind: "CLOCK_START", at: at(0) }, { id: "c2", kind: "CLOCK_STOP", at: at(60) },
    { id: "c3", kind: "CLOCK_START", at: at(120) }, { id: "c4", kind: "CLOCK_STOP", at: at(150) },
  ];
  assert.deepEqual(clockOf(evs, t0 + 200_000), { elapsedMs: 90_000, running: false });
  const undoStop = [...evs, { id: "u", kind: "NOTE", reversesId: "c4", at: at(151) }];
  assert.deepEqual(clockOf(undoStop, t0 + 200_000), { elapsedMs: 140_000, running: true });
  assert.equal(clockOf([...evs, { id: "p", kind: "PERIOD_END", at: at(160) }], t0 + 200_000).elapsedMs, 0);
  const s = replay(rulesFor("football"), evs.map((e) => ({ id: e.id, kind: e.kind })));
  assert.equal(s.ignored.length, 0);
});

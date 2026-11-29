// Fixture formats: seeding, round robin, knockout byes, groups → knockout, double elimination, Swiss.
import { test } from "node:test";
import assert from "node:assert/strict";
import { doubleElimination, groupStage, knockout, knockoutFromGroups, roundRobin, seedOrder, swissPairing, entrantKey, type Entrant } from "../../src/lib/fixtures";

const E = (n: number, seed?: number): Entrant => ({ teamId: `T${n}`, studentId: null, name: `Team ${n}`, institution: "X", division: null, seed: seed ?? null });
const many = (n: number) => Array.from({ length: n }, (_, i) => E(i + 1, i + 1));

test("round robin: everyone plays everyone exactly once", () => {
  const ms = roundRobin(many(5), null);
  assert.equal(ms.length, 10);
  const pairs = new Set(ms.map((m) => [m.home!.teamId, m.away!.teamId].sort().join("-")));
  assert.equal(pairs.size, 10);
});

test("seeding: SEEDED puts seeds first; MANUAL keeps the draw order; RANDOM is a permutation", () => {
  const list = [E(1, 3), E(2), E(3, 1), E(4, 2)];
  const seeded = seedOrder(list, "SEEDED", () => 0.5);
  assert.deepEqual(seeded.slice(0, 3).map((e) => e.teamId), ["T3", "T4", "T1"]);
  assert.deepEqual(seedOrder(list, "MANUAL").map((e) => e.teamId), ["T3", "T4", "T1", "T2"]);
  assert.equal(new Set(seedOrder(list, "RANDOM").map((e) => e.teamId)).size, 4);
});

test("knockout with 6 entrants: two byes for the top seeds; seeds 1 and 2 only meet in the final", () => {
  const ms = knockout(many(6), null);
  const r1 = ms.filter((m) => m.round === 1);
  assert.equal(r1.length, 4);
  assert.equal(r1.filter((m) => m.bye).length, 2);
  const byes = r1.filter((m) => m.bye).map((m) => (m.home ?? m.away)!.teamId);
  assert.deepEqual(byes.sort(), ["T1", "T2"]);
  assert.equal(ms.find((m) => m.roundLabel === "Final")?.nextKey, undefined);
});

test("groups: snake seeding spreads top seeds; crossed knockout A1 v B2, B1 v A2", () => {
  const { groups, matches } = groupStage(many(8), null, 2);
  assert.deepEqual(groups.A.map((e) => e.teamId), ["T1", "T4", "T5", "T8"]);
  assert.deepEqual(groups.B.map((e) => e.teamId), ["T2", "T3", "T6", "T7"]);
  assert.equal(matches.length, 12);
  assert.ok(matches.every((m) => m.group === "A" || m.group === "B"));
  const ko = knockoutFromGroups({ A: groups.A, B: groups.B }, 2, null, 10);
  const first = ko.filter((m) => m.round === 11);
  assert.deepEqual(first.map((m) => `${m.home!.teamId}-${m.away!.teamId}`), ["T1-T3", "T2-T4"]);
  assert.equal(ko.find((m) => m.roundLabel === "Final")?.round, 12);
  assert.throws(() => groupStage(many(3), null, 2), /at least 4/);
});

test("double elimination for 8: 7 winners' matches, 6 losers' matches, grand final; every loser has a destination", () => {
  const ms = doubleElimination(many(8), null);
  assert.equal(ms.filter((m) => m.bracket === "WINNERS").length, 7);
  assert.equal(ms.filter((m) => m.bracket === "LOSERS").length, 6);
  assert.equal(ms.filter((m) => m.bracket === "FINAL").length, 1);
  const keys = new Set(ms.map((m) => m.key));
  for (const m of ms) {
    if (m.nextKey) assert.ok(keys.has(m.nextKey), `${m.key} → ${m.nextKey}`);
    if (m.loserNextKey) assert.ok(keys.has(m.loserNextKey), `${m.key} loser → ${m.loserNextKey}`);
  }
  assert.ok(ms.filter((m) => m.bracket === "WINNERS").every((m) => m.loserNextKey));
  // Each losers' match receives exactly two entrants (from losers and/or LB winners).
  const incoming = new Map<string, number>();
  for (const m of ms) for (const k of [m.nextKey, m.loserNextKey]) if (k) incoming.set(k, (incoming.get(k) ?? 0) + 1);
  for (const m of ms.filter((x) => x.bracket !== "WINNERS" || x.round > 1)) assert.equal(incoming.get(m.key), 2, m.key);
  assert.throws(() => doubleElimination(many(6), null), /4, 8, 16 or 32/);
});

test("swiss: no rematches; bye goes to the lowest entrant who hasn't had one", () => {
  const ranked = many(5);
  const prev = new Set([[entrantKey(ranked[0]), entrantKey(ranked[1])].sort().join("|")]);
  const ms = swissPairing(ranked, prev, new Set([entrantKey(ranked[4])]), 2, null);
  const bye = ms.find((m) => m.bye)!;
  assert.equal(bye.home!.teamId, "T4", "T5 already had a bye");
  const real = ms.filter((m) => !m.bye);
  assert.ok(!real.some((m) => [m.home!.teamId, m.away!.teamId].sort().join() === "T1,T2"), "T1 and T2 don't meet again");
});

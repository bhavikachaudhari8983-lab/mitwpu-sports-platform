// Fixture generation for every format (pure functions; no database). Fixtures are only ever built from real,
// confirmed entrants passed in by the caller.

export type Entrant = { teamId: string | null; studentId: string | null; name: string; institution: string; division: string | null; seed?: number | null };
export type PlannedMatch = {
  division: string | null;
  round: number;
  roundLabel: string;
  slot: number;
  home: Entrant | null;
  away: Entrant | null;
  bye?: boolean;
  key: string;
  nextKey?: string;
  nextSide?: "HOME" | "AWAY";
  loserNextKey?: string;
  loserNextSide?: "HOME" | "AWAY";
  group?: string | null;
  bracket?: "MAIN" | "WINNERS" | "LOSERS" | "FINAL";
};

export const divKey = (d: string | null) => d ?? "";
export const entrantKey = (e: Pick<Entrant, "teamId" | "studentId">) => (e.teamId ? `t:${e.teamId}` : `s:${e.studentId}`);

/** Seeding: SEEDED = by seed number (unseeded after, in random order); RANDOM = shuffled; MANUAL = as given (draw order). */
export function seedOrder(entrants: Entrant[], method: string, rng: () => number = Math.random): Entrant[] {
  const shuffled = [...entrants];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  if (method === "MANUAL") return [...entrants].sort((a, b) => (a.seed ?? 1e9) - (b.seed ?? 1e9));
  if (method === "SEEDED") return [...shuffled].sort((a, b) => (a.seed ?? 1e9) - (b.seed ?? 1e9));
  return shuffled;
}

/** Circle method: everyone plays everyone once. */
export function roundRobin(entrants: Entrant[], division: string | null, group: string | null = null, keyPrefix = ""): PlannedMatch[] {
  const list: Array<Entrant | null> = [...entrants];
  if (list.length % 2) list.push(null);
  const n = list.length;
  const out: PlannedMatch[] = [];
  for (let r = 0; r < n - 1; r++) {
    let slot = 0;
    for (let i = 0; i < n / 2; i++) {
      const a = list[i];
      const b = list[n - 1 - i];
      if (a && b) out.push({ division, round: r + 1, roundLabel: group ? `Group ${group} · Matchday ${r + 1}` : `Matchday ${r + 1}`, slot: ++slot, home: r % 2 ? b : a, away: r % 2 ? a : b, key: `${keyPrefix}${divKey(division)}:${group ?? ""}:${r}:${i}`, group, bracket: "MAIN" });
    }
    list.splice(1, 0, list.pop() ?? null);
  }
  return out;
}

export const KO_LABEL = (roundsLeft: number) => (roundsLeft === 1 ? "Final" : roundsLeft === 2 ? "Semi-final" : roundsLeft === 3 ? "Quarter-final" : `Round of ${2 ** roundsLeft}`);

/** Bracket position order so seeds 1 and 2 can only meet in the final. */
export function bracketOrder(size: number): number[] {
  let order = [1];
  while (order.length < size) order = order.flatMap((s) => [s, order.length * 2 + 1 - s]);
  return order;
}

/** Single elimination. Byes go to the top seeds (entrant order) and advance automatically. */
export function knockout(entrants: Entrant[], division: string | null, opts: { keyPrefix?: string; roundOffset?: number; bracket?: PlannedMatch["bracket"]; labelPrefix?: string } = {}): PlannedMatch[] {
  if (entrants.length < 2) return [];
  const rounds = Math.ceil(Math.log2(entrants.length));
  const size = 2 ** rounds;
  const seeded = bracketOrder(size).map((seed) => entrants[seed - 1] ?? null);
  const out: PlannedMatch[] = [];
  const d = `${opts.keyPrefix ?? ""}${divKey(division)}`;
  const off = opts.roundOffset ?? 0;
  for (let r = 1; r <= rounds; r++) {
    const count = size / 2 ** r;
    for (let i = 0; i < count; i++) {
      const m: PlannedMatch = { division, round: r + off, roundLabel: `${opts.labelPrefix ?? ""}${KO_LABEL(rounds - r + 1)}`, slot: i + 1, home: null, away: null, key: `${d}:ko:${r}:${i}`, bracket: opts.bracket ?? "MAIN" };
      if (r < rounds) {
        m.nextKey = `${d}:ko:${r + 1}:${Math.floor(i / 2)}`;
        m.nextSide = i % 2 ? "AWAY" : "HOME";
      }
      if (r === 1) {
        m.home = seeded[i * 2];
        m.away = seeded[i * 2 + 1];
        m.bye = !m.home || !m.away;
      }
      out.push(m);
    }
  }
  return out;
}

/** Group stage: snake seeding into groups (1st seeds spread across groups), round robin inside each group. */
export function groupStage(entrants: Entrant[], division: string | null, groupCount: number): { groups: Record<string, Entrant[]>; matches: PlannedMatch[] } {
  if (groupCount < 1) throw new Error("At least one group");
  if (entrants.length < groupCount * 2) throw new Error(`Need at least ${groupCount * 2} entrants for ${groupCount} groups`);
  const names = Array.from({ length: groupCount }, (_, i) => String.fromCharCode(65 + i));
  const groups: Record<string, Entrant[]> = Object.fromEntries(names.map((n) => [n, []]));
  entrants.forEach((e, i) => {
    const row = Math.floor(i / groupCount);
    const col = row % 2 === 0 ? i % groupCount : groupCount - 1 - (i % groupCount);
    groups[names[col]].push(e);
  });
  const matches = names.flatMap((g) => roundRobin(groups[g], division, g, "grp:"));
  return { groups, matches };
}

/**
 * Knockout after groups. qualifiers[g] = finishing order of group g. Crossed pairing: A1 v B2, B1 v A2, C1 v D2…
 * With more qualifiers per group the remaining places pair the same way (A3 v B4…).
 */
export function knockoutFromGroups(qualifiers: Record<string, Entrant[]>, perGroup: number, division: string | null, roundOffset: number): PlannedMatch[] {
  const names = Object.keys(qualifiers).sort();
  const seeded: Entrant[] = [];
  // Seed list: all group winners first, then runners-up, etc., so winners avoid each other early.
  for (let p = 0; p < perGroup; p++) for (const g of names) if (qualifiers[g][p]) seeded.push(qualifiers[g][p]);
  // Crossed first round: pair group winners with runners-up of the neighbouring group.
  const pairs: Array<[Entrant, Entrant]> = [];
  for (let gi = 0; gi < names.length; gi += 2) {
    const a = names[gi], b = names[gi + 1] ?? names[0];
    for (let p = 0; p + 1 < perGroup + (perGroup % 2); p += 2) {
      const a1 = qualifiers[a][p], b2 = qualifiers[b][p + 1], b1 = qualifiers[b][p], a2 = qualifiers[a][p + 1];
      if (a1 && b2) pairs.push([a1, b2]);
      if (b1 && a2 && b !== a) pairs.push([b1, a2]);
    }
  }
  if (pairs.length < 1 || pairs.length & (pairs.length - 1)) {
    // Not a clean power of two: fall back to a seeded bracket of all qualifiers.
    return knockout(seeded, division, { keyPrefix: "kos:", roundOffset, labelPrefix: "" });
  }
  // Build the bracket from the crossed pairs in order.
  const flat = pairs.flat();
  const ko = knockout(flat.map((e, i) => ({ ...e, seed: i + 1 })), division, { keyPrefix: "kos:", roundOffset });
  // knockout() re-seeds by bracketOrder; overwrite round 1 with our crossed pairs to keep them.
  const first = ko.filter((m) => m.round === roundOffset + 1);
  first.forEach((m, i) => { m.home = pairs[i][0]; m.away = pairs[i][1]; m.bye = false; });
  return ko;
}

/**
 * Double elimination for 4, 8, 16 or 32 entrants: winners' bracket, losers' bracket, grand final.
 * Losers drop into the losers' bracket (loserNextKey); a loss there eliminates.
 */
export function doubleElimination(entrants: Entrant[], division: string | null): PlannedMatch[] {
  const n = entrants.length;
  if (![4, 8, 16, 32].includes(n)) throw new Error("Double elimination needs 4, 8, 16 or 32 entrants. Use knockout, or add or remove entries.");
  const k = Math.log2(n);
  const d = `de:${divKey(division)}`;
  const wb = knockout(entrants, division, { keyPrefix: "de:", bracket: "WINNERS", labelPrefix: "Winners · " });
  // Winners' final goes to the grand final.
  const wbFinal = wb.find((m) => m.round === k)!;
  wbFinal.nextKey = `${d}:gf`; wbFinal.nextSide = "HOME";
  const lb: PlannedMatch[] = [];
  const lbRounds = 2 * (k - 1);
  let count = n / 4;
  for (let r = 1; r <= lbRounds; r++) {
    for (let i = 0; i < count; i++) {
      const m: PlannedMatch = { division, round: k + r, roundLabel: r === lbRounds ? "Losers · Final" : `Losers · Round ${r}`, slot: i + 1, home: null, away: null, key: `${d}:lb:${r}:${i}`, bracket: "LOSERS" };
      if (r < lbRounds) {
        // Odd LB rounds feed the next round one-to-one (meeting a WB loser); even rounds halve.
        m.nextKey = `${d}:lb:${r + 1}:${r % 2 === 1 ? i : Math.floor(i / 2)}`;
        m.nextSide = r % 2 === 1 ? "HOME" : i % 2 ? "AWAY" : "HOME";
      } else {
        m.nextKey = `${d}:gf`; m.nextSide = "AWAY";
      }
      lb.push(m);
    }
    if (r % 2 === 0) count /= 2;
  }
  // Losers of WB round 1 pair up in LB round 1; losers of WB round j (j ≥ 2) meet LB survivors in LB round 2(j-1).
  for (const m of wb) {
    const wr = m.round;
    if (wr === 1) {
      m.loserNextKey = `${d}:lb:1:${Math.floor((m.slot - 1) / 2)}`;
      m.loserNextSide = (m.slot - 1) % 2 ? "AWAY" : "HOME";
    } else {
      const lr = 2 * (wr - 1);
      m.loserNextKey = `${d}:lb:${lr}:${m.slot - 1}`;
      m.loserNextSide = "AWAY";
    }
  }
  const gf: PlannedMatch = { division, round: k + lbRounds + 1, roundLabel: "Grand final", slot: 1, home: null, away: null, key: `${d}:gf`, bracket: "FINAL" };
  return [...wb, ...lb, gf];
}

/**
 * Swiss pairing for the next round: entrants sorted by current standing are paired top-down, never repeating a
 * pairing; an odd entrant out gets a bye (the lowest-ranked one who hasn't had a bye yet).
 */
export function swissPairing(ranked: Entrant[], previous: Set<string>, hadBye: Set<string>, round: number, division: string | null): PlannedMatch[] {
  const pool = [...ranked];
  const out: PlannedMatch[] = [];
  let slot = 0;
  if (pool.length % 2) {
    let idx = pool.length - 1;
    while (idx >= 0 && hadBye.has(entrantKey(pool[idx]))) idx--;
    const byeE = pool.splice(idx < 0 ? pool.length - 1 : idx, 1)[0];
    out.push({ division, round, roundLabel: `Round ${round}`, slot: ++slot, home: byeE, away: null, bye: true, key: `sw:${divKey(division)}:${round}:bye`, bracket: "MAIN" });
  }
  const pairKey = (a: Entrant, b: Entrant) => [entrantKey(a), entrantKey(b)].sort().join("|");
  while (pool.length) {
    const a = pool.shift()!;
    let j = pool.findIndex((b) => !previous.has(pairKey(a, b)));
    if (j < 0) j = 0; // everyone already played a: allow a rematch rather than leave someone out
    const b = pool.splice(j, 1)[0];
    out.push({ division, round, roundLabel: `Round ${round}`, slot: ++slot, home: a, away: b, key: `sw:${divKey(division)}:${round}:${slot}`, bracket: "MAIN" });
  }
  return out;
}

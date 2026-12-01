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
  bracket?: "MAIN" | "WINNERS" | "LOSERS" | "FINAL" | "THIRD_PLACE";
  /** Fixture stage: GROUP | KNOCKOUT | LEAGUE | SWISS (set by the caller; shown in fixture lists). */
  stage?: string;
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

// ---------------------------------------------------------------- Part 8: draws (pure)

/** Deterministic random numbers from a recorded draw seed (mulberry32 over a string hash), so a draw can be re-run. */
export function rngFromSeed(seed: string): () => number {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) { h = Math.imul(h ^ seed.charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19); }
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Round robin played N times (2 = home and away). Later legs follow the first, with home and away swapped on even legs. */
export function repeatEncounters(single: PlannedMatch[], encounters: number): PlannedMatch[] {
  if (encounters <= 1) return single;
  const rounds = Math.max(0, ...single.map((m) => m.round));
  const out: PlannedMatch[] = [];
  for (let leg = 0; leg < encounters; leg++) {
    for (const m of single) {
      const swap = leg % 2 === 1;
      out.push({ ...m, round: m.round + leg * rounds, roundLabel: m.roundLabel.replace(/Matchday (\d+)/, (_x, d) => `Matchday ${Number(d) + leg * rounds}`), home: swap ? m.away : m.home, away: swap ? m.home : m.away, key: `${m.key}:leg${leg + 1}` });
    }
  }
  return out;
}

/** Adds a third-place match fed by the losers of the semi-finals (needs a real semi-final round: 4 or more entrants). */
export function withThirdPlace(planned: PlannedMatch[], division: string | null): PlannedMatch[] {
  const main = planned.filter((m) => (m.bracket ?? "MAIN") === "MAIN" && (m.division ?? null) === division && m.stage !== "GROUP");
  if (!main.length) return planned;
  const finalRound = Math.max(...main.map((m) => m.round));
  const semis = main.filter((m) => m.round === finalRound - 1);
  if (semis.length !== 2) return planned;
  const tp: PlannedMatch = { division, round: finalRound, roundLabel: "Third-place match", slot: 2, home: null, away: null, key: `tp:${divKey(division)}`, bracket: "THIRD_PLACE", stage: "KNOCKOUT" };
  semis.forEach((s, i) => { s.loserNextKey = tp.key; s.loserNextSide = i === 0 ? "HOME" : "AWAY"; });
  return [...planned, tp];
}

/** Renames rounds by their default label ("Final" → "Grand Final", "Matchday 1" → "Opening day"). */
export function applyRoundNames(planned: PlannedMatch[], names: Record<string, string> | null | undefined): PlannedMatch[] {
  if (!names) return planned;
  for (const m of planned) {
    const base = m.roundLabel.replace(/^Group \S+ · /, "");
    const custom = names[base];
    if (custom) m.roundLabel = m.roundLabel.slice(0, m.roundLabel.length - base.length) + custom;
  }
  return planned;
}

export type GroupAllocation = { groups: Record<string, Entrant[]>; notes: string[] };

/**
 * Snake allocation (seed 1 → group A, seed 2 → group B, … back again), optionally keeping entrants of one institution
 * apart: within each pot, an entrant is placed in the nearest group of the snake order that has no one from the same
 * institution yet (if every group already has one, the snake position is kept and a note explains why).
 * Unequal groups are refused unless allowed.
 */
export function allocateGroups(entrants: Entrant[], names: string[], opts: { separateInstitutions?: boolean; allowUnequal?: boolean } = {}): GroupAllocation {
  const g = names.length;
  if (g < 1) throw new Error("At least one group is needed.");
  if (entrants.length < g * 2) throw new Error(`At least ${g * 2} entrants are needed for ${g} groups (two per group).`);
  if (entrants.length % g && !opts.allowUnequal) throw new Error(`${entrants.length} entrants don't divide equally into ${g} groups. Change the number of groups, or allow unequal groups in the format settings.`);
  const groups: Record<string, Entrant[]> = Object.fromEntries(names.map((n) => [n, []]));
  const notes: string[] = [];
  for (let start = 0; start < entrants.length; start += g) {
    const pot = entrants.slice(start, start + g);
    const row = start / g;
    const order = row % 2 === 0 ? [...names] : [...names].reverse();
    const free = new Set(order);
    for (let i = 0; i < pot.length; i++) {
      const e = pot[i];
      let target = order.find((n) => free.has(n))!;
      if (opts.separateInstitutions) {
        const clean = order.find((n) => free.has(n) && !groups[n].some((x) => x.institution === e.institution));
        if (clean) target = clean;
        else notes.push(`${e.name} shares group ${target} with another entrant from ${e.institution}: every open group already had one.`);
      }
      free.delete(target);
      groups[target].push(e);
    }
  }
  return { groups, notes };
}

/** Round robin inside each group, played `encounters` times. */
export function groupMatches(groups: Record<string, Entrant[]>, division: string | null, encounters = 1): PlannedMatch[] {
  return Object.keys(groups).sort().flatMap((g) => repeatEncounters(roundRobin(groups[g], division, g, "grp:"), encounters)).map((m) => ({ ...m, stage: "GROUP" }));
}

/**
 * Knockout order that keeps entrants of one institution apart in the first round where possible: a clashing pair's
 * unseeded entrant is swapped with an unseeded entrant of another pair when that fixes both pairs. Seeds never move.
 */
export function separateInstitutionsInBracket(order: Entrant[]): { order: Entrant[]; notes: string[] } {
  const size = 2 ** Math.ceil(Math.log2(Math.max(2, order.length)));
  const pos = bracketOrder(size); // pos[k] = seed number in bracket position k
  const list = [...order];
  const at = (k: number) => list[pos[k] - 1] ?? null;
  const notes: string[] = [];
  const pairs = Array.from({ length: size / 2 }, (_, i) => [i * 2, i * 2 + 1]);
  const clash = (p: number[]) => { const a = at(p[0]), b = at(p[1]); return !!a && !!b && a.institution === b.institution; };
  for (const p of pairs) {
    if (!clash(p)) continue;
    const mover = [p[1], p[0]].find((k) => at(k) && at(k)!.seed == null);
    if (mover == null) { notes.push(`${at(p[0])!.name} and ${at(p[1])!.name} (both ${at(p[0])!.institution}) meet in round one: both are seeded.`); continue; }
    let fixed = false;
    for (const q of pairs) {
      if (q === p) continue;
      for (const k of q) {
        const other = at(k);
        if (!other || other.seed != null) continue;
        const i1 = pos[mover] - 1, i2 = pos[k] - 1;
        [list[i1], list[i2]] = [list[i2], list[i1]];
        if (!clash(p) && !clash(q)) { fixed = true; break; }
        [list[i1], list[i2]] = [list[i2], list[i1]];
      }
      if (fixed) break;
    }
    if (!fixed) notes.push(`${at(p[0])!.name} and ${at(p[1])!.name} (both ${at(p[0])!.institution}) meet in round one: no swap could separate them.`);
  }
  return { order: list, notes };
}

/** Lane order for a heat: best seeds in the centre lanes (8 lanes → 4, 5, 3, 6, 2, 7, 1, 8). */
export function laneOrder(lanes: number): number[] {
  const mid = Math.ceil(lanes / 2);
  const out = [mid];
  for (let d = 1; out.length < lanes; d++) {
    if (mid + d <= lanes) out.push(mid + d);
    if (mid - d >= 1 && out.length < lanes) out.push(mid - d);
  }
  return out;
}

export type PlannedHeat = { number: number; lanes: Array<{ lane: number; entrant: Entrant }> };

/**
 * Heats for a ranked-results event: entrants (already in draw order) are spread across heats in serpentine order so
 * seeds are shared out evenly, then given lanes centre-out within each heat. Nobody is put into a team.
 */
export function heatsFor(entrants: Entrant[], laneCount: number): PlannedHeat[] {
  if (laneCount < 2) throw new Error("A heat needs at least two lanes.");
  if (entrants.length < 1) return [];
  const count = Math.ceil(entrants.length / laneCount);
  const buckets: Entrant[][] = Array.from({ length: count }, () => []);
  entrants.forEach((e, i) => {
    const row = Math.floor(i / count);
    const col = row % 2 === 0 ? i % count : count - 1 - (i % count);
    buckets[col].push(e);
  });
  const order = laneOrder(laneCount);
  return buckets.map((b, i) => ({ number: i + 1, lanes: b.map((e, j) => ({ lane: order[j], entrant: e })).sort((x, y) => x.lane - y.lane) }));
}

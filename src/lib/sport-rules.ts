// Sport rule sets and the scoring engine. Pure functions only (no database), so they run identically on the server
// and on an offline scoring phone, and are fully unit-tested.
//
// A match's score is never stored as a number someone typed: it is rebuilt by replaying the match's score events in
// order. Undo = a new event that reverses an earlier one; reversed events are skipped, never deleted.

export type Side = "HOME" | "AWAY";
export type ScoringModel = "SETS" | "PERIODS" | "CRICKET" | "GAMES" | "BOUT" | "MARKS";

export type Rules = {
  model: ScoringModel;
  label: string;
  /** false = no scoring engine exists for this sport: live scoring is refused and labelled unsupported (Part 9). */
  supported?: boolean;
  // SETS (badminton, table tennis, volleyball, tennis-by-games)
  bestOf?: number; // number of sets/games in the match (odd)
  pointsPerSet?: number;
  finalSetPoints?: number; // volleyball deciding set to 15
  winBy?: number; // 2 = must lead by two
  cap?: number | null; // badminton 30: first to 30 wins even without a 2-point lead
  // PERIODS (football, basketball, kabaddi, handball, hockey)
  periods?: number;
  periodMinutes?: number;
  scoreValues?: number[]; // allowed points per score event, e.g. basketball [1,2,3]
  scoreLabel?: string; // "Goal", "Points"
  drawAllowed?: boolean; // league draws; knockout needs a winner
  extraPeriods?: number; // overtime / extra time periods if tied in knockout
  extraMinutes?: number;
  shootout?: boolean; // penalties / super over / tie-break if still tied
  foulLimit?: number | null; // basketball: player fouls out at 5 (informational)
  // CRICKET
  overs?: number;
  wicketsPerInnings?: number;
  // BOUT (wrestling, judo, boxing, taekwondo)
  rounds?: number;
  // GAMES (chess boards, esports maps): bestOf
  // players
  playersOnField?: number;
  squadMax?: number;
  substitutes?: number; // maximum substitutions per team (undefined = unlimited when substitutions are allowed)
  /** Part 9: whether substitutions exist in this sport at all, and whether a substituted player may come back on. */
  substitutionsAllowed?: boolean;
  rollingSubstitutions?: boolean;
};

const BASE: Record<string, Rules> = {
  badminton: { model: "SETS", label: "Badminton", bestOf: 3, pointsPerSet: 21, winBy: 2, cap: 30, playersOnField: 1 },
  "table-tennis": { model: "SETS", label: "Table tennis", bestOf: 5, pointsPerSet: 11, winBy: 2, cap: null, playersOnField: 1 },
  volleyball: { model: "SETS", label: "Volleyball", bestOf: 5, pointsPerSet: 25, finalSetPoints: 15, winBy: 2, cap: null, playersOnField: 6, squadMax: 12, substitutes: 6, substitutionsAllowed: true, rollingSubstitutions: true },
  tennis: { model: "SETS", label: "Tennis (games)", bestOf: 3, pointsPerSet: 6, winBy: 2, cap: 7, playersOnField: 1 },
  football: { model: "PERIODS", label: "Football", periods: 2, periodMinutes: 45, scoreValues: [1], scoreLabel: "Goal", drawAllowed: true, extraPeriods: 2, extraMinutes: 15, shootout: true, playersOnField: 11, squadMax: 18, substitutes: 5, substitutionsAllowed: true, rollingSubstitutions: false },
  futsal: { model: "PERIODS", label: "Futsal", periods: 2, periodMinutes: 20, scoreValues: [1], scoreLabel: "Goal", drawAllowed: true, extraPeriods: 2, extraMinutes: 5, shootout: true, playersOnField: 5, squadMax: 12, substitutionsAllowed: true, rollingSubstitutions: true },
  basketball: { model: "PERIODS", label: "Basketball", periods: 4, periodMinutes: 10, scoreValues: [1, 2, 3], scoreLabel: "Points", drawAllowed: false, extraPeriods: 1, extraMinutes: 5, shootout: false, foulLimit: 5, playersOnField: 5, squadMax: 12, substitutionsAllowed: true, rollingSubstitutions: true },
  kabaddi: { model: "PERIODS", label: "Kabaddi", periods: 2, periodMinutes: 20, scoreValues: [1, 2, 3], scoreLabel: "Points", drawAllowed: true, extraPeriods: 2, extraMinutes: 5, shootout: true, playersOnField: 7, squadMax: 12, substitutionsAllowed: true, rollingSubstitutions: true },
  handball: { model: "PERIODS", label: "Handball", periods: 2, periodMinutes: 30, scoreValues: [1], scoreLabel: "Goal", drawAllowed: true, extraPeriods: 2, extraMinutes: 5, shootout: true, playersOnField: 7, squadMax: 16, substitutionsAllowed: true, rollingSubstitutions: true },
  hockey: { model: "PERIODS", label: "Hockey", periods: 4, periodMinutes: 15, scoreValues: [1], scoreLabel: "Goal", drawAllowed: true, extraPeriods: 0, shootout: true, playersOnField: 11, squadMax: 18, substitutionsAllowed: true, rollingSubstitutions: true },
  cricket: { model: "CRICKET", label: "Cricket", overs: 20, wicketsPerInnings: 10, shootout: true, playersOnField: 11, squadMax: 15 },
  chess: { model: "GAMES", label: "Chess", bestOf: 1, drawAllowed: true },
  esports: { model: "GAMES", label: "E-sports", bestOf: 3, drawAllowed: false },
  wrestling: { model: "BOUT", label: "Wrestling", rounds: 2, periodMinutes: 3, scoreValues: [1, 2, 4, 5] },
  judo: { model: "BOUT", label: "Judo", rounds: 1, periodMinutes: 4, scoreValues: [1, 10] },
  boxing: { model: "BOUT", label: "Boxing", rounds: 3, periodMinutes: 3, scoreValues: [1] },
  taekwondo: { model: "BOUT", label: "Taekwondo", rounds: 3, periodMinutes: 2, scoreValues: [1, 2, 3, 4, 5] },
  karate: { model: "BOUT", label: "Karate", rounds: 1, periodMinutes: 3, scoreValues: [1, 2, 3] },
  athletics: { model: "MARKS", label: "Athletics" },
  swimming: { model: "MARKS", label: "Swimming" },
};

/** A generic rule set for sports not in the catalogue: periods with 1-point scores. */
const FALLBACK: Rules = { model: "PERIODS", label: "Match", supported: false, periods: 2, periodMinutes: 30, scoreValues: [1], scoreLabel: "Points", drawAllowed: true, extraPeriods: 0, shootout: true };

/** The sport's default rules, with the event's overrides (JSON) applied on top. Unknown keys are ignored. */
export function rulesFor(sportSlug: string, overridesJson?: string | null, format?: string | null): Rules {
  const key = Object.keys(BASE).find((k) => sportSlug === k || sportSlug.startsWith(`${k}-`) || sportSlug.includes(k)) ?? "";
  const base: Rules = { supported: true, ...(BASE[key] ?? FALLBACK) };
  if (overridesJson) {
    try {
      const o = JSON.parse(overridesJson) as Partial<Rules>;
      for (const [k, v] of Object.entries(o)) if (k !== "model" && v !== undefined && k in base) (base as Record<string, unknown>)[k] = v;
      for (const k of ["bestOf", "pointsPerSet", "finalSetPoints", "winBy", "cap", "periods", "periodMinutes", "overs", "wicketsPerInnings", "rounds", "extraPeriods", "extraMinutes", "substitutes", "squadMax", "playersOnField"] as const) {
        if (o[k] !== undefined) (base as Record<string, unknown>)[k] = o[k];
      }
      if (o.drawAllowed !== undefined) base.drawAllowed = o.drawAllowed;
      if (o.substitutionsAllowed !== undefined) base.substitutionsAllowed = o.substitutionsAllowed;
      if (o.rollingSubstitutions !== undefined) base.rollingSubstitutions = o.rollingSubstitutions;
      if (o.shootout !== undefined) base.shootout = o.shootout;
    } catch {
      /* invalid overrides: keep defaults (validated when saved) */
    }
  }
  // Knockout matches can't end in a draw.
  if (format && format !== "LEAGUE" && format !== "SWISS") base.drawAllowed = false;
  return base;
}

/** Validates an overrides object before it is saved on an event. Returns error text or null. */
export function validateRuleOverrides(o: Record<string, unknown>): string | null {
  const ints: Array<[string, number, number]> = [["bestOf", 1, 9], ["pointsPerSet", 1, 100], ["finalSetPoints", 1, 100], ["winBy", 1, 5], ["cap", 1, 200], ["periods", 1, 8], ["periodMinutes", 1, 120], ["overs", 1, 50], ["wicketsPerInnings", 1, 11], ["rounds", 1, 12], ["extraPeriods", 0, 4], ["extraMinutes", 1, 30], ["substitutes", 0, 30], ["squadMax", 1, 60], ["playersOnField", 1, 30]];
  for (const [k, lo, hi] of ints) {
    if (o[k] === undefined || o[k] === null) continue;
    const v = o[k];
    if (typeof v !== "number" || !Number.isInteger(v) || v < lo || v > hi) return `${k} must be a whole number from ${lo} to ${hi}`;
  }
  if (typeof o.bestOf === "number" && o.bestOf % 2 === 0) return "bestOf must be odd";
  return null;
}

// ---------------------------------------------------------------- events
export type ScoreKind =
  | "POINT" // SETS: one rally point
  | "SCORE" // PERIODS/BOUT: value points (goal = 1)
  | "FOUL" | "TIMEOUT" | "CARD" | "SUBSTITUTION" | "PENALTY"
  | "PERIOD_END" // PERIODS/BOUT/SETS: close the current period/round/set
  | "SHOOTOUT" // value 1 = scored, 0 = missed
  | "BALL" // CRICKET: value = runs off the bat; extra = WIDE | NO_BALL | BYE | LEG_BYE; wicket = true
  | "INNINGS_END"
  | "GAME_RESULT" // GAMES: side wins a game/board; side null + value 0.5 = drawn game
  | "FINISH" // BOUT: win by fall / KO / disqualification (detail = method)
  | "INTERRUPTION" | "RESUME" | "NOTE"
  | "CLOCK_START" | "CLOCK_STOP" // match clock (timed sports); doesn't change the score
  | "MATCH_START" | "MATCH_END" | "SUSPEND" | "INCIDENT"; // Part 9 operation events (status changes, incident records)

export type ScoreEventInput = {
  id: string; // unique, generated on the device
  kind: ScoreKind | string;
  side?: Side | null;
  value?: number | null;
  extra?: string | null;
  wicket?: boolean | null;
  detail?: string | null;
  reversesId?: string | null;
  /** Player involved: the scorer of a goal / point, or (cricket) the striker facing the ball. */
  studentId?: string | null;
  /** Cricket: the bowler of the ball. */
  bowlerId?: string | null;
};

/** Individual figures, built only from balls that name the striker / bowler (a ball without them still counts for the team). */
export type BatterFigures = { runs: number; balls: number; fours: number; sixes: number; out: boolean; how: string | null };
export type BowlerFigures = { balls: number; runs: number; wickets: number; wides: number; noBalls: number };
export type CricketInnings = { batting: Side; runs: number; wickets: number; legalBalls: number; extras: number; batters: Record<string, BatterFigures>; bowlers: Record<string, BowlerFigures>; order: string[] };
const newInnings = (batting: Side): CricketInnings => ({ batting, runs: 0, wickets: 0, legalBalls: 0, extras: 0, batters: {}, bowlers: {}, order: [] });
/** Run outs (and other dismissals not credited to the bowler) never count as the bowler's wicket. */
export const NOT_BOWLERS_WICKET = ["Run out", "Retired out", "Obstructing the field", "Timed out", "Handled the ball"];

export type SetScore = { home: number; away: number; winner: Side | null };
export type MatchState = {
  model: ScoringModel;
  /** Headline score used for results and standings: sets won (SETS), goals/points (PERIODS/BOUT), runs (CRICKET), games (GAMES). */
  home: number;
  away: number;
  /** SETS: every set; PERIODS: points per period; BOUT: points per round. */
  parts: SetScore[];
  current: number; // index of the current set/period/round/innings (0-based)
  phase: "REGULATION" | "EXTRA" | "SHOOTOUT" | "DONE";
  shootout: { home: number; away: number; homeTaken: number; awayTaken: number };
  fouls: { home: number; away: number };
  cards: Array<{ side: Side; colour: string }>;
  timeouts: { home: number; away: number };
  cricket?: { innings: CricketInnings[] };
  finished: boolean;
  winner: Side | "DRAW" | null;
  method?: string | null; // BOUT finish method, "walkover", etc.
  interrupted: boolean;
  /** Human summary, e.g. "21–17, 18–21, 21–19" or "2–1 (4–3 pens)". */
  summary: string;
  /** Events ignored because the match was already decided or the event was invalid (shown to the scorer). */
  ignored: Array<{ id: string; reason: string }>;
};

function setTarget(r: Rules, setIndex: number): number {
  const isFinal = r.bestOf && setIndex === r.bestOf - 1;
  return (isFinal && r.finalSetPoints) || r.pointsPerSet || 21;
}
function setWon(r: Rules, a: number, b: number, target: number): boolean {
  if (r.cap && a >= r.cap) return true;
  return a >= target && a - b >= (r.winBy ?? 1);
}

/** Replays events into a match state. Events listed as reversed (and the reversal events themselves) are skipped. */
export function replay(r: Rules, events: readonly ScoreEventInput[]): MatchState {
  const reversed = new Set(events.filter((e) => e.reversesId).map((e) => e.reversesId as string));
  const live = events.filter((e) => !e.reversesId && !reversed.has(e.id));
  const s: MatchState = {
    model: r.model, home: 0, away: 0, parts: [{ home: 0, away: 0, winner: null }], current: 0, phase: "REGULATION",
    shootout: { home: 0, away: 0, homeTaken: 0, awayTaken: 0 }, fouls: { home: 0, away: 0 }, cards: [], timeouts: { home: 0, away: 0 },
    finished: false, winner: null, interrupted: false, summary: "", ignored: [],
  };
  if (r.model === "CRICKET") s.cricket = { innings: [newInnings("HOME")] };
  const k = (side: Side) => (side === "HOME" ? "home" : "away") as "home" | "away";
  const need = Math.floor((r.bestOf ?? 1) / 2) + 1;

  for (const e of live) {
    if (e.kind === "INTERRUPTION") { s.interrupted = true; continue; }
    if (e.kind === "RESUME") { s.interrupted = false; continue; }
    if (e.kind === "NOTE" || e.kind === "SUBSTITUTION" || e.kind === "CLOCK_START" || e.kind === "CLOCK_STOP" || e.kind === "INCIDENT" || e.kind === "MATCH_START" || e.kind === "MATCH_END" || e.kind === "SUSPEND") continue;
    if (s.finished) { s.ignored.push({ id: e.id, reason: "Match already decided" }); continue; }
    if (e.kind === "FOUL" && e.side) { s.fouls[k(e.side)]++; continue; }
    if (e.kind === "TIMEOUT" && e.side) { s.timeouts[k(e.side)]++; continue; }
    if (e.kind === "CARD" && e.side) { s.cards.push({ side: e.side, colour: e.detail ?? "YELLOW" }); continue; }

    switch (r.model) {
      case "SETS": {
        if (e.kind !== "POINT" || !e.side) { s.ignored.push({ id: e.id, reason: `Not used in ${r.label}` }); break; }
        const part = s.parts[s.current];
        part[k(e.side)]++;
        const target = setTarget(r, s.current);
        const mine = part[k(e.side)], theirs = part[k(e.side === "HOME" ? "AWAY" : "HOME")];
        if (setWon(r, mine, theirs, target)) {
          part.winner = e.side;
          s[k(e.side)]++;
          if (s[k(e.side)] >= need) { s.finished = true; s.winner = e.side; }
          else { s.parts.push({ home: 0, away: 0, winner: null }); s.current++; }
        }
        break;
      }
      case "PERIODS":
      case "BOUT": {
        const totalRegular = r.model === "BOUT" ? (r.rounds ?? 1) : (r.periods ?? 2);
        if (e.kind === "SCORE" && e.side) {
          if (s.phase === "SHOOTOUT") { s.ignored.push({ id: e.id, reason: "Use shoot-out attempts now" }); break; }
          const v = e.value ?? 1;
          if (r.scoreValues && !r.scoreValues.includes(v) && v > 0) { s.ignored.push({ id: e.id, reason: `A score of ${v} isn't allowed in ${r.label}` }); break; }
          s.parts[s.current][k(e.side)] += v;
          s[k(e.side)] += v;
        } else if (e.kind === "PENALTY" && e.side) {
          // BOUT penalty: a point to the opponent.
          const opp = e.side === "HOME" ? "AWAY" : "HOME";
          s.parts[s.current][k(opp)] += e.value ?? 1;
          s[k(opp)] += e.value ?? 1;
        } else if (e.kind === "FINISH" && e.side && r.model === "BOUT") {
          s.finished = true; s.winner = e.side; s.method = e.detail ?? "Finish";
        } else if (e.kind === "PERIOD_END") {
          const played = s.current + 1;
          const extra = r.extraPeriods ?? 0;
          if (played < totalRegular || (s.phase === "EXTRA" && played < totalRegular + extra)) {
            s.parts.push({ home: 0, away: 0, winner: null }); s.current++;
            break;
          }
          // End of regulation or extra time.
          if (s.home !== s.away) { s.finished = true; s.winner = s.home > s.away ? "HOME" : "AWAY"; break; }
          if (r.drawAllowed) { s.finished = true; s.winner = "DRAW"; break; }
          if (s.phase === "REGULATION" && extra > 0) { s.phase = "EXTRA"; s.parts.push({ home: 0, away: 0, winner: null }); s.current++; break; }
          if (r.shootout) { s.phase = "SHOOTOUT"; break; }
          // No shoot-out (e.g. basketball): play another overtime.
          s.parts.push({ home: 0, away: 0, winner: null }); s.current++;
        } else if (e.kind === "SHOOTOUT" && e.side && s.phase === "SHOOTOUT") {
          s.shootout[e.side === "HOME" ? "homeTaken" : "awayTaken"]++;
          if ((e.value ?? 0) > 0) s.shootout[k(e.side)]++;
          decideShootout(s);
        } else s.ignored.push({ id: e.id, reason: `Not used in ${r.label}` });
        break;
      }
      case "CRICKET": {
        const inns = s.cricket!.innings;
        const cur = inns[inns.length - 1];
        if (e.kind === "BALL") {
          const runs = Math.max(0, Math.min(7, e.value ?? 0));
          const extra = e.extra ?? null;
          const penalty = extra === "WIDE" || extra === "NO_BALL" ? 1 : 0;
          const offBat = !extra || extra === "NO_BALL";
          cur.runs += runs + penalty;
          if (extra) cur.extras += penalty + (extra === "BYE" || extra === "LEG_BYE" || extra === "WIDE" ? runs : 0);
          if (extra !== "WIDE" && extra !== "NO_BALL") cur.legalBalls++;
          if (e.wicket) cur.wickets++;
          // Individual figures (only when the device named them).
          if (e.studentId) {
            const b = (cur.batters[e.studentId] ??= { runs: 0, balls: 0, fours: 0, sixes: 0, out: false, how: null });
            if (!cur.order.includes(e.studentId)) cur.order.push(e.studentId);
            if (extra !== "WIDE") b.balls++;
            if (offBat) { b.runs += runs; if (runs === 4) b.fours++; if (runs === 6) b.sixes++; }
            if (e.wicket) { b.out = true; b.how = e.detail ?? "Out"; }
          }
          if (e.bowlerId) {
            const w = (cur.bowlers[e.bowlerId] ??= { balls: 0, runs: 0, wickets: 0, wides: 0, noBalls: 0 });
            if (extra !== "WIDE" && extra !== "NO_BALL") w.balls++;
            if (extra === "WIDE") { w.wides += 1 + runs; w.runs += 1 + runs; }
            else if (extra === "NO_BALL") { w.noBalls++; w.runs += 1 + runs; }
            else if (!extra) w.runs += runs;
            if (e.wicket && !NOT_BOWLERS_WICKET.includes(e.detail ?? "")) w.wickets++;
          }
          s[k(cur.batting)] = cur.runs;
          const allOut = cur.wickets >= (r.wicketsPerInnings ?? 10);
          const oversDone = cur.legalBalls >= (r.overs ?? 20) * 6;
          if (inns.length === 2) {
            const target = inns[0].runs + 1;
            if (cur.runs >= target) { s.finished = true; s.winner = cur.batting; s.method = `won by ${(r.wicketsPerInnings ?? 10) - cur.wickets} wickets`; }
            else if (allOut || oversDone) endCricket(s, r);
          } else if (allOut || oversDone) inns.push(newInnings(cur.batting === "HOME" ? "AWAY" : "HOME"));
        } else if (e.kind === "INNINGS_END") {
          if (inns.length === 1) inns.push(newInnings(cur.batting === "HOME" ? "AWAY" : "HOME"));
          else endCricket(s, r);
        } else if (e.kind === "SHOOTOUT" && e.side && s.phase === "SHOOTOUT") {
          // Super over decided by the scorer: value = 1 for the winner.
          s.finished = true; s.winner = e.side; s.method = "won the super over";
        } else s.ignored.push({ id: e.id, reason: `Not used in ${r.label}` });
        break;
      }
      case "GAMES": {
        if (e.kind !== "GAME_RESULT") { s.ignored.push({ id: e.id, reason: `Not used in ${r.label}` }); break; }
        const part = s.parts[s.current];
        if (e.side) { part[k(e.side)] = 1; part.winner = e.side; s[k(e.side)] += 1; }
        else { part.home = 0.5; part.away = 0.5; s.home += 0.5; s.away += 0.5; }
        const games = r.bestOf ?? 1;
        const played = s.current + 1;

        if (s.home > games / 2 || s.away > games / 2 || played >= games) {
          s.finished = true;
          s.winner = s.home === s.away ? (r.drawAllowed ? "DRAW" : null) : s.home > s.away ? "HOME" : "AWAY";
          if (s.winner === null) { s.finished = false; s.parts.push({ home: 0, away: 0, winner: null }); s.current++; } // decider
        } else { s.parts.push({ home: 0, away: 0, winner: null }); s.current++; }
        break;
      }
      case "MARKS":
        s.ignored.push({ id: e.id, reason: "Races and field events are entered as marks and placings, not live points" });
        break;
    }
  }
  s.summary = summarise(r, s);
  if (s.finished) s.phase = "DONE";
  return s;
}

function decideShootout(s: MatchState) {
  const { home, away, homeTaken, awayTaken } = s.shootout;
  const rounds = 5;
  const remH = Math.max(0, rounds - homeTaken), remA = Math.max(0, rounds - awayTaken);
  if (homeTaken <= rounds && awayTaken <= rounds) {
    if (home > away + remA) { s.finished = true; s.winner = "HOME"; }
    else if (away > home + remH) { s.finished = true; s.winner = "AWAY"; }
    else if (homeTaken === rounds && awayTaken === rounds && home !== away) { s.finished = true; s.winner = home > away ? "HOME" : "AWAY"; }
  } else if (homeTaken === awayTaken && home !== away) { s.finished = true; s.winner = home > away ? "HOME" : "AWAY"; } // sudden death
}

function endCricket(s: MatchState, r: Rules) {
  const [a, b] = s.cricket!.innings;
  if (!b) return;
  if (b.runs > a.runs) { s.finished = true; s.winner = b.batting; s.method = `won by ${(r.wicketsPerInnings ?? 10) - b.wickets} wickets`; }
  else if (a.runs > b.runs) { s.finished = true; s.winner = a.batting; s.method = `won by ${a.runs - b.runs} runs`; }
  else if (r.shootout) s.phase = "SHOOTOUT";
  else { s.finished = true; s.winner = "DRAW"; s.method = "tied"; }
}

function summarise(r: Rules, s: MatchState): string {
  switch (r.model) {
    case "SETS":
      return s.parts.filter((p, i) => p.home + p.away > 0 || i === 0).map((p) => `${p.home}–${p.away}`).join(", ");
    case "PERIODS":
    case "BOUT": {
      const base = `${s.home}–${s.away}`;
      const so = s.shootout.homeTaken + s.shootout.awayTaken > 0 ? ` (${s.shootout.home}–${s.shootout.away} shoot-out)` : "";
      return base + so + (s.method ? ` · ${s.method}` : "");
    }
    case "CRICKET":
      return s.cricket!.innings.map((i) => `${i.batting === "HOME" ? "Home" : "Away"} ${i.runs}/${i.wickets} (${Math.floor(i.legalBalls / 6)}.${i.legalBalls % 6} ov)`).join(" · ") + (s.method ? ` · ${s.method}` : "");
    case "GAMES":
      return `${s.home}–${s.away}`;
    default:
      return "";
  }
}

/** Score controls the scorer's screen shows for this rule set. */
export function controlsFor(r: Rules): Array<{ kind: ScoreKind; label: string; value?: number; perSide: boolean; extra?: string; wicket?: boolean }> {
  switch (r.model) {
    case "SETS":
      return [{ kind: "POINT", label: "Point", perSide: true }, { kind: "TIMEOUT", label: "Timeout", perSide: true }, { kind: "CARD", label: "Card", perSide: true }, ...(r.substitutionsAllowed ? [{ kind: "SUBSTITUTION" as const, label: "Sub", perSide: true }] : [])];
    case "PERIODS":
      return [
        ...(r.scoreValues ?? [1]).map((v) => ({ kind: "SCORE" as const, label: r.scoreValues && r.scoreValues.length > 1 ? `+${v}` : (r.scoreLabel ?? "Score"), value: v, perSide: true })),
        { kind: "FOUL", label: "Foul", perSide: true }, { kind: "CARD", label: "Card", perSide: true }, { kind: "TIMEOUT", label: "Timeout", perSide: true },
        ...(r.substitutionsAllowed ? [{ kind: "SUBSTITUTION" as const, label: "Sub", perSide: true }] : []), { kind: "PERIOD_END", label: "End period", perSide: false },
        { kind: "SHOOTOUT", label: "Shoot-out: scored", value: 1, perSide: true }, { kind: "SHOOTOUT", label: "Shoot-out: missed", value: 0, perSide: true },
      ];
    case "BOUT":
      return [
        ...(r.scoreValues ?? [1]).map((v) => ({ kind: "SCORE" as const, label: `+${v}`, value: v, perSide: true })),
        { kind: "PENALTY", label: "Penalty", value: 1, perSide: true }, { kind: "PERIOD_END", label: "End round", perSide: false }, { kind: "FINISH", label: "Win by finish", perSide: true },
      ];
    case "CRICKET":
      return [
        ...[0, 1, 2, 3, 4, 6].map((v) => ({ kind: "BALL" as const, label: String(v), value: v, perSide: false })),
        { kind: "BALL", label: "Wide", value: 0, extra: "WIDE", perSide: false }, { kind: "BALL", label: "No ball", value: 0, extra: "NO_BALL", perSide: false },
        { kind: "BALL", label: "Bye 1", value: 1, extra: "BYE", perSide: false }, { kind: "BALL", label: "Wicket", value: 0, wicket: true, perSide: false },
        { kind: "INNINGS_END", label: "End innings", perSide: false }, { kind: "SHOOTOUT", label: "Super over won", value: 1, perSide: true },
      ];
    case "GAMES":
      return [{ kind: "GAME_RESULT", label: "Won game", perSide: true }, { kind: "GAME_RESULT", label: "Drawn game", value: 0.5, perSide: false }];
    default:
      return [];
  }
}

/** Result to store on the match (for standings and brackets) from a finished state. */
export function resultOf(s: MatchState): { homeScore: number; awayScore: number; homeTiebreak: number | null; awayTiebreak: number | null; winner: Side | "DRAW" } | null {
  if (!s.finished || !s.winner) return null;
  const so = s.shootout.homeTaken + s.shootout.awayTaken > 0;
  // Chess half points: stored doubled (1–1 for a draw) so scores stay whole numbers for standings.
  const scale = s.home % 1 || s.away % 1 ? 2 : 1;
  return {
    homeScore: Math.round(s.home * scale),
    awayScore: Math.round(s.away * scale),
    homeTiebreak: so ? s.shootout.home : null,
    awayTiebreak: so ? s.shootout.away : null,
    winner: s.winner,
  };
}

/**
 * Match clock from CLOCK_START / CLOCK_STOP events (each with its device time). The clock resets at every PERIOD_END.
 * Returns elapsed milliseconds in the current period and whether it is running.
 */
export function clockOf(events: ReadonlyArray<Pick<ScoreEventInput, "id" | "kind" | "reversesId"> & { at: string }>, now = Date.now()): { elapsedMs: number; running: boolean } {
  const reversed = new Set(events.filter((e) => e.reversesId).map((e) => e.reversesId as string));
  let elapsed = 0, startedAt: number | null = null;
  for (const e of events) {
    if (e.reversesId || reversed.has(e.id)) continue;
    const t = new Date(e.at).getTime();
    if (e.kind === "CLOCK_START" && startedAt == null) startedAt = t;
    else if (e.kind === "CLOCK_STOP" && startedAt != null) { elapsed += Math.max(0, t - startedAt); startedAt = null; }
    else if (e.kind === "PERIOD_END") { elapsed = 0; startedAt = null; }
  }
  return { elapsedMs: elapsed + (startedAt != null ? Math.max(0, now - startedAt) : 0), running: startedAt != null };
}

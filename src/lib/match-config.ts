// Part 9: per-tournament match-operation rules (TournamentSettings.matchOps, JSON). Every field has a stated default
// so behaviour never depends on something nobody configured. Validated by a strict schema when saved.
import { z } from "zod";
import { prisma } from "./prisma";
import type { ScoringModel } from "./sport-rules";

export const OFFICIAL_DUTIES = ["REFEREE", "UMPIRE", "CHIEF_REFEREE", "ASSISTANT_REFEREE", "SCOREKEEPER", "TIMEKEEPER", "LINE_JUDGE", "MATCH_SUPERVISOR", "TECHNICAL_OFFICIAL", "MATCH_ADMINISTRATOR", "OTHER"] as const;
export type OfficialDuty = (typeof OFFICIAL_DUTIES)[number];
export const DUTY_LABELS: Record<string, string> = {
  REFEREE: "Referee", UMPIRE: "Umpire", CHIEF_REFEREE: "Chief referee", ASSISTANT_REFEREE: "Assistant referee", SCOREKEEPER: "Scorer", TIMEKEEPER: "Timekeeper",
  LINE_JUDGE: "Line judge", MATCH_SUPERVISOR: "Match supervisor", TECHNICAL_OFFICIAL: "Technical official", MATCH_ADMINISTRATOR: "Match administrator", OTHER: "Other official",
};
/** Duties that may record score events for their match. */
export const SCORING_DUTIES: readonly string[] = ["SCOREKEEPER", "REFEREE", "UMPIRE", "CHIEF_REFEREE"];
/** Duties that may review and approve their match's result. */
export const APPROVING_DUTIES: readonly string[] = ["REFEREE", "UMPIRE", "CHIEF_REFEREE", "MATCH_SUPERVISOR"];
/** Active assignment statuses (replaced, removed and declined rows are history only). */
export const ACTIVE_OFFICIAL: readonly string[] = ["ASSIGNED", "CONFIRMED"];

/** Default duties offered per scoring model, used when the tournament hasn't configured a sport. */
export const DEFAULT_DUTIES: Record<ScoringModel, OfficialDuty[]> = {
  PERIODS: ["REFEREE", "ASSISTANT_REFEREE", "SCOREKEEPER", "TIMEKEEPER", "MATCH_SUPERVISOR", "OTHER"],
  SETS: ["UMPIRE", "LINE_JUDGE", "SCOREKEEPER", "MATCH_SUPERVISOR", "OTHER"],
  CRICKET: ["UMPIRE", "SCOREKEEPER", "MATCH_SUPERVISOR", "OTHER"],
  GAMES: ["CHIEF_REFEREE", "SCOREKEEPER", "TECHNICAL_OFFICIAL", "OTHER"],
  BOUT: ["REFEREE", "CHIEF_REFEREE", "SCOREKEEPER", "TIMEKEEPER", "TECHNICAL_OFFICIAL", "OTHER"],
  MARKS: ["TECHNICAL_OFFICIAL", "TIMEKEEPER", "MATCH_ADMINISTRATOR", "OTHER"],
};

export const matchOpsSchema = z.object({
  /** The person approving a result must not be the one who submitted it. Default true. */
  independentApproval: z.boolean().optional(),
  /** Advance winners on submission, before approval. Default false (only approved results advance). */
  provisionalProgression: z.boolean().optional(),
  /** PRIMARY_DEVICE: one device scores, others read-only. MULTI_DEVICE: several assigned scorers' devices may submit. */
  scoringMode: z.enum(["PRIMARY_DEVICE", "MULTI_DEVICE"]).optional(),
  /** Team sports: both approved team sheets are needed before a match can be Ready. Default true. */
  requireTeamSheets: z.boolean().optional(),
  /** Officials must confirm their assignment before the match can be Ready. Default false. */
  requireOfficialConfirmation: z.boolean().optional(),
  /** Lineups may change (re-approval needed) until the match starts. Default true. */
  lineupChangesBeforeStart: z.boolean().optional(),
  /** Minutes before the scheduled start when check-in may open and the "match approaching" notice goes out. Default 60. */
  checkInOpensMinutes: z.number().int().min(5).max(24 * 60).optional(),
  /** Show live scores on public pages (published fixtures only). Default true. */
  publicLiveScores: z.boolean().optional(),
  /** Protests may be lodged. Default true. */
  disputesEnabled: z.boolean().optional(),
  /** Protests may be lodged up to this many minutes after the result is submitted. Default 60. */
  disputeWindowMinutes: z.number().int().min(5).max(7 * 24 * 60).optional(),
  /** Duties offered per sport id (the organiser's list). Missing sport = defaults for its scoring model. */
  officialRoles: z.record(z.string(), z.array(z.enum(OFFICIAL_DUTIES)).min(1)).optional(),
}).strict();
export type MatchOpsConfig = z.infer<typeof matchOpsSchema>;
export type ResolvedConfig = Required<Omit<MatchOpsConfig, "officialRoles">> & { officialRoles: Record<string, OfficialDuty[]> };

export const MATCH_OPS_DEFAULTS: ResolvedConfig = {
  independentApproval: true, provisionalProgression: false, scoringMode: "PRIMARY_DEVICE", requireTeamSheets: true, requireOfficialConfirmation: false,
  lineupChangesBeforeStart: true, checkInOpensMinutes: 60, publicLiveScores: true, disputesEnabled: true, disputeWindowMinutes: 60, officialRoles: {},
};

export function resolveConfig(json: string | null | undefined): ResolvedConfig {
  let raw: unknown = {};
  try { raw = json ? JSON.parse(json) : {}; } catch { raw = {}; }
  const r = matchOpsSchema.safeParse(raw);
  return { ...MATCH_OPS_DEFAULTS, ...(r.success ? r.data : {}) } as ResolvedConfig;
}

export async function configForTournament(tournamentId: string | null | undefined): Promise<ResolvedConfig> {
  if (!tournamentId) return MATCH_OPS_DEFAULTS;
  const s = await prisma.tournamentSettings.findUnique({ where: { tournamentId }, select: { matchOps: true } });
  return resolveConfig(s?.matchOps);
}

export function dutiesFor(cfg: ResolvedConfig, sportId: string, model: ScoringModel): OfficialDuty[] {
  return cfg.officialRoles[sportId] ?? DEFAULT_DUTIES[model];
}

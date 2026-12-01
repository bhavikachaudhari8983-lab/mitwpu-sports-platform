import { z } from "zod";
import { route, ok, parseJson, clientIp, ApiError } from "@/lib/api";
import { requireStaffApi, staffActor } from "@/lib/rbac";
import { recordResult } from "@/lib/competition";
import { can, requirePermission } from "@/lib/permissions";
import { setPrimaryDevice, stateOf, syncScoreEvents } from "@/lib/live-scoring";
import { approveResult, raiseDispute, submitResult, updateDispute } from "@/lib/match-results";

const id = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/, "Invalid id");
const event = z.object({
  id,
  seq: z.number().int().min(0).max(1_000_000),
  kind: z.string().regex(/^[A-Z_]{2,20}$/),
  side: z.enum(["HOME", "AWAY"]).nullish(),
  value: z.number().min(0).max(999).nullish(),
  extra: z.enum(["WIDE", "NO_BALL", "BYE", "LEG_BYE"]).nullish(),
  wicket: z.boolean().nullish(),
  detail: z.string().max(120).nullish(),
  period: z.string().max(20).nullish(),
  reversesId: id.nullish(),
  studentId: z.string().min(1).max(64).nullish(),
  clockMs: z.number().int().min(0).max(24 * 3600_000).nullish(),
  reason: z.string().max(300).nullish(),
  bowlerId: z.string().min(1).max(64).nullish(),
  at: z.string().max(40),
});
const score = z.coerce.number().int().min(0).max(999);
const schema = z.union([
  z.object({ kind: z.literal("sync"), deviceId: id, events: z.array(event).max(1000) }),
  z.object({ kind: z.literal("submit"), notes: z.string().max(2000).nullish() }),
  z.object({ kind: z.literal("confirm") }),
  z.object({ kind: z.literal("dispute"), raisedBy: z.string().trim().min(2).max(120), reason: z.string().trim().max(2000) }),
  z.object({ kind: z.literal("resolve"), disputeId: z.string().min(1), decision: z.enum(["UPHELD", "REJECTED"]), resolution: z.string().trim().max(2000) }),
  z.object({ kind: z.literal("handover"), deviceId: id.nullable(), reason: z.string().trim().max(500) }),
  // Organiser enters or corrects a result by hand (paper scoresheet). Authoritative: confirmed or CORRECTED at once.
  z.object({ kind: z.literal("final"), homeScore: score, awayScore: score, homeTiebreak: score.nullable().optional(), awayTiebreak: score.nullable().optional() }),
  // Old phone pages queued +1/−1 taps; they must reload to get the sport-specific scorer.
  z.object({ kind: z.literal("taps") }).passthrough(),
]);

/** Current state for the scorer's screen (also used to refresh after reconnecting). */
export const GET = route<{ params: Promise<{ matchId: string }> }>(async (_req, { params }) => {
  const { matchId } = await params;
  const staff = await requireStaffApi(["ADMIN", "OFFICIAL"]);
  await requirePermission(staff, "matches.score", { matchId });
  const { match, state } = await stateOf(matchId);
  return ok({ state, status: match.status, opStatus: match.opStatus, resultStatus: match.resultStatus, primaryDeviceId: match.primaryDeviceId, serverTime: new Date().toISOString() });
});

/** Scoring and result workflow. Every action checks its own permission on the server, scoped to this match. */
export const POST = route<{ params: Promise<{ matchId: string }> }>(async (req, { params }) => {
  const { matchId } = await params;
  const staff = await requireStaffApi(["ADMIN", "OFFICIAL"]);
  const actor = { ...staffActor(staff), type: "STAFF" as const, id: staff.id, name: staff.name, role: staff.role };
  const ip = clientIp(req);
  const input = await parseJson(req, schema);
  switch (input.kind) {
    case "taps":
      throw new ApiError(410, "This scoring page is out of date. Reload it to continue: your taps are kept on this phone.");
    case "sync":
      if (!(await can(staff, "matches.score", { matchId }))) throw new ApiError(403, "You aren't the scorer for this match. Ask the organiser to assign you.");
      return ok(await syncScoreEvents(matchId, input.deviceId, input.events, actor));
    case "submit":
      await requirePermission(staff, "matches.score", { matchId });
      await submitResult(matchId, input.notes ?? null, actor, ip);
      break;
    case "confirm":
      await requirePermission(staff, "results.approve", { matchId });
      await approveResult(matchId, null, actor, ip);
      break;
    case "dispute":
      if (!(await can(staff, "results.approve", { matchId })) && !(await can(staff, "disputes.manage", { matchId }))) throw new ApiError(403, "You do not have permission to do this.");
      await raiseDispute(matchId, { type: "OFFICIAL", staff: actor }, { reason: input.reason, description: `Raised for ${input.raisedBy}` }, ip);
      break;
    case "resolve":
      await requirePermission(staff, "disputes.manage", { matchId });
      { const d = await (await import("@/lib/prisma")).prisma.dispute.findUnique({ where: { id: input.disputeId }, select: { matchId: true } }); if (!d || d.matchId !== matchId) throw new ApiError(404, "Dispute not found"); }
      await updateDispute(input.disputeId, input.decision === "UPHELD" ? "ACCEPTED" : "REJECTED", { note: input.resolution }, actor, ip);
      break;
    case "handover":
      await requirePermission(staff, "fixtures.manage", { matchId });
      await setPrimaryDevice(matchId, input.deviceId, input.reason, actor, ip);
      break;
    case "final":
      await requirePermission(staff, "fixtures.manage", { matchId });
      await recordResult(matchId, input, actor, ip);
      break;
  }
  return ok({ ok: true });
});

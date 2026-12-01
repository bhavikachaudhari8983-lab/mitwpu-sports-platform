import { z } from "zod";
import { route, ok, parseJson, clientIp, ApiError } from "@/lib/api";
import { requireAnyStaffApi } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { can, myTournamentIds, requirePermission, type Permission } from "@/lib/permissions";
import { OFFICIAL_DUTIES } from "@/lib/match-config";
import {
  INCIDENT_TYPES, addOfficialNote, assignOfficial, completeMatch, decideException, endAssignment, markReady, openCheckIn, pauseMatch, recordCheckin, recordIncident,
  requestException, respondAssignment, resumeMatch, reviewIncident, reviewTeamSheet, startMatch, submitTeamSheet, suspendMatch,
} from "@/lib/match-ops";
import { approveResult, decideCorrection, finalizeResult, raiseDispute, rejectResult, requestCorrection, submitResult, submitSpecialResult, updateDispute } from "@/lib/match-results";
import { resolveConflict, setPrimaryDevice } from "@/lib/live-scoring";
import { matchDetail, sheetSchema } from "@/lib/match-views";

const id = z.string().min(1).max(64);
const note = z.string().trim().max(2000);
const addEvent = z.object({ kind: z.string().regex(/^[A-Z_]{2,20}$/), side: z.enum(["HOME", "AWAY"]).nullish(), value: z.number().min(0).max(999).nullish(), extra: z.enum(["WIDE", "NO_BALL", "BYE", "LEG_BYE"]).nullish(), wicket: z.boolean().nullish(), detail: z.string().max(200).nullish(), studentId: id.nullish() });

const schema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("open-checkin") }),
  z.object({ op: z.literal("mark-ready") }),
  z.object({ op: z.literal("start"), override: z.string().trim().max(300).nullish() }),
  z.object({ op: z.literal("pause"), reason: note }),
  z.object({ op: z.literal("resume") }),
  z.object({ op: z.literal("suspend"), reason: note, reschedule: z.boolean().default(false) }),
  z.object({ op: z.literal("complete") }),
  z.object({ op: z.literal("official-assign"), duty: z.enum(OFFICIAL_DUTIES), staffId: id, notes: note.nullish() }),
  z.object({ op: z.literal("official-respond"), officialId: id, accept: z.boolean(), note: note.nullish() }),
  z.object({ op: z.literal("official-end"), officialId: id, replacementStaffId: id.nullish(), reason: note }),
  z.object({ op: z.literal("note"), note }),
  z.object({ op: z.literal("checkin"), subjectType: z.enum(["TEAM", "MANAGER", "STUDENT"]), subjectId: id, status: z.enum(["CHECKED_IN", "PRESENT", "LATE", "ABSENT"]), notes: note.nullish() }),
  z.object({ op: z.literal("exception-request"), studentId: id, reason: note }),
  z.object({ op: z.literal("exception-decide"), studentId: id, approve: z.boolean(), note }),
  z.object({ op: z.literal("sheet-submit"), teamId: id, sheet: sheetSchema }),
  z.object({ op: z.literal("sheet-review"), sheetId: id, approve: z.boolean(), note: note.nullish() }),
  z.object({ op: z.literal("incident"), type: z.enum(INCIDENT_TYPES), side: z.enum(["HOME", "AWAY"]).nullish(), studentId: id.nullish(), description: note, sensitive: z.boolean().nullish() }),
  z.object({ op: z.literal("incident-review"), incidentId: id, status: z.enum(["UNDER_REVIEW", "RESOLVED", "DISMISSED"]), resolution: note.nullish() }),
  z.object({ op: z.literal("result-submit"), notes: note.nullish() }),
  z.object({ op: z.literal("result-special"), type: z.enum(["WALKOVER", "FORFEIT", "DISQUALIFICATION", "ABANDONED"]), winner: z.enum(["HOME", "AWAY"]).nullish(), reason: note }),
  z.object({ op: z.literal("result-approve"), note: note.nullish() }),
  z.object({ op: z.literal("result-reject"), kind: z.enum(["REJECTED", "CORRECTION_REQUIRED"]), note }),
  z.object({ op: z.literal("result-finalize") }),
  z.object({ op: z.literal("correction-request"), reason: note, reverseEventIds: z.array(z.string().max(64)).max(50).default([]), addEvents: z.array(addEvent).max(50).default([]) }),
  z.object({ op: z.literal("correction-decide"), correctionId: id, approve: z.boolean(), note }),
  z.object({ op: z.literal("dispute"), reason: note, description: note.nullish() }),
  z.object({ op: z.literal("dispute-update"), disputeId: id, to: z.enum(["PENDING_REVIEW", "UNDER_REVIEW", "INFO_REQUIRED", "ACCEPTED", "REJECTED", "RESOLVED"]), note, reviewerId: id.nullish() }),
  z.object({ op: z.literal("conflict-resolve"), conflictId: id, accept: z.boolean(), note }),
  z.object({ op: z.literal("handover"), deviceId: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/).nullable(), reason: note }),
]);
type Input = z.infer<typeof schema>;

/** Permission(s) for each action; any one of them is enough. Match-level permissions check the match assignment. */
const NEEDS: Record<Input["op"], Permission[]> = {
  "open-checkin": ["matches.operate"], "mark-ready": ["matches.operate"], start: ["matches.score", "matches.operate"], pause: ["matches.score", "matches.operate"], resume: ["matches.score", "matches.operate"],
  suspend: ["matches.operate"], complete: ["matches.score", "matches.operate"],
  "official-assign": ["fixtures.manage", "schedule.manage"], "official-respond": ["matches.view", "matches.operate", "matches.score"], "official-end": ["fixtures.manage", "schedule.manage"],
  note: ["matches.operate", "matches.score"], checkin: ["checkin.record", "matches.operate"], "exception-request": ["matches.operate"], "exception-decide": ["fixtures.override"],
  "sheet-submit": ["matches.operate"], "sheet-review": ["results.approve", "fixtures.manage"],
  incident: ["matches.operate", "matches.score"], "incident-review": ["disputes.manage", "results.approve"],
  "result-submit": ["matches.score"], "result-special": ["results.approve", "fixtures.manage"], "result-approve": ["results.approve"], "result-reject": ["results.approve"], "result-finalize": ["results.finalize"],
  "correction-request": ["matches.score", "results.approve", "fixtures.manage"], "correction-decide": ["results.correct"],
  dispute: ["results.approve", "matches.operate"], "dispute-update": ["disputes.manage"], "conflict-resolve": ["matches.resolve_conflicts"], handover: ["fixtures.manage", "matches.resolve_conflicts"],
};

/** Staff with no role in the match's tournament (and no assignment to it) get 404, so they can't learn it exists. */
async function staffForMatch(matchId: string) {
  const staff = await requireAnyStaffApi();
  const m = await prisma.match.findUnique({ where: { id: matchId }, select: { id: true, event: { select: { tournamentId: true } } } });
  if (!m) throw new ApiError(404, "Match not found");
  const mine = await myTournamentIds(staff);
  const assigned = await prisma.matchOfficial.findFirst({ where: { matchId, staffId: staff.id }, select: { id: true } });
  if (mine !== "ALL" && !(m.event.tournamentId && mine.includes(m.event.tournamentId)) && !assigned) throw new ApiError(404, "Match not found");
  return { staff, tournamentId: m.event.tournamentId };
}

/** Everything about the match the viewer may see (sensitive incidents and notes only for match staff). */
export const GET = route<{ params: Promise<{ matchId: string }> }>(async (_req, { params }) => {
  const { matchId } = await params;
  const { staff } = await staffForMatch(matchId);
  const allowed = (await can(staff, "matches.view", { matchId })) || (await can(staff, "matches.operate", { matchId })) || (await can(staff, "matches.score", { matchId }));
  if (!allowed) await requirePermission(staff, "matches.view", { matchId });
  return ok(await matchDetail(matchId, staff));
});

export const POST = route<{ params: Promise<{ matchId: string }> }>(async (req, { params }) => {
  const { matchId } = await params;
  const { staff } = await staffForMatch(matchId);
  const input = await parseJson(req, schema);
  const scope = { matchId };
  let allowed = false;
  for (const p of NEEDS[input.op]) if (await can(staff, p, scope)) { allowed = true; break; }
  if (!allowed) await requirePermission(staff, NEEDS[input.op][0], scope); // audited 403
  const actor = { type: "STAFF" as const, id: staff.id, name: staff.name, role: staff.role };
  const ip = clientIp(req);
  const sameMatch = async (model: "officials" | "sheet" | "incident" | "dispute" | "conflict" | "correction", rowId: string) => {
    const row = model === "officials" ? await prisma.matchOfficial.findUnique({ where: { id: rowId }, select: { matchId: true } })
      : model === "sheet" ? await prisma.matchTeamSheet.findUnique({ where: { id: rowId }, select: { matchId: true } })
      : model === "incident" ? await prisma.matchIncident.findUnique({ where: { id: rowId }, select: { matchId: true } })
      : model === "dispute" ? await prisma.dispute.findUnique({ where: { id: rowId }, select: { matchId: true } })
      : model === "conflict" ? await prisma.syncConflict.findUnique({ where: { id: rowId }, select: { matchId: true } })
      : await prisma.resultCorrection.findUnique({ where: { id: rowId }, select: { matchId: true } });
    if (!row || row.matchId !== matchId) throw new ApiError(404, "Not found in this match");
  };
  switch (input.op) {
    case "open-checkin": await openCheckIn(matchId, actor, { organiser: await can(staff, "fixtures.manage", scope) }); break;
    case "mark-ready": await markReady(matchId, actor); break;
    case "start": {
      if (input.override && !(await can(staff, "fixtures.manage", scope))) throw new ApiError(403, "Only an organiser can start a match that isn't ready.");
      await startMatch(matchId, actor, { override: input.override ?? null });
      break;
    }
    case "pause": await pauseMatch(matchId, input.reason, actor); break;
    case "resume": await resumeMatch(matchId, actor); break;
    case "suspend": await suspendMatch(matchId, input.reason, input.reschedule, actor); break;
    case "complete": await completeMatch(matchId, actor); break;
    case "official-assign": return ok({ official: await assignOfficial(matchId, input.duty, input.staffId, input.notes ?? null, actor, ip) });
    case "official-respond": await sameMatch("officials", input.officialId); await respondAssignment(input.officialId, input.accept, input.note ?? null, actor, ip); break;
    case "official-end": await sameMatch("officials", input.officialId); await endAssignment(input.officialId, input.replacementStaffId ?? null, input.reason, actor, ip); break;
    case "note": await addOfficialNote(matchId, input.note, actor, ip); break;
    case "checkin": return ok(await recordCheckin(matchId, { type: input.subjectType, id: input.subjectId }, input.status, input.notes ?? null, actor, ip));
    case "exception-request": await requestException(matchId, input.studentId, input.reason, actor, ip); break;
    case "exception-decide": await decideException(matchId, input.studentId, input.approve, input.note, actor, ip); break;
    case "sheet-submit": return ok({ sheet: await submitTeamSheet(matchId, input.teamId, input.sheet, actor, ip) });
    case "sheet-review": await sameMatch("sheet", input.sheetId); await reviewTeamSheet(input.sheetId, input.approve, input.note ?? null, actor, ip); break;
    case "incident": return ok({ incident: await recordIncident(matchId, { type: input.type, side: input.side ?? null, studentId: input.studentId ?? null, description: input.description, sensitive: input.sensitive ?? null }, actor, ip) });
    case "incident-review": await reviewIncident(input.incidentId, input.status, input.resolution ?? null, actor, ip, matchId); break;
    case "result-submit": return ok({ result: await submitResult(matchId, input.notes ?? null, actor, ip) });
    case "result-special": return ok({ result: await submitSpecialResult(matchId, input.type, input.winner ?? null, input.reason, actor, ip) });
    case "result-approve": await approveResult(matchId, input.note ?? null, actor, ip); break;
    case "result-reject": await rejectResult(matchId, input.kind, input.note, actor, ip); break;
    case "result-finalize": await finalizeResult(matchId, actor, ip); break;
    case "correction-request": return ok({ correction: await requestCorrection(matchId, input.reason, { reverseEventIds: input.reverseEventIds, addEvents: input.addEvents }, actor, ip) });
    case "correction-decide": await decideCorrection(input.correctionId, input.approve, input.note, actor, ip, matchId); break;
    case "dispute": return ok({ dispute: await raiseDispute(matchId, { type: "OFFICIAL", staff: actor }, { reason: input.reason, description: input.description ?? null }, ip) });
    case "dispute-update": await updateDispute(input.disputeId, input.to, { note: input.note, reviewerId: input.reviewerId ?? null }, actor, ip, matchId); break;
    case "conflict-resolve": await resolveConflict(input.conflictId, input.accept, input.note, actor, ip, matchId); break;
    case "handover": await setPrimaryDevice(matchId, input.deviceId, input.reason, actor, ip); break;
  }
  return ok({ ok: true });
});

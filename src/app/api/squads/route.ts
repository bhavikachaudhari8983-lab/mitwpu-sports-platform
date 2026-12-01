import { z } from "zod";
import { route, ok, parseJson, clientIp, ApiError } from "@/lib/api";
import { requireViewer } from "@/lib/registration-api";
import {
  addPlayer, approveSquad, assignManager, commentSquad, decideReplacement, lockSquad, rejectSquad, removePlayer, reopenSquad, requestReplacement, requestSquadCorrection, respondReplacement,
  resubmitSquad, setLeader, setTeamDetails, submitSquadAgain, unlockSquad, updatePlayer, withdrawReplacement, lockSquads, withdrawTeam, disqualifyTeam, markEliminated, clearSquadReview,
} from "@/lib/squad-management";
import { submitRegistration } from "@/lib/registration-service";

const id = z.string().min(1).max(64);
const text = z.string().max(3000);
const place = { squadRole: z.string().max(20).optional(), position: z.string().max(40).nullish(), shirt: z.coerce.number().int().min(0).max(999).nullish() };
const schema = z.union([
  z.object({ op: z.literal("add"), teamId: id, studentId: id.optional(), sportsId: z.string().max(30).optional(), ...place }),
  z.object({ op: z.literal("remove"), teamId: id, studentId: id, reason: text.nullish() }),
  z.object({ op: z.literal("update"), teamId: id, studentId: id, ...place }),
  z.object({ op: z.literal("leader"), teamId: id, which: z.enum(["CAPTAIN", "VICE"]), studentId: id.nullable(), reason: text.nullish() }),
  z.object({ op: z.literal("lock-scope"), tournamentId: id, sportId: id.nullish(), eventId: id.nullish(), teamId: id.nullish() }),
  z.object({ op: z.literal("withdraw-team"), teamId: id, reason: text }),
  z.object({ op: z.literal("disqualify-team"), teamId: id, reason: text }),
  z.object({ op: z.literal("eliminate"), teamId: id, reason: text }),
  z.object({ op: z.literal("clear-review"), teamId: id, note: text }),
  z.object({ op: z.literal("details"), teamId: id, description: text.nullish() }),
  z.object({ op: z.literal("manager"), teamId: id, staffId: id.nullable() }),
  z.object({ op: z.literal("submit"), teamId: id }),
  z.object({ op: z.literal("submit-again"), teamId: id }),
  z.object({ op: z.literal("resubmit"), teamId: id, response: text }),
  z.object({ op: z.literal("reopen"), teamId: id, reason: text }),
  z.object({ op: z.literal("replace"), teamId: id, outStudentId: id, inStudentId: id.optional(), inSportsId: z.string().max(30).optional(), reasonCategory: z.string().max(30), reason: text }),
  z.object({ op: z.literal("replace-respond"), requestId: id, response: text }),
  z.object({ op: z.literal("replace-withdraw"), requestId: id }),
  z.object({ op: z.literal("approve"), teamId: id, notes: text.nullish(), override: z.boolean().optional(), reason: text.nullish() }),
  z.object({ op: z.literal("reject"), teamId: id, reason: text }),
  z.object({ op: z.literal("correction"), teamId: id, message: text, deadline: z.string().max(30).nullish() }),
  z.object({ op: z.literal("lock"), teamId: id }),
  z.object({ op: z.literal("unlock"), teamId: id, reason: text }),
  z.object({ op: z.literal("comment"), teamId: id, comment: text }),
  z.object({ op: z.literal("decide-replacement"), requestId: id, decision: z.enum(["APPROVED", "REJECTED", "CORRECTION_REQUESTED"]), note: text.default("") }),
]);

/** Squad actions. Managers and institutions build squads; organisers review them. Every action checks the caller's role
 *  for this team on the server. */
export const POST = route(async (req) => {
  const v = await requireViewer();
  const ip = clientIp(req);
  const input = await parseJson(req, schema);
  switch (input.op) {
    case "add": return ok(await addPlayer(input.teamId, { studentId: input.studentId, sportsId: input.sportsId }, { squadRole: input.squadRole, position: input.position, shirt: input.shirt }, v, ip));
    case "remove": await removePlayer(input.teamId, input.studentId, input.reason ?? null, v, ip); break;
    case "update": await updatePlayer(input.teamId, input.studentId, { squadRole: input.squadRole, position: input.position, shirt: input.shirt }, v, ip); break;
    case "leader": await setLeader(input.teamId, input.which, input.studentId, v, ip, input.reason ?? null); break;
    case "lock-scope": return ok(await lockSquads(input.tournamentId, { sportId: input.sportId, eventId: input.eventId, teamId: input.teamId }, v, ip));
    case "withdraw-team": return ok({ impact: await withdrawTeam(input.teamId, input.reason, v, ip) });
    case "disqualify-team": return ok({ impact: await disqualifyTeam(input.teamId, input.reason, v, ip) });
    case "eliminate": await markEliminated(input.teamId, input.reason, v, ip); break;
    case "clear-review": await clearSquadReview(input.teamId, input.note, v); break;
    case "details": await setTeamDetails(input.teamId, { description: input.description }, v); break;
    case "manager": await assignManager(input.teamId, input.staffId, v, ip); break;
    case "submit": return ok(await submitRegistration("team", input.teamId, v, ip));
    case "submit-again": await submitSquadAgain(input.teamId, v, ip); break;
    case "resubmit": await resubmitSquad(input.teamId, input.response, v, ip); break;
    case "reopen": await reopenSquad(input.teamId, input.reason, v, ip); break;
    case "replace": return ok(await requestReplacement(input.teamId, input, v, ip), { status: 201 });
    case "replace-respond": await respondReplacement(input.requestId, input.response, v); break;
    case "replace-withdraw": await withdrawReplacement(input.requestId, v); break;
    case "approve": await approveSquad(input.teamId, input.notes ?? null, v, ip, input.override ? { reason: input.reason ?? "" } : undefined); break;
    case "reject": await rejectSquad(input.teamId, input.reason, v, ip); break;
    case "correction": {
      const d = input.deadline ? new Date(/T\d{2}:\d{2}$/.test(input.deadline) ? `${input.deadline}:00+05:30` : input.deadline) : null;
      if (d && Number.isNaN(d.getTime())) throw new ApiError(400, "Enter a valid deadline.", { deadline: "Invalid" });
      await requestSquadCorrection(input.teamId, input.message, d, v, ip); break;
    }
    case "lock": await lockSquad(input.teamId, v, ip); break;
    case "unlock": await unlockSquad(input.teamId, input.reason, v, ip); break;
    case "comment": await commentSquad(input.teamId, input.comment, v); break;
    case "decide-replacement": await decideReplacement(input.requestId, input.decision, input.note, v, ip); break;
  }
  return ok({ ok: true });
});

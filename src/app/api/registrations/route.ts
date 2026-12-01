import { z } from "zod";
import { route, ok, parseJson, clientIp } from "@/lib/api";
import { requireViewer } from "@/lib/registration-api";
import {
  acceptDeclaration, registerTeam, resubmitRegistration, saveAnswers, saveTeamDetails, startEntry, startInstitutionEntry, submitRegistration, teamMember, withdrawRegistration,
} from "@/lib/registration-service";
import { passStep } from "@/lib/registration-review";

const id = z.string().min(1).max(64);
const kind = z.enum(["entry", "team"]);
const schema = z.union([
  z.object({ op: z.literal("start"), eventId: id }),
  z.object({ op: z.literal("start-institution"), delegationId: id, studentId: id, eventId: id }),
  z.object({ op: z.literal("register-team"), eventId: id, name: z.string().trim().min(2, "Too short").max(60), shortName: z.string().trim().min(2, "2–5 letters").max(5, "2–5 letters"), delegationId: id.nullish(), coachName: z.string().max(80).nullish(), contactPhone: z.string().max(20).nullish() }),
  z.object({ op: z.literal("answers"), kind, id, answers: z.record(z.string().max(40), z.unknown()) }),
  z.object({ op: z.literal("team-details"), id, name: z.string().max(60).optional(), shortName: z.string().max(5).optional(), coachName: z.string().max(80).nullish(), contactPhone: z.string().max(20).nullish() }),
  z.object({ op: z.literal("member"), id, action: z.enum(["add", "remove", "captain"]), studentId: id.optional(), sportsId: z.string().max(30).optional() }),
  z.object({ op: z.literal("declare"), kind, id, requirementId: id }),
  z.object({ op: z.literal("submit"), kind, id }),
  z.object({ op: z.literal("resubmit"), kind, id, response: z.string().max(2000) }),
  z.object({ op: z.literal("withdraw"), kind, id, reason: z.string().max(500) }),
  z.object({ op: z.literal("confirm-institution"), kind, id, notes: z.string().max(1000).nullish() }),
]);

/** Applicant side of registrations: athletes for their own entries; institution representatives and team managers for
 *  their institution's. Every action re-checks ownership on the server. */
export const POST = route(async (req) => {
  const v = await requireViewer();
  const ip = clientIp(req);
  const input = await parseJson(req, schema);
  switch (input.op) {
    case "start":
      if (v.type !== "STUDENT") return ok({ error: "Athletes start their own registrations." }, { status: 403 });
      return ok(await startEntry(v.id, input.eventId, v, ip), { status: 201 });
    case "start-institution": return ok(await startInstitutionEntry(input.delegationId, input.studentId, input.eventId, v, ip), { status: 201 });
    case "register-team": return ok(await registerTeam(input, v, ip), { status: 201 });
    case "answers": return ok(await saveAnswers(input.kind, input.id, input.answers, v, ip));
    case "team-details": { const { op: _o, id: tid, ...data } = input; await saveTeamDetails(tid, data, v, ip); break; }
    case "member": await teamMember(input.id, input.action, { studentId: input.studentId, sportsId: input.sportsId }, v, ip); break;
    case "declare": return ok(await acceptDeclaration(input.kind, input.id, { requirementId: input.requirementId }, v, ip));
    case "submit": return ok(await submitRegistration(input.kind, input.id, v, ip));
    case "resubmit": return ok(await resubmitRegistration(input.kind, input.id, input.response, v, ip));
    case "withdraw": return ok(await withdrawRegistration(input.kind, input.id, input.reason, v, ip));
    case "confirm-institution": await passStep(input.kind, input.id, "INSTITUTION", input.notes ?? null, v, ip); break;
  }
  return ok({ ok: true });
});

import { z } from "zod";
import { route, ok, parseJson, clientIp } from "@/lib/api";
import { requireStaffApi, staffActor } from "@/lib/rbac";
import { managerAddPlayer, managerCreateTeam, managerRemovePlayer, managerSetCaptain, managerSubmitTeam, requestReplacement } from "@/lib/team-registration";

const sportsId = z.string().trim().min(6, "Enter the player's Sports ID").max(30);
const schema = z.union([
  z.object({ op: z.literal("create"), eventId: z.string().min(1), name: z.string().trim().min(2, "Too short").max(60), shortName: z.string().trim().min(2, "2–5 letters").max(5, "2–5 letters"), coachName: z.string().trim().max(80).nullish(), contactPhone: z.string().trim().max(20).nullish() }),
  z.object({ op: z.literal("add"), teamId: z.string().min(1), sportsId }),
  z.object({ op: z.literal("remove"), teamId: z.string().min(1), studentId: z.string().min(1) }),
  z.object({ op: z.literal("captain"), teamId: z.string().min(1), studentId: z.string().min(1) }),
  z.object({ op: z.literal("submit"), teamId: z.string().min(1) }),
  z.object({ op: z.literal("replace"), teamId: z.string().min(1), outStudentId: z.string().min(1), inSportsId: sportsId, reason: z.string().trim().max(500) }),
]);

/** Team managers: their own squads only (every function re-checks the team belongs to this manager). */
export const POST = route(async (req) => {
  const staff = await requireStaffApi(["TEAM_MANAGER"]);
  const actor = { ...staffActor(staff), type: "STAFF" as const, id: staff.id, name: staff.name, role: staff.role };
  const ip = clientIp(req);
  const input = await parseJson(req, schema);
  switch (input.op) {
    case "create": return ok({ id: (await managerCreateTeam({ eventId: input.eventId, name: input.name, shortName: input.shortName, coachName: input.coachName ?? null, contactPhone: input.contactPhone ?? null }, actor, ip)).id }, { status: 201 });
    case "add": await managerAddPlayer(input.teamId, input.sportsId, actor, ip); break;
    case "remove": await managerRemovePlayer(input.teamId, input.studentId, actor, ip); break;
    case "captain": await managerSetCaptain(input.teamId, input.studentId, actor, ip); break;
    case "submit": await managerSubmitTeam(input.teamId, actor, ip); break;
    case "replace": await requestReplacement(input.teamId, input.outStudentId, input.inSportsId, input.reason, actor, ip); break;
  }
  return ok({ ok: true });
});

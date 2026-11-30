import { z } from "zod";
import { route, ok, parseJson, clientIp, ApiError } from "@/lib/api";
import { requireStaffApi, staffActor } from "@/lib/rbac";
import { requirePermission } from "@/lib/permissions";
import { ATTENDANCE, athleteBySportsId, checkIn } from "@/lib/attendance";

const schema = z.object({
  subjectType: z.enum(["STUDENT", "TEAM", "OFFICIAL"]),
  subjectId: z.string().min(1).optional(),
  sportsId: z.string().max(30).optional(), // QR scan or typed Sports ID (athletes)
  status: z.enum(ATTENDANCE),
  method: z.enum(["QR", "MANUAL"]),
  notes: z.string().max(500).nullish(),
  equipmentOk: z.boolean().nullish(),
});

/** Match check-in. Needs CHECKIN in the match's tournament (venue staff, verification officers, referees, admins). */
export const POST = route<{ params: Promise<{ matchId: string }> }>(async (req, { params }) => {
  const { matchId } = await params;
  const staff = await requireStaffApi(["ADMIN", "OFFICIAL"]);
  await requirePermission(staff, "checkin.record", { matchId });
  const actor = { ...staffActor(staff), type: "STAFF" as const, id: staff.id, name: staff.name, role: staff.role };
  const input = await parseJson(req, schema);
  let subjectId = input.subjectId;
  if (!subjectId && input.subjectType === "STUDENT" && input.sportsId) subjectId = (await athleteBySportsId(input.sportsId))?.id;
  if (!subjectId) throw new ApiError(404, "No athlete with this Sports ID.", { sportsId: "Not found" });
  const row = await checkIn(matchId, { type: input.subjectType, id: subjectId }, input.status, input.method, { notes: input.notes, equipmentOk: input.equipmentOk }, actor, clientIp(req));
  return ok({ id: row.id, eligibilityRechecked: row.eligibilityRechecked });
});

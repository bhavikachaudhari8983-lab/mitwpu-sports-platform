import { z } from "zod";
import { route, ok, parseJson, clientIp } from "@/lib/api";
import { requireAnyStaffApi, staffActor } from "@/lib/rbac";
import { changeOwnPassword, revokeSessions } from "@/lib/accounts";

const schema = z.union([
  z.object({ op: z.literal("password"), current: z.string().min(1, "Enter your current password").max(100), password: z.string().max(100) }),
  z.object({ op: z.literal("sign-out-everywhere") }),
]);

/** The signed-in staff member's own account. */
export const POST = route(async (req) => {
  const staff = await requireAnyStaffApi();
  const ip = clientIp(req);
  const input = await parseJson(req, schema);
  if (input.op === "password") await changeOwnPassword(staff.id, input.current, input.password, ip);
  else await revokeSessions(staff.id, { ...staffActor(staff), type: "STAFF", id: staff.id, name: staff.name, role: staff.role }, ip);
  // Either way this session is now out of date: the page sends the person to sign in again.
  return ok({ ok: true, signInAgain: true });
});

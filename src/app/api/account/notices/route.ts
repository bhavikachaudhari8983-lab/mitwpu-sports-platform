import { route, ok } from "@/lib/api";
import { requireAnyStaffApi } from "@/lib/rbac";
import { markStaffNoticesRead } from "@/lib/staff-notifications";

/** Marks the signed-in staff member's notices as read. */
export const POST = route(async () => {
  const staff = await requireAnyStaffApi();
  await markStaffNoticesRead(staff.id);
  return ok({ ok: true });
});

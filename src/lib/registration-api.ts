// Who is calling a registration API: an athlete (student session) or a staff account. Both re-checked against the
// database on every request (rbac.ts).
import { ApiError } from "./api";
import { getSessionUser, requireAnyStaffApi, requireStudentApi } from "./rbac";
import type { Kind, Viewer } from "./registration-workflow";

export async function requireViewer(): Promise<Viewer> {
  const user = await getSessionUser();
  if (!user) throw new ApiError(401, "Please sign in.");
  if (user.role === "STUDENT") {
    const s = await requireStudentApi();
    return { type: "STUDENT", id: s.id, name: s.fullName ?? s.mobile ?? s.email ?? "Athlete" };
  }
  const staff = await requireAnyStaffApi();
  return { type: "STAFF", id: staff.id, name: staff.name, role: staff.role };
}
export function kindOf(k: string): Kind {
  if (k !== "entry" && k !== "team") throw new ApiError(404, "Registration not found.");
  return k;
}

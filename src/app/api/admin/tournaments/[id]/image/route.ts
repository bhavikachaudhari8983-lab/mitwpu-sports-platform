import { route, ok, ApiError, clientIp } from "@/lib/api";
import { requireStaffApi, staffActor } from "@/lib/rbac";
import { can } from "@/lib/permissions";
import { IMAGE_KINDS, setTournamentImage } from "@/lib/tournament-workflows";

/** Upload a tournament logo or banner (multipart: file, kind=logo|banner). */
export const POST = route<{ params: Promise<{ id: string }> }>(async (req, { params }) => {
  const { id } = await params;
  const staff = await requireStaffApi(["ADMIN", "OFFICIAL", "MEDICAL", "COACH"]);
  if (!(await can(staff, "tournaments.view", { tournamentId: id }))) throw new ApiError(404, "Tournament not found.");
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  const kind = String(form?.get("kind") ?? "");
  if (!(file instanceof File)) throw new ApiError(400, "Choose an image.");
  if (!(IMAGE_KINDS as readonly string[]).includes(kind)) throw new ApiError(400, "Say whether it is the logo or the banner.");
  await setTournamentImage(id, kind as "logo" | "banner", new Uint8Array(await file.arrayBuffer()), { ...staffActor(staff), type: "STAFF", id: staff.id, name: staff.name, role: staff.role }, clientIp(req));
  return ok({ ok: true }, { status: 201 });
});

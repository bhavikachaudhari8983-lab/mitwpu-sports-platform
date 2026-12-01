import { route, ok, ApiError, clientIp } from "@/lib/api";
import { requireStaffApi, staffActor } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { readStoredFile } from "@/lib/storage";
import { uploadRulebookFile } from "@/lib/tournament-settings";
import { can } from "@/lib/permissions";

/** Upload the official document (multipart "file"). */
export const POST = route<{ params: Promise<{ id: string }> }>(async (req, { params }) => {
  const { id } = await params;
  const staff = await requireStaffApi(["ADMIN", "OFFICIAL", "MEDICAL", "COACH"]);
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) throw new ApiError(400, "Choose the file.");
  await uploadRulebookFile(id, { data: new Uint8Array(await file.arrayBuffer()), name: file.name }, { ...staffActor(staff), type: "STAFF", id: staff.id, name: staff.name, role: staff.role }, clientIp(req));
  return ok({ ok: true }, { status: 201 });
});

/** Rulebooks are reference documents for staff: any signed-in staff member who can see a tournament using it, or the library. */
export const GET = route<{ params: Promise<{ id: string }> }>(async (_req, { params }) => {
  const { id } = await params;
  const staff = await requireStaffApi(["ADMIN", "OFFICIAL", "MEDICAL", "COACH"]);
  const rb = await prisma.rulebook.findUnique({ where: { id }, include: { tournaments: { select: { tournamentId: true } } } });
  if (!rb?.fileKey || !rb.fileMime) throw new ApiError(404, "No document.");
  let allowed = (await can(staff, "tournament_settings.manage_rulebooks")) || rb.uploadedById === staff.id;
  for (const t of rb.tournaments) if (!allowed && (await can(staff, "tournament_settings.view", { tournamentId: t.tournamentId }))) allowed = true;
  if (!allowed) throw new ApiError(404, "No document.");
  const data = await readStoredFile(rb.fileKey);
  return new Response(new Uint8Array(data), { headers: { "Content-Type": rb.fileMime, "Content-Disposition": `inline; filename="${(rb.fileName ?? "rulebook").replace(/"/g, "")}"`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
});

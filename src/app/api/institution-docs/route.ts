import { route, ok, ApiError, clientIp } from "@/lib/api";
import { requireAnyStaffApi, staffActor } from "@/lib/rbac";
import { rateLimit } from "@/lib/rate-limit";
import { uploadInstitutionDocument } from "@/lib/institution-documents";

/** Upload (multipart): file, type, and one of institutionId / representativeId / delegationId; optional replacesId. */
export const POST = route(async (req) => {
  const staff = await requireAnyStaffApi();
  const limit = rateLimit(`inst-upload:${staff.id}`, 30, 10 * 60_000);
  if (!limit.ok) throw new ApiError(429, "Too many uploads. Please wait a few minutes.");
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!form || !(file instanceof File)) throw new ApiError(400, "Choose a file to upload.");
  const str = (k: string) => { const v = form.get(k); return typeof v === "string" && v ? v.slice(0, 64) : null; };
  const doc = await uploadInstitutionDocument(
    { data: new Uint8Array(await file.arrayBuffer()), fileName: file.name, type: String(form.get("type") ?? ""), institutionId: str("institutionId"), representativeId: str("representativeId"), delegationId: str("delegationId"), replacesId: str("replacesId") },
    { ...staffActor(staff), type: "STAFF", id: staff.id, name: staff.name, role: staff.role }, clientIp(req),
  );
  return ok({ id: doc.id, name: doc.originalName, size: doc.size }, { status: 201 });
});

import { route, ok, clientIp, ApiError } from "@/lib/api";
import { kindOf, requireViewer } from "@/lib/registration-api";
import { uploadRegistrationDocument } from "@/lib/registration-service";

/** Upload one document for a registration (multipart: file + requirementId or fieldKey). Type and size are checked from
 *  the file's bytes on the server; files go to private storage only. */
export const POST = route<{ params: Promise<{ kind: string; id: string }> }>(async (req, { params }) => {
  const { kind, id } = await params;
  const v = await requireViewer();
  const fd = await req.formData().catch(() => null);
  const file = fd?.get("file");
  if (!fd || !(file instanceof File)) throw new ApiError(400, "Choose a file to upload.", { file: "Required" });
  if (file.size > 10 * 1024 * 1024) throw new ApiError(413, "The file is larger than 10 MB.");
  const requirementId = (fd.get("requirementId") as string | null) || null;
  const fieldKey = (fd.get("fieldKey") as string | null) || null;
  const data = new Uint8Array(await file.arrayBuffer());
  return ok(await uploadRegistrationDocument(kindOf(kind), id, { requirementId, fieldKey }, { data, name: file.name }, v, clientIp(req)), { status: 201 });
});

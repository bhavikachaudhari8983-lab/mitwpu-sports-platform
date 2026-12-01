import { route, ok, ApiError } from "@/lib/api";
import { requireViewer } from "@/lib/registration-api";
import { attachReplacementDocument } from "@/lib/squad-management";

/** Supporting document for a replacement request (private; opened through /api/registration-docs). */
export const POST = route<{ params: Promise<{ id: string }> }>(async (req, { params }) => {
  const { id } = await params;
  const v = await requireViewer();
  const fd = await req.formData().catch(() => null);
  const file = fd?.get("file");
  if (!(file instanceof File)) throw new ApiError(400, "Choose a file.", { file: "Required" });
  return ok(await attachReplacementDocument(id, { data: new Uint8Array(await file.arrayBuffer()), name: file.name }, v), { status: 201 });
});

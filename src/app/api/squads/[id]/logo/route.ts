import { route, ok, ApiError } from "@/lib/api";
import { requireViewer } from "@/lib/registration-api";
import { uploadLogo } from "@/lib/squad-management";

/** Upload the team logo / photo (team manager or institution only). */
export const POST = route<{ params: Promise<{ id: string }> }>(async (req, { params }) => {
  const { id } = await params;
  const v = await requireViewer();
  const fd = await req.formData().catch(() => null);
  const file = fd?.get("file");
  if (!(file instanceof File)) throw new ApiError(400, "Choose an image.", { file: "Required" });
  await uploadLogo(id, { data: new Uint8Array(await file.arrayBuffer()) }, v);
  return ok({ ok: true });
});

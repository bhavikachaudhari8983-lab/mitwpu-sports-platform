import { route, clientIp } from "@/lib/api";
import { requireAnyStaffApi, staffActor } from "@/lib/rbac";
import { openDocument } from "@/lib/institution-documents";

/** The only way to read an institution document: permission-checked and recorded. Never cached publicly. */
export const GET = route<{ params: Promise<{ id: string }> }>(async (req, { params }) => {
  const { id } = await params;
  const staff = await requireAnyStaffApi();
  const { doc, data } = await openDocument(id, { ...staffActor(staff), type: "STAFF", id: staff.id, name: staff.name, role: staff.role }, clientIp(req));
  return new Response(new Uint8Array(data), {
    headers: { "Content-Type": doc.mimeType, "Content-Length": String(data.length), "Content-Disposition": `inline; filename="${doc.originalName.replace(/"/g, "")}"`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
  });
});

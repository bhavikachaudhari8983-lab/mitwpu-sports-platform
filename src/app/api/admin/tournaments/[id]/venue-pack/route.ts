import { route, clientIp } from "@/lib/api";
import { requireStaffApi, staffActor } from "@/lib/rbac";
import { exportVenuePack } from "@/lib/venue";

/** Venue pack for offline venue mode. Global admins only: it carries officials' password hashes and an upload key. */
export const GET = route<{ params: Promise<{ id: string }> }>(async (req, { params }) => {
  const { id } = await params;
  const staff = await requireStaffApi(["ADMIN"]);
  const actor = { ...staffActor(staff), type: "STAFF" as const, id: staff.id, name: staff.name, role: staff.role };
  const pack = await exportVenuePack(id, actor, clientIp(req));
  return new Response(JSON.stringify(pack), {
    headers: { "Content-Type": "application/json", "Content-Disposition": `attachment; filename="venue-pack-${pack.tournament.slug}.json"`, "Cache-Control": "no-store" },
  });
});

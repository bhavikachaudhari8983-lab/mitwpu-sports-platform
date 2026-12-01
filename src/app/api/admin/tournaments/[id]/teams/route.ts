import { route, ok, clientIp } from "@/lib/api";
import { requireStaffApi } from "@/lib/rbac";
import { exportRosters, listTeams, type TeamFilters } from "@/lib/squad-management";

/** Teams of a tournament (JSON), or the rosters as CSV with ?export=csv (audited). */
export const GET = route<{ params: Promise<{ id: string }> }>(async (req, { params }) => {
  const { id } = await params;
  const staff = await requireStaffApi(["ADMIN", "OFFICIAL", "MEDICAL", "COACH"]);
  const v = { type: "STAFF" as const, id: staff.id, name: staff.name, role: staff.role };
  const u = new URL(req.url).searchParams;
  const f: TeamFilters = { q: u.get("q") || undefined, institutionId: u.get("institution") || undefined, sportId: u.get("sport") || undefined, eventId: u.get("event") || undefined, squad: u.get("squad") || undefined, eligibility: u.get("eligibility") || undefined, page: Number(u.get("page") ?? 1) || 1 };
  if (u.get("export") === "csv") {
    const { csv } = await exportRosters(id, f, v, clientIp(req));
    return new Response(`﻿${csv}`, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="rosters-${id}.csv"`, "Cache-Control": "private, no-store" } });
  }
  return ok(await listTeams(id, f, v));
});

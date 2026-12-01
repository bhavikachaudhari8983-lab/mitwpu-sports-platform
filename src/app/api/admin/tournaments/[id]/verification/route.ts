import { route, ok, clientIp } from "@/lib/api";
import { requireStaffApi } from "@/lib/rbac";
import { caseFiltersFrom, exportCases, listCases } from "@/lib/verification-actions";

/** Verification dashboard data (JSON), or the filtered report as CSV with ?export=csv (audited). */
export const GET = route<{ params: Promise<{ id: string }> }>(async (req, { params }) => {
  const { id } = await params;
  const staff = await requireStaffApi(["ADMIN", "OFFICIAL", "MEDICAL", "COACH"]);
  const v = { type: "STAFF" as const, id: staff.id, name: staff.name, role: staff.role };
  const u = new URL(req.url);
  const f = caseFiltersFrom(u.searchParams);
  if (u.searchParams.get("export") === "csv") {
    const { csv } = await exportCases(id, f, v, clientIp(req));
    return new Response(`﻿${csv}`, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="verification-${id}.csv"`, "Cache-Control": "private, no-store" } });
  }
  return ok(await listCases(id, f, v));
});

import { route, clientIp, ApiError } from "@/lib/api";
import { requireAnyStaffApi } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { exportRegistrations, type ListFilters } from "@/lib/registration-review";

/** An institution's own registrations for one tournament, as CSV (representatives with export permission only). */
export const GET = route(async (req) => {
  const staff = await requireAnyStaffApi();
  const u = new URL(req.url);
  const d = await prisma.delegation.findUnique({ where: { id: u.searchParams.get("delegation") ?? "" }, select: { tournamentId: true, institutionId: true } });
  if (!d) throw new ApiError(404, "Delegation not found.");
  const f: ListFilters = { status: u.searchParams.get("status") || "EVERYTHING" };
  const { csv } = await exportRegistrations({ tournamentId: d.tournamentId, institutionId: d.institutionId }, f, { type: "STAFF", id: staff.id, name: staff.name, role: staff.role }, clientIp(req));
  return new Response(`﻿${csv}`, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="institution-registrations.csv"`, "Cache-Control": "private, no-store" } });
});

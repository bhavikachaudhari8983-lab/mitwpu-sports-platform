import { route, clientIp, ApiError } from "@/lib/api";
import { requireStaffApi, staffActor } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { audit } from "@/lib/audit";
import { requirePermission } from "@/lib/permissions";
import { REPORTS, reportCsv, reportPdf, type ReportKind } from "@/lib/tournament-reports";

/** GET ?kind=participants|teams|…&format=csv|pdf. Needs EXPORT in this tournament (audit export also needs AUDIT_VIEW). Every export is logged. */
export const GET = route<{ params: Promise<{ id: string }> }>(async (req, { params }) => {
  const { id } = await params;
  const staff = await requireStaffApi(["ADMIN", "OFFICIAL", "MEDICAL", "COACH"]);
  const sp = new URL(req.url).searchParams;
  const kind = sp.get("kind") as ReportKind;
  const format = sp.get("format") === "pdf" ? "pdf" : "csv";
  if (!(REPORTS as readonly string[]).includes(kind)) throw new ApiError(400, "Unknown report");
  await requirePermission(staff, "reports.export", { tournamentId: id });
  if (kind === "audit") await requirePermission(staff, "audit_logs.view", { tournamentId: id });
  const t = await prisma.tournament.findUnique({ where: { id }, select: { slug: true, name: true } });
  if (!t) throw new ApiError(404, "Tournament not found");
  await audit({ actor: staffActor(staff), action: "DATA_EXPORTED", entityType: "Tournament", entityId: id, summary: `${t.name}: exported ${kind} (${format.toUpperCase()})`, ip: clientIp(req) });
  const name = `${t.slug}-${kind}-${new Date().toISOString().slice(0, 10)}.${format}`;
  if (format === "pdf") return new Response(Buffer.from(await reportPdf(id, kind)), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${name}"`, "Cache-Control": "no-store" } });
  return new Response(await reportCsv(id, kind), { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${name}"`, "Cache-Control": "no-store" } });
});

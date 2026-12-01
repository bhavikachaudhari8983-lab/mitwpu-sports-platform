import { route, ok, clientIp, ApiError } from "@/lib/api";
import { audit } from "@/lib/audit";
import { saveEvidence } from "@/lib/match-files";
import { requireAnyStaffApi } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { can } from "@/lib/permissions";
import { readStoredFile } from "@/lib/storage";

/** A protest's evidence or an incident's document: match staff and protest reviewers only. Never cached. */
export const GET = route<{ params: Promise<{ matchId: string; kind: string; id: string }> }>(async (_req, { params }) => {
  const { matchId, kind, id } = await params;
  const staff = await requireAnyStaffApi();
  const ok = (await can(staff, "disputes.manage", { matchId })) || (await can(staff, "matches.operate", { matchId })) || (await can(staff, "results.approve", { matchId }));
  if (!ok) throw new ApiError(404, "Not found");
  const row = kind === "dispute" ? await prisma.dispute.findUnique({ where: { id }, select: { matchId: true, evidenceKey: true, evidenceMime: true } }).then((d) => d && { matchId: d.matchId, key: d.evidenceKey, mime: d.evidenceMime })
    : kind === "incident" ? await prisma.matchIncident.findUnique({ where: { id }, select: { matchId: true, documentKey: true, documentMime: true } }).then((d) => d && { matchId: d.matchId, key: d.documentKey, mime: d.documentMime })
    : null;
  if (!row || row.matchId !== matchId || !row.key) throw new ApiError(404, "Not found");
  const data = await readStoredFile(row.key);
  return new Response(new Uint8Array(data), { headers: { "Content-Type": row.mime ?? "application/octet-stream", "Cache-Control": "private, no-store", "Content-Disposition": "inline", "X-Content-Type-Options": "nosniff" } });
});

/**
 * Attaches a document (photo / medical note / report, image or PDF up to 5 MB) to an incident of this match. Match staff
 * who record or review incidents only. A replaced document stays in storage and the change is audited.
 */
export const POST = route<{ params: Promise<{ matchId: string; kind: string; id: string }> }>(async (req, { params }) => {
  const { matchId, kind, id } = await params;
  if (kind !== "incident") throw new ApiError(404, "Not found");
  const staff = await requireAnyStaffApi();
  const allowed = (await can(staff, "matches.operate", { matchId })) || (await can(staff, "matches.score", { matchId })) || (await can(staff, "disputes.manage", { matchId }));
  if (!allowed) throw new ApiError(404, "Not found");
  const inc = await prisma.matchIncident.findUnique({ where: { id }, select: { matchId: true, documentKey: true, type: true } });
  if (!inc || inc.matchId !== matchId) throw new ApiError(404, "Incident not found");
  const fd = await req.formData().catch(() => null);
  const file = fd?.get("file");
  if (!(file instanceof File) || !file.size) throw new ApiError(400, "Choose a file.", { file: "Required" });
  const saved = await saveEvidence(new Uint8Array(await file.arrayBuffer()));
  await prisma.matchIncident.update({ where: { id }, data: { documentKey: saved.key, documentMime: saved.mime } });
  await audit({ actor: { type: "STAFF", id: staff.id, name: staff.name, role: staff.role }, action: "MATCH_INCIDENT", entityType: "Match", entityId: matchId, summary: `Document ${inc.documentKey ? "replaced" : "attached"} on a ${inc.type.toLowerCase().replace(/_/g, " ")} incident`, before: { documentKey: inc.documentKey }, after: { documentKey: saved.key }, ip: clientIp(req) });
  return ok({ ok: true });
});

import { ApiError, route } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { publicViewer } from "@/lib/public-viewer";
import { isPubliclyVisible } from "@/lib/public-portal";
import { readStoredFile } from "@/lib/storage";
import { publicRateLimit } from "@/lib/public-api";

/** An announcement's attachment, only while the announcement is published and its tournament visible. */
export const GET = route<{ params: Promise<{ id: string }> }>(async (req, { params }) => {
  publicRateLimit(req, 3);
  const a = await prisma.announcement.findUnique({ where: { id: (await params).id }, include: { tournament: { select: { status: true, registrationClosesAt: true, visibility: true } } } });
  const out = a && (a.status === "PUBLISHED" || (a.status === "SCHEDULED" && a.publishAt && a.publishAt <= new Date())) && a.audience === "EVERYONE";
  if (!a || !out || !a.attachmentKey || !a.tournament || !isPubliclyVisible(a.tournament, await publicViewer())) throw new ApiError(404, "Not found");
  const data = await readStoredFile(a.attachmentKey);
  return new Response(new Uint8Array(data), { headers: { "Content-Type": a.attachmentMime ?? "application/octet-stream", "Content-Disposition": `inline; filename="${(a.attachmentName ?? "attachment").replace(/[^\w .()-]/g, "_")}"`, "Cache-Control": "private, max-age=60", "X-Content-Type-Options": "nosniff" } });
});

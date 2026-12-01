import { ApiError, route } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { publicViewer } from "@/lib/public-viewer";
import { resolveTournament } from "@/lib/public-portal";
import { latestPublished, type ConfigSnapshot } from "@/lib/tournament-config-versions";
import { readStoredFile } from "@/lib/storage";
import { publicRateLimit } from "@/lib/public-api";

/**
 * A rulebook attached to a visible tournament's PUBLISHED settings, verified or approved, when the tournament makes
 * documents public. Anything else is "not found" (no hint that a file exists).
 */
export const GET = route<{ params: Promise<{ slug: string; id: string }> }>(async (req, { params }) => {
  publicRateLimit(req, 3);
  const { slug, id } = await params;
  const r = await resolveTournament(slug, await publicViewer());
  if (!r || "redirect" in r || !r.access.cfg.showDocuments) throw new ApiError(404, "Not found");
  const pub = await latestPublished(r.access.t.id);
  const entry = pub ? (JSON.parse(pub.snapshot) as ConfigSnapshot).rulebooks.find((x) => x.id === id && ["VERIFIED", "APPROVED"].includes(String(x.status))) : null;
  if (!entry) throw new ApiError(404, "Not found");
  const rb = await prisma.rulebook.findUnique({ where: { id: entry.rulebookId }, select: { fileKey: true, fileMime: true, fileName: true, status: true } });
  if (!rb?.fileKey || !["VERIFIED", "APPROVED", "SUPERSEDED"].includes(rb.status)) throw new ApiError(404, "Not found");
  const data = await readStoredFile(rb.fileKey);
  return new Response(new Uint8Array(data), { headers: { "Content-Type": rb.fileMime ?? "application/pdf", "Content-Disposition": `inline; filename="${(rb.fileName ?? "rulebook.pdf").replace(/[^\w .-]/g, "_")}"`, "Cache-Control": "public, max-age=300", "X-Content-Type-Options": "nosniff" } });
});

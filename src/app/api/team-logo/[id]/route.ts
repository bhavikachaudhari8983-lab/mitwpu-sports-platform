import { route, ApiError } from "@/lib/api";
import { prisma } from "@/lib/prisma";

/** A team's logo (images only, checked on upload). Logos are shown with the team on public pages, so no sign-in is needed. */
export const GET = route<{ params: Promise<{ id: string }> }>(async (_req, { params }) => {
  const { id } = await params;
  const t = await prisma.team.findUnique({ where: { id }, select: { logoKey: true, logoMime: true, tournament: { select: { status: true, registrationClosesAt: true, visibility: true } } } });
  if (!t?.logoKey || !t.logoMime) throw new ApiError(404, "No logo.");
  // Part 10: a team of a non-public tournament shows its logo only to signed-in people (its staff, manager, players).
  const { isPubliclyVisible } = await import("@/lib/public-portal");
  const { publicViewer } = await import("@/lib/public-viewer");
  const viewer = await publicViewer();
  if (t.tournament && !isPubliclyVisible(t.tournament, viewer) && !viewer) throw new ApiError(404, "No logo.");
  const { readStoredFile } = await import("@/lib/storage");
  const data = await readStoredFile(t.logoKey);
  return new Response(new Uint8Array(data), { headers: { "Content-Type": t.logoMime, "Cache-Control": !t.tournament || isPubliclyVisible(t.tournament, null) ? "public, max-age=300" : "private, no-store", "X-Content-Type-Options": "nosniff" } });
});

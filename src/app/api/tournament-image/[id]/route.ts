import { prisma } from "@/lib/prisma";
import { readStoredFile } from "@/lib/storage";
import { getSessionUser } from "@/lib/rbac";
import { can } from "@/lib/permissions";
import { PUBLIC_STATUSES, fromLegacyStatus } from "@/lib/tournament-lifecycle";
import { visibleToPublic } from "@/lib/tournament-workflows";
import { publicViewer } from "@/lib/public-viewer";

/** Tournament logo / banner (?kind=logo|banner). Shown when the tournament's public page may be seen, or to its staff. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const kind = new URL(req.url).searchParams.get("kind") === "banner" ? "banner" : "logo";
  const t = await prisma.tournament.findUnique({ where: { id }, select: { status: true, registrationClosesAt: true, visibility: true, logoKey: true, logoMime: true, bannerKey: true, bannerMime: true } });
  const key = kind === "logo" ? t?.logoKey : t?.bannerKey;
  const mime = kind === "logo" ? t?.logoMime : t?.bannerMime;
  if (!t || !key || !mime) return new Response("Not found", { status: 404 });
  const isPublic = PUBLIC_STATUSES.includes(fromLegacyStatus(t.status, t.registrationClosesAt)) && visibleToPublic(t.visibility, await publicViewer());
  if (!isPublic) {
    const u = await getSessionUser();
    if (!u || u.role === "STUDENT" || !(await can({ id: u.id, role: u.role }, "tournaments.view", { tournamentId: id }))) return new Response("Not found", { status: 404 });
  }
  const data = await readStoredFile(key).catch(() => null);
  if (!data) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(data), { headers: { "Content-Type": mime, "Cache-Control": isPublic ? "public, max-age=300" : "private, no-store", "X-Content-Type-Options": "nosniff" } });
}

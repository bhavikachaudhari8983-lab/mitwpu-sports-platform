import { z } from "zod";
import { route, ok, parseJson, clientIp, ApiError } from "@/lib/api";
import { requireAnyStaffApi } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { audit } from "@/lib/audit";
import { myTournamentIds, requirePermission } from "@/lib/permissions";
import { portalSchema } from "@/lib/public-portal";
import { ANNOUNCEMENT_CATEGORIES, ANNOUNCEMENT_PRIORITIES, attachToAnnouncement, createTournamentAnnouncement, editTournamentAnnouncement, setAnnouncementStatus } from "@/lib/announcements";
import { parseIstLocal } from "@/lib/tournaments";

const id = z.string().min(1).max(64);
const local = z.union([z.literal(""), z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "Enter a date and time")]);
const fields = { title: z.string().trim().max(200), body: z.string().trim().max(10000), category: z.enum(ANNOUNCEMENT_CATEGORIES), priority: z.enum(ANNOUNCEMENT_PRIORITIES) };
const schema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("portal"), config: z.preprocess((v) => (v && typeof v === "object" ? Object.fromEntries(Object.entries(v as Record<string, unknown>).filter(([, x]) => x !== null && x !== "" && x !== undefined)) : v), portalSchema) }),
  z.object({ op: z.literal("announce"), ...fields, publish: z.enum(["DRAFT", "NOW", "SCHEDULE"]), publishAt: local.optional() }),
  z.object({ op: z.literal("announce-edit"), announcementId: id, ...fields }),
  z.object({ op: z.literal("announce-status"), announcementId: id, to: z.enum(["PUBLISHED", "SCHEDULED", "UNPUBLISHED", "DRAFT"]), publishAt: local.optional() }),
]);

/** Organisers: what the public page shows, and the tournament's announcements (drafts, scheduled, published). */
export const POST = route<{ params: Promise<{ id: string }> }>(async (req, { params }) => {
  const { id: tournamentId } = await params;
  const staff = await requireAnyStaffApi();
  const mine = await myTournamentIds(staff);
  if (!(await prisma.tournament.findUnique({ where: { id: tournamentId }, select: { id: true } })) || (mine !== "ALL" && !mine.includes(tournamentId))) throw new ApiError(404, "Tournament not found");
  const actor = { type: "STAFF" as const, id: staff.id, name: staff.name, role: staff.role };
  const ip = clientIp(req);
  if ((req.headers.get("content-type") ?? "").startsWith("multipart/form-data")) {
    await requirePermission(staff, "announcements.publish", { tournamentId });
    const fd = await req.formData();
    const file = fd.get("file"), aid = String(fd.get("announcementId") ?? "");
    if (!(file instanceof File) || !file.size) throw new ApiError(400, "Choose a file.", { file: "Required" });
    await attachToAnnouncement(aid, tournamentId, { data: new Uint8Array(await file.arrayBuffer()), name: file.name }, actor, ip);
    return ok({ ok: true });
  }
  const input = await parseJson(req, schema);
  switch (input.op) {
    case "portal": {
      await requirePermission(staff, "tournaments.manage_visibility", { tournamentId });
      const before = await prisma.tournamentSettings.findUnique({ where: { tournamentId }, select: { publicPortal: true } });
      const json = JSON.stringify(input.config);
      await prisma.tournamentSettings.upsert({ where: { tournamentId }, create: { tournamentId, publicPortal: json }, update: { publicPortal: json } });
      await audit({ actor, action: "COMPETITION_CHANGED", entityType: "Tournament", entityId: tournamentId, summary: "Public page settings changed (teams, rosters, participants, results, documents, indexing)", before: { publicPortal: before?.publicPortal ?? "{}" }, after: { publicPortal: json }, ip });
      break;
    }
    case "announce": {
      await requirePermission(staff, "announcements.publish", { tournamentId });
      const a = await createTournamentAnnouncement(tournamentId, { title: input.title, body: input.body, category: input.category, priority: input.priority, publish: input.publish, publishAt: parseIstLocal(input.publishAt || null) }, actor, ip);
      return ok({ id: a.id });
    }
    case "announce-edit":
      await requirePermission(staff, "announcements.publish", { tournamentId });
      await editTournamentAnnouncement(input.announcementId, tournamentId, { title: input.title, body: input.body, category: input.category, priority: input.priority }, actor, ip);
      break;
    case "announce-status":
      await requirePermission(staff, "announcements.publish", { tournamentId });
      await setAnnouncementStatus(input.announcementId, tournamentId, input.to, parseIstLocal(input.publishAt || null), actor, ip);
      break;
  }
  return ok({ ok: true });
});

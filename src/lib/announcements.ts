// Role-targeted notices. Shown in-app; optionally also sent by SMS / WhatsApp through the messaging service.
import type { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { audit, type Actor } from "./audit";
import { ApiError } from "./api";
import { messagingService, type MessageChannel } from "@/services";
import type { Audience, Role } from "./constants";

const STAFF_AUDIENCE: Partial<Record<Audience, Role>> = { OFFICIALS: "OFFICIAL", COACHES: "COACH", MEDICAL: "MEDICAL" };

function studentFilter(audience: Audience, eventId: string | null): Prisma.StudentWhereInput | null {
  if (audience === "EVERYONE" || audience === "ATHLETES") return { status: "APPROVED" };
  if (audience === "EVENT") return { status: "APPROVED", registrations: { some: { eventId: eventId ?? "" } } };
  if (audience === "CAPTAINS") return { status: "APPROVED", captainOf: { some: {} } };
  return null;
}

export async function sendAnnouncement(input: { title: string; body: string; audience: Audience; eventId: string | null; channels: MessageChannel[] }, actor: Actor & { type: "STAFF" }, ip: string | null) {
  if (input.audience === "EVENT" && !input.eventId) throw new ApiError(400, "Choose the event.", { eventId: "Choose the event" });
  const sf = studentFilter(input.audience, input.eventId);
  const students = sf ? await prisma.student.findMany({ where: sf, select: { mobile: true } }) : [];
  const role = STAFF_AUDIENCE[input.audience];
  const staff = role ? await prisma.staffUser.count({ where: { role, active: true } }) : input.audience === "EVERYONE" ? await prisma.staffUser.count({ where: { active: true } }) : 0;
  const mobiles = students.map((s) => s.mobile).filter((m): m is string => !!m);
  const text = `${input.title}: ${input.body}`.slice(0, 300);
  for (const channel of input.channels) if (mobiles.length) await messagingService.broadcast({ channel, to: mobiles, text });
  const a = await prisma.announcement.create({
    data: { title: input.title, body: input.body, audience: input.audience, eventId: input.eventId, channels: ["IN_APP", ...input.channels].join(","), recipients: students.length + staff, createdById: actor.id, createdByName: actor.name },
  });
  await audit({ actor, action: "ANNOUNCEMENT_SENT", entityType: "Announcement", entityId: a.id, summary: `Announcement “${input.title}” to ${input.audience.toLowerCase()} (${students.length + staff} people${input.channels.length ? `, also ${input.channels.join(" + ")}` : ""})`, ip });
  return a;
}

/** Only announcements that are out: published, or scheduled and due (drafts and unpublished ones never reach anyone). */
const LIVE_NOW = (): Prisma.AnnouncementWhereInput => ({ OR: [{ status: "PUBLISHED" }, { status: "SCHEDULED", publishAt: { lte: new Date() } }] });

/** Notices for one student, newest first. */
export async function announcementsForStudent(studentId: string, take = 5) {
  const s = await prisma.student.findUnique({ where: { id: studentId }, select: { status: true, registrations: { select: { eventId: true } }, captainOf: { select: { id: true } } } });
  if (!s || s.status !== "APPROVED") return [];
  const or: Prisma.AnnouncementWhereInput[] = [{ audience: "EVERYONE" }, { audience: "ATHLETES" }, { audience: "EVENT", eventId: { in: s.registrations.map((r) => r.eventId) } }];
  if (s.captainOf.length) or.push({ audience: "CAPTAINS" });
  return prisma.announcement.findMany({ where: { OR: or, AND: [LIVE_NOW()] }, orderBy: { createdAt: "desc" }, take, include: { event: { select: { name: true } } } });
}

/** Notices for a staff role, newest first. */
export async function announcementsForStaff(role: Role, take = 5) {
  const mine = Object.entries(STAFF_AUDIENCE).find(([, r]) => r === role)?.[0];
  return prisma.announcement.findMany({ where: { audience: { in: ["EVERYONE", ...(mine ? [mine] : [])] }, AND: [LIVE_NOW()] }, orderBy: { createdAt: "desc" }, take });
}

// ---------------------------------------------------------------- Part 10: tournament announcements (public portal)
export const ANNOUNCEMENT_CATEGORIES = ["GENERAL", "SCHEDULE", "VENUE", "REGISTRATION", "POSTPONEMENT", "NOTICE"] as const;
export const ANNOUNCEMENT_CATEGORY_LABEL: Record<string, string> = { GENERAL: "General", SCHEDULE: "Schedule update", VENUE: "Venue change", REGISTRATION: "Registration", POSTPONEMENT: "Postponement", NOTICE: "Important notice" };
export const ANNOUNCEMENT_PRIORITIES = ["NORMAL", "IMPORTANT", "URGENT"] as const;
export type TournamentAnnouncementInput = { title: string; body: string; category: (typeof ANNOUNCEMENT_CATEGORIES)[number]; priority: (typeof ANNOUNCEMENT_PRIORITIES)[number]; publish: "DRAFT" | "NOW" | "SCHEDULE"; publishAt?: Date | null };
type StaffActor = Actor & { type: "STAFF" };

async function revision(a: { id: string; title: string; body: string; status: string }, action: string, actor: StaffActor) {
  await prisma.announcementRevision.create({ data: { announcementId: a.id, action, title: a.title, body: a.body, status: a.status, actorId: actor.id, actorName: actor.name } });
}
function validate(input: TournamentAnnouncementInput) {
  if (input.title.trim().length < 3) throw new ApiError(400, "Give a title.", { title: "Required" });
  if (input.body.trim().length < 3) throw new ApiError(400, "Write the announcement.", { body: "Required" });
  if (input.publish === "SCHEDULE" && (!input.publishAt || input.publishAt.getTime() <= Date.now())) throw new ApiError(400, "Choose a publication time in the future.", { publishAt: "In the future" });
}

/** Creates a tournament announcement as a draft, published now, or scheduled. Every step is in its revision history. */
export async function createTournamentAnnouncement(tournamentId: string, input: TournamentAnnouncementInput, actor: StaffActor, ip: string | null) {
  validate(input);
  const status = input.publish === "NOW" ? "PUBLISHED" : input.publish === "SCHEDULE" ? "SCHEDULED" : "DRAFT";
  const a = await prisma.announcement.create({ data: { tournamentId, title: input.title.trim(), body: input.body.trim(), audience: "EVERYONE", category: input.category, priority: input.priority, status, publishAt: input.publish === "SCHEDULE" ? input.publishAt! : null, publishedAt: status === "PUBLISHED" ? new Date() : null, createdById: actor.id, createdByName: actor.name, updatedById: actor.id, updatedByName: actor.name } });
  await revision(a, status === "PUBLISHED" ? "PUBLISHED" : status === "SCHEDULED" ? "SCHEDULED" : "CREATED", actor);
  await audit({ actor, action: "ANNOUNCEMENT_SENT", entityType: "Announcement", entityId: a.id, summary: `Tournament announcement “${a.title}” ${status === "PUBLISHED" ? "published" : status === "SCHEDULED" ? `scheduled for ${a.publishAt!.toISOString()}` : "saved as a draft"}`, ip });
  return a;
}

async function loadOwned(id: string, tournamentId: string) {
  const a = await prisma.announcement.findUnique({ where: { id } });
  if (!a || a.tournamentId !== tournamentId) throw new ApiError(404, "Announcement not found");
  return a;
}

/** Edits title / content / category / priority. The previous text is kept in the revision history. */
export async function editTournamentAnnouncement(id: string, tournamentId: string, input: Omit<TournamentAnnouncementInput, "publish" | "publishAt">, actor: StaffActor, ip: string | null) {
  const a = await loadOwned(id, tournamentId);
  validate({ ...input, publish: "DRAFT" });
  const u = await prisma.announcement.update({ where: { id }, data: { title: input.title.trim(), body: input.body.trim(), category: input.category, priority: input.priority, updatedById: actor.id, updatedByName: actor.name } });
  await revision(u, "EDITED", actor);
  await audit({ actor, action: "ANNOUNCEMENT_SENT", entityType: "Announcement", entityId: id, summary: `Announcement “${u.title}” edited`, before: { title: a.title, body: a.body }, after: { title: u.title, body: u.body }, ip });
}

/** Publish now, schedule, or unpublish (taken off the public pages; kept with its history). */
export async function setAnnouncementStatus(id: string, tournamentId: string, to: "PUBLISHED" | "SCHEDULED" | "UNPUBLISHED" | "DRAFT", publishAt: Date | null, actor: StaffActor, ip: string | null) {
  const a = await loadOwned(id, tournamentId);
  if (to === "SCHEDULED" && (!publishAt || publishAt.getTime() <= Date.now())) throw new ApiError(400, "Choose a publication time in the future.", { publishAt: "In the future" });
  const u = await prisma.announcement.update({ where: { id }, data: { status: to, publishAt: to === "SCHEDULED" ? publishAt : a.publishAt, publishedAt: to === "PUBLISHED" ? new Date() : a.publishedAt, updatedById: actor.id, updatedByName: actor.name } });
  await revision(u, to === "PUBLISHED" ? "PUBLISHED" : to === "SCHEDULED" ? "SCHEDULED" : to === "UNPUBLISHED" ? "UNPUBLISHED" : "EDITED", actor);
  await audit({ actor, action: "ANNOUNCEMENT_SENT", entityType: "Announcement", entityId: id, summary: `Announcement “${a.title}”: ${a.status.toLowerCase()} → ${to.toLowerCase()}`, ip });
}

/** Attaches a public file (image or PDF, up to 5 MB) to an announcement. Served only while the announcement is public. */
export async function attachToAnnouncement(id: string, tournamentId: string, file: { data: Uint8Array; name: string }, actor: StaffActor, ip: string | null) {
  const a = await loadOwned(id, tournamentId);
  const { saveEvidence } = await import("./match-files");
  const saved = await saveEvidence(file.data);
  const name = file.name.replace(/[^\w .()-]/g, "_").slice(0, 100) || "attachment";
  const u = await prisma.announcement.update({ where: { id }, data: { attachmentKey: saved.key, attachmentMime: saved.mime, attachmentName: name, updatedById: actor.id, updatedByName: actor.name } });
  await revision(u, "ATTACHMENT", actor);
  await audit({ actor, action: "ANNOUNCEMENT_SENT", entityType: "Announcement", entityId: id, summary: `Attachment ${a.attachmentKey ? "replaced" : "added"} on “${a.title}”`, ip });
}

/** All announcements of a tournament for its organisers (any status), with history. */
export async function tournamentAnnouncementsAdmin(tournamentId: string) {
  return prisma.announcement.findMany({ where: { tournamentId }, include: { revisions: { orderBy: { createdAt: "desc" } } }, orderBy: { createdAt: "desc" } });
}

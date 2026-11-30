// Entries (one athlete in one event, or one team in one event): statuses, registration numbers, history, waitlist.
// A student's profile is verified once (identity, age, documents); each entry then has its own status, so an
// organiser can waitlist one event, reject another and approve a third for the same athlete.
// (Relative imports only.)
import { randomBytes } from "node:crypto";
import { prisma } from "./prisma";
import { ApiError } from "./api";
import { audit, type Actor } from "./audit";
import { notifyStudent } from "./notifications";

export const ENTRY_STATUSES = ["SUBMITTED", "PENDING_VERIFICATION", "APPROVED", "REJECTED", "INCOMPLETE", "WAITLISTED", "WITHDRAWN", "DISQUALIFIED"] as const;
export type EntryStatus = (typeof ENTRY_STATUSES)[number];
export const ENTRY_LABEL: Record<EntryStatus, string> = {
  SUBMITTED: "Submitted", PENDING_VERIFICATION: "Pending verification", APPROVED: "Approved", REJECTED: "Rejected", INCOMPLETE: "Incomplete",
  WAITLISTED: "Waitlisted", WITHDRAWN: "Withdrawn", DISQUALIFIED: "Disqualified",
};

/** Allowed moves. Reasons are required for every move that isn't a plain approval or submission. */
const MOVES: Record<EntryStatus, readonly EntryStatus[]> = {
  SUBMITTED: ["PENDING_VERIFICATION", "APPROVED", "REJECTED", "INCOMPLETE", "WAITLISTED", "WITHDRAWN"],
  PENDING_VERIFICATION: ["APPROVED", "REJECTED", "INCOMPLETE", "WAITLISTED", "WITHDRAWN"],
  INCOMPLETE: ["PENDING_VERIFICATION", "REJECTED", "WITHDRAWN"],
  WAITLISTED: ["APPROVED", "REJECTED", "WITHDRAWN"],
  APPROVED: ["WITHDRAWN", "DISQUALIFIED", "WAITLISTED"],
  REJECTED: ["PENDING_VERIFICATION"], // reopened after a correction
  WITHDRAWN: [],
  DISQUALIFIED: [],
};
export function canMoveEntry(from: string, to: string): boolean {
  return (MOVES[from as EntryStatus] ?? []).includes(to as EntryStatus);
}
const needsReason = (to: EntryStatus) => !["APPROVED", "PENDING_VERIFICATION"].includes(to);

/** REG-26-XXXXXX, unique. */
export async function newRegNumber(kind: "REG" | "TEAM" = "REG"): Promise<string> {
  const yy = String(new Date().getFullYear()).slice(2);
  for (let i = 0; i < 20; i++) {
    const code = `${kind}-${yy}-${randomBytes(4).toString("base64url").replace(/[^A-Z0-9]/gi, "").toUpperCase().slice(0, 6).padEnd(6, "X")}`;
    const hit = kind === "REG" ? await prisma.registration.findUnique({ where: { regNumber: code } }) : await prisma.team.findUnique({ where: { regNumber: code } });
    if (!hit) return code;
  }
  throw new ApiError(500, "Couldn't create a registration number. Try again.");
}

/** Gives registration numbers to entries that don't have one (on submission). */
export async function ensureRegNumbers(studentId: string) {
  for (const r of await prisma.registration.findMany({ where: { studentId, regNumber: null } })) {
    await prisma.registration.update({ where: { id: r.id }, data: { regNumber: await newRegNumber() } });
  }
}

/** Organiser changes one entry's status, with history, audit and a message to the athlete. */
export async function setEntryStatus(registrationId: string, to: EntryStatus, reason: string | null, actor: Actor & { type: "STAFF" }, ip: string | null) {
  const r = await prisma.registration.findUnique({ where: { id: registrationId }, include: { event: { include: { sport: true } }, student: true } });
  if (!r) throw new ApiError(404, "Entry not found");
  if (r.status === to) return;
  if (!canMoveEntry(r.status, to)) throw new ApiError(409, `An entry that is ${ENTRY_LABEL[r.status as EntryStatus] ?? r.status} can't become ${ENTRY_LABEL[to]}.`);
  const why = reason?.trim() || null;
  if (needsReason(to) && (!why || why.length < 5)) throw new ApiError(400, "Give a reason (at least 5 characters). The athlete sees it.", { reason: "Required" });
  if (to === "APPROVED") {
    if (r.student.status !== "APPROVED") throw new ApiError(409, "Verify and approve the athlete's profile first. Unverified athletes can't be approved into an event.");
    if (r.event.maxEntries != null) {
      const approved = await prisma.registration.count({ where: { eventId: r.eventId, status: "APPROVED" } });
      if (approved >= r.event.maxEntries) throw new ApiError(409, `${r.event.name} is full (${r.event.maxEntries}). Waitlist this entry instead.`);
    }
  }
  if (to === "DISQUALIFIED") {
    const live = await prisma.match.count({ where: { eventId: r.eventId, status: "LIVE", OR: [{ homeStudentId: r.studentId }, { awayStudentId: r.studentId }] } });
    if (live) throw new ApiError(409, "This athlete is in a live match. Finish or interrupt it first.");
  }
  await prisma.$transaction([
    prisma.registration.update({ where: { id: r.id }, data: { status: to, statusReason: why } }),
    prisma.registrationHistory.create({ data: { registrationId: r.id, fromStatus: r.status, toStatus: to, reason: why, actorId: actor.id, actorName: actor.name } }),
  ]);
  await audit({ actor, action: "STATUS_CHANGED", studentId: r.studentId, entityType: "Registration", entityId: r.id, summary: `${r.event.sport.name} · ${r.event.name}: entry ${ENTRY_LABEL[r.status as EntryStatus] ?? r.status} → ${ENTRY_LABEL[to]}`, before: { status: r.status }, after: { status: to }, reason: why, ip });
  await notifyStudent(r.studentId, "ENTRY_STATUS", {
    title: `${r.event.sport.name} · ${r.event.name}: ${ENTRY_LABEL[to]}`,
    body: `Your entry${r.regNumber ? ` ${r.regNumber}` : ""} is now ${ENTRY_LABEL[to].toLowerCase()}.${why ? ` Reason: ${why}` : ""}`,
    link: "/status",
  });
  // A place opened up: tell the organiser the first waitlisted entry can be approved (never approved automatically).
  if ((to === "WITHDRAWN" || to === "DISQUALIFIED" || to === "REJECTED") && r.status === "APPROVED") {
    const next = await prisma.registration.findFirst({ where: { eventId: r.eventId, status: "WAITLISTED" }, orderBy: { createdAt: "asc" } });
    if (next) await audit({ actor: { type: "SYSTEM" }, action: "STATUS_CHANGED", entityType: "Registration", entityId: next.id, studentId: next.studentId, summary: `A place opened in ${r.event.name}: the first waitlisted entry can now be approved` });
  }
}

/** When an athlete's profile is approved, entries waiting for verification become APPROVED (or WAITLISTED if full). */
export async function approveEntriesAfterVerification(studentId: string, actor: Actor & { type: "STAFF" }) {
  const regs = await prisma.registration.findMany({ where: { studentId, status: { in: ["SUBMITTED", "PENDING_VERIFICATION"] } }, include: { event: true } });
  for (const r of regs) {
    let to: EntryStatus = "APPROVED";
    if (r.event.maxEntries != null && (await prisma.registration.count({ where: { eventId: r.eventId, status: "APPROVED" } })) >= r.event.maxEntries) to = "WAITLISTED";
    await prisma.$transaction([
      prisma.registration.update({ where: { id: r.id }, data: { status: to, statusReason: to === "WAITLISTED" ? "Event full: you're on the waitlist" : null } }),
      prisma.registrationHistory.create({ data: { registrationId: r.id, fromStatus: r.status, toStatus: to, reason: "Profile verified and approved", actorId: actor.id, actorName: actor.name } }),
    ]);
  }
}

/** On submission: entries get numbers and wait for verification. */
export async function entriesSubmitted(studentId: string) {
  await ensureRegNumbers(studentId);
  const regs = await prisma.registration.findMany({ where: { studentId, status: "SUBMITTED" } });
  for (const r of regs) {
    await prisma.$transaction([
      prisma.registration.update({ where: { id: r.id }, data: { status: "PENDING_VERIFICATION" } }),
      prisma.registrationHistory.create({ data: { registrationId: r.id, fromStatus: "SUBMITTED", toStatus: "PENDING_VERIFICATION", reason: "Registration submitted", actorName: "System" } }),
    ]);
  }
}

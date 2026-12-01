// Entries (one athlete in one event). Since Part 5 every status change goes through the registration workflow
// (registration-workflow.ts / registration-review.ts); this file keeps the older entry points used by the athlete
// wizard, the desk and the admin athlete page, and maps them onto that workflow.
// (Relative imports only.)
import { randomBytes } from "node:crypto";
import { prisma } from "./prisma";
import { ApiError } from "./api";
import type { Actor } from "./audit";
import { REG_LABEL, REG_STATUSES, announce, canMove, findSubject, transition, type RegStatus, type Viewer } from "./registration-workflow";

export const ENTRY_STATUSES = REG_STATUSES;
export type EntryStatus = RegStatus;
export const ENTRY_LABEL: Record<string, string> = { ...REG_LABEL, PENDING_VERIFICATION: "Pending review", INCOMPLETE: "Pending documents" };
/** Moves offered on the admin athlete page (those needing more input — corrections, missing documents — are made on
 *  the registration review page). */
const DIRECT = new Set<string>(["APPROVED", "REJECTED", "WAITLISTED", "WITHDRAWN", "CANCELLED", "DISQUALIFIED", "PENDING_REVIEW"]);
export function canMoveEntry(from: string, to: string): boolean {
  return DIRECT.has(to) && canMove(from === "PENDING_VERIFICATION" ? "PENDING_REVIEW" : from === "INCOMPLETE" ? "PENDING_DOCUMENTS" : from, to);
}

/** REG-26-XXXXXX / TEAM-26-XXXXXX, unique. */
export async function newRegNumber(kind: "REG" | "TEAM" = "REG"): Promise<string> {
  const yy = String(new Date().getFullYear()).slice(2);
  for (let i = 0; i < 20; i++) {
    const code = `${kind}-${yy}-${randomBytes(4).toString("base64url").replace(/[^A-Z0-9]/gi, "").toUpperCase().slice(0, 6).padEnd(6, "X")}`;
    const hit = kind === "REG" ? await prisma.registration.findUnique({ where: { regNumber: code } }) : await prisma.team.findUnique({ where: { regNumber: code } });
    if (!hit) return code;
  }
  throw new ApiError(500, "Couldn't create a registration number. Try again.");
}

const asViewer = (a: Actor & { type: "STAFF" }): Viewer => ({ type: "STAFF", id: a.id, name: a.name, role: a.role });

/** Staff decision on one entry (admin athlete page). Each move uses the workflow action with its own permission. */
export async function setEntryStatus(registrationId: string, to: string, reason: string | null, actor: Actor & { type: "STAFF" }, ip: string | null) {
  return decide("entry", registrationId, to, reason, actor, ip);
}
export async function decide(kind: "entry" | "team", id: string, to: string, reason: string | null, actor: Actor & { type: "STAFF" }, ip: string | null) {
  const r = await import("./registration-review");
  const v = asViewer(actor);
  const why = reason?.trim() ?? "";
  switch (to) {
    case "APPROVED": return r.approveRegistration(kind, id, why || null, v, ip);
    case "REJECTED": return r.rejectRegistration(kind, id, why, v, ip);
    case "WAITLISTED": return r.waitlistRegistration(kind, id, why, v, ip);
    case "WITHDRAWN": return r.withdrawOnBehalf(kind, id, why, v, ip);
    case "CANCELLED": return r.cancelRegistration(kind, id, why, v, ip);
    case "PENDING_REVIEW": return r.reopenRegistration(kind, id, why, v, ip);
    case "DISQUALIFIED": return disqualify(kind, id, why, actor, ip);
    default: throw new ApiError(409, "Use the registration review page for corrections and missing documents.");
  }
}
/** Competition decision (not a registration review): an approved entrant is disqualified. */
async function disqualify(kind: "entry" | "team", id: string, reason: string, actor: Actor & { type: "STAFF" }, ip: string | null) {
  const s = await findSubject(kind, id);
  if (!s) throw new ApiError(404, "Entry not found");
  const { assertReviewer } = await import("./registration-workflow");
  await assertReviewer(s, asViewer(actor), "registrations.reject");
  const live = await prisma.match.count({ where: { eventId: s.eventId, status: "LIVE", ...(kind === "entry" ? { OR: [{ homeStudentId: s.studentId }, { awayStudentId: s.studentId }] } : { OR: [{ homeTeamId: id }, { awayTeamId: id }] }) } });
  if (live) throw new ApiError(409, "This entrant is in a live match. Finish or interrupt it first.");
  await transition(s, "DISQUALIFIED", { actor, reason, ip });
}

/** When an athlete's profile is approved at the desk, their entries' eligibility step is complete (registration-review). */
export async function approveEntriesAfterVerification(studentId: string, actor: Actor & { type: "STAFF" }) {
  const { onProfileApproved } = await import("./registration-review");
  await onProfileApproved(studentId, actor);
}

/**
 * The athlete wizard submits the events picked in it. Each entry is checked against its tournament's capacity under the
 * tournament lock: it takes a place (pending review), goes on the waitlist when full and the tournament has one, or the
 * whole submission is refused before anything changes.
 */
export async function entriesSubmitted(studentId: string, actor: Actor = { type: "SYSTEM" }) {
  const { contextOf, capacityProblem, lockTournament, windowState } = await import("./registration-rules");
  const st = await prisma.student.findUnique({ where: { id: studentId }, select: { institutionId: true } });
  const regs = await prisma.registration.findMany({ where: { studentId, status: { in: ["DRAFT", "STARTED", "SUBMITTED"] } }, include: { event: true }, orderBy: { eventId: "asc" } });
  const tids = [...new Set(regs.map((r) => r.event.tournamentId).filter((x): x is string => !!x))].sort();
  const ctxs = new Map(await Promise.all(tids.map(async (t) => [t, await contextOf(t)] as const)));
  const numbers = new Map(await Promise.all(regs.map(async (r) => [r.id, r.regNumber ?? (await newRegNumber())] as const)));
  const now = new Date();
  const moves = await prisma.$transaction(async (tx) => {
    for (const t of tids) await lockTournament(tx, t);
    const out: Array<{ id: string; from: RegStatus; to: RegStatus }> = [];
    for (const r of regs) {
      const tid = r.event.tournamentId;
      await tx.registration.update({ where: { id: r.id }, data: { tournamentId: tid, institutionId: r.institutionId ?? st?.institutionId ?? null, type: "INDIVIDUAL" } });
      const s = (await findSubject("entry", r.id, tx))!;
      const ctx = tid ? ctxs.get(tid)! : null;
      const full = ctx ? await capacityProblem(tx, ctx, s, s.event.maxEntries) : null;
      if (full && !ctx!.reg.waitlistEnabled) throw new ApiError(409, `${s.event.name}: ${full} Choose another event.`, { [`sports.${r.eventId}`]: full });
      const data = { submittedAt: now, regNumber: numbers.get(r.id)!, configVersion: ctx?.version ?? null, late: ctx ? windowState(ctx, now).late : false };
      if (s.status === "SUBMITTED") s.status = "DRAFT"; // stored default of the older wizard
      if (full) {
        await transition(s, "WAITLISTED", { actor, reason: `${full} You're on the waitlist.`, data: { ...data, waitlistedAt: now }, tx });
        out.push({ id: r.id, from: "DRAFT", to: "WAITLISTED" });
      } else {
        await transition(s, "SUBMITTED", { actor, data, tx, notes: "Submitted with the athlete profile" });
        await transition(s, "PENDING_REVIEW", { actor: { type: "SYSTEM" }, tx, notes: "Waiting for verification" });
      }
    }
    return out;
  }, { timeout: 20_000 });
  for (const m of moves) {
    const s = await findSubject("entry", m.id);
    if (s) await announce(s, m.from, m.to, { actor });
  }
  // Part 6: verification cases for the tournaments entered.
  await (await import("./verification")).syncStudent(studentId, { actor, quiet: true });
}

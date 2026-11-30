// Verification checklist per athlete. Each decision is a new row (never edited): who checked what, when, the result,
// notes, requested corrections and resubmissions. Overrides of a failed check need VERIFY_OVERRIDE and a reason.
// (Relative imports only.)
import { prisma } from "./prisma";
import { ApiError } from "./api";
import { audit, type Actor } from "./audit";
import { notifyStudent } from "./notifications";

export const CHECK_ITEMS = ["IDENTITY", "AGE", "INSTITUTION", "STUDENT_STATUS", "ELIGIBILITY", "DOCUMENTS", "CATEGORY", "PAYMENT", "AIU"] as const;
export type CheckItem = (typeof CHECK_ITEMS)[number];
export const CHECK_ITEM_LABEL: Record<CheckItem, string> = {
  IDENTITY: "Identity (photo ID matches the person)",
  AGE: "Age (date of birth from an official document)",
  INSTITUTION: "Institution (university / college)",
  STUDENT_STATUS: "Student status (bona fide, regular course)",
  ELIGIBILITY: "Eligibility rules of the tournament",
  DOCUMENTS: "Required documents uploaded and legible",
  CATEGORY: "Category (gender / age / weight)",
  PAYMENT: "Entry fee received",
  AIU: "AIU Student ID and card checked",
};
export const DECISIONS = ["PASSED", "FAILED", "CORRECTION_REQUESTED", "RESUBMITTED", "OVERRIDDEN"] as const;
export type Decision = (typeof DECISIONS)[number];

export type ChecklistRow = { item: CheckItem; label: string; required: boolean; status: Decision | "PENDING"; notes: string | null; by: string | null; at: Date | null; history: Array<{ status: string; notes: string | null; by: string; at: Date }> };

/** Which items must pass for this athlete, from their tournaments (AIU scope, entry fee). */
async function requiredItems(studentId: string): Promise<Set<CheckItem>> {
  const req = new Set<CheckItem>(["IDENTITY", "AGE", "INSTITUTION", "STUDENT_STATUS", "DOCUMENTS", "CATEGORY"]);
  const ts = await prisma.tournament.findMany({ where: { events: { some: { registrations: { some: { studentId } } } } }, select: { scope: true, entryFee: true, rulesText: true } });
  if (ts.some((t) => t.scope === "AIU")) req.add("AIU");
  if (ts.some((t) => (t.entryFee ?? 0) > 0)) req.add("PAYMENT");
  if (ts.some((t) => t.scope !== "INTERNAL")) req.add("ELIGIBILITY");
  return req;
}

export async function checklistFor(studentId: string): Promise<ChecklistRow[]> {
  const [rows, required] = await Promise.all([prisma.verificationDecision.findMany({ where: { studentId }, orderBy: { createdAt: "asc" } }), requiredItems(studentId)]);
  return CHECK_ITEMS.map((item) => {
    const mine = rows.filter((r) => r.item === item);
    const last = mine[mine.length - 1];
    return {
      item, label: CHECK_ITEM_LABEL[item], required: required.has(item), status: (last?.status as Decision) ?? "PENDING", notes: last?.notes ?? null, by: last?.actorName ?? null, at: last?.createdAt ?? null,
      history: mine.map((r) => ({ status: r.status, notes: r.notes, by: r.actorName, at: r.createdAt })).reverse(),
    };
  });
}

/** Records one decision. FAILED / CORRECTION_REQUESTED need notes (the athlete sees them); OVERRIDDEN needs a reason. */
export async function decide(studentId: string, item: CheckItem, status: Decision, notes: string | null, actor: Actor & { type: "STAFF" }, opts: { canOverride: boolean; ip: string | null }) {
  const s = await prisma.student.findUnique({ where: { id: studentId }, select: { id: true, fullName: true, aiuStudentId: true } });
  if (!s) throw new ApiError(404, "Athlete not found");
  const n = notes?.trim() || null;
  if ((status === "FAILED" || status === "CORRECTION_REQUESTED" || status === "OVERRIDDEN") && (!n || n.length < 5)) throw new ApiError(400, "Add a note (at least 5 characters).", { notes: "Required" });
  if (status === "OVERRIDDEN") {
    if (!opts.canOverride) throw new ApiError(403, "Only an authorised organiser can override a check.");
    const last = await prisma.verificationDecision.findFirst({ where: { studentId, item }, orderBy: { createdAt: "desc" } });
    if (!last || last.status === "PASSED") throw new ApiError(409, "Only a failed or disputed check can be overridden.");
  }
  if (item === "AIU" && status === "PASSED" && !s.aiuStudentId) throw new ApiError(409, "The athlete hasn't entered an AIU Student ID.");
  await prisma.verificationDecision.create({ data: { studentId, item, status, notes: n, actorId: actor.id, actorName: actor.name } });
  if (item === "AIU" && (status === "PASSED" || status === "OVERRIDDEN")) await prisma.student.update({ where: { id: studentId }, data: { aiuCheckedAt: new Date(), aiuCheckedBy: actor.name } });
  await audit({ actor, action: "STATUS_CHANGED", studentId, entityType: "VerificationDecision", entityId: studentId, summary: `Check "${CHECK_ITEM_LABEL[item]}": ${status.toLowerCase().replace("_", " ")}${n ? ` — ${n}` : ""}`, after: { item, status }, reason: n, ip: opts.ip });
  if (status === "CORRECTION_REQUESTED" || status === "FAILED") {
    await notifyStudent(studentId, "REGISTRATION_FLAGGED", { title: status === "FAILED" ? "A verification check failed" : "Please correct your registration", body: `${CHECK_ITEM_LABEL[item]}: ${n}`, link: "/status" });
  }
}

/** Why the athlete can't be marked verified yet (null if they can): any required item failed or awaiting correction. */
export async function verificationBlocker(studentId: string): Promise<string | null> {
  const list = await checklistFor(studentId);
  const bad = list.filter((r) => r.status === "FAILED" || r.status === "CORRECTION_REQUESTED");
  if (bad.length) return `Checks not passed: ${bad.map((r) => CHECK_ITEM_LABEL[r.item]).join("; ")}`;
  return null;
}

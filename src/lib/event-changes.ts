// After submitting, a student can withdraw from an event straight away, or ask to swap one event for another.
// Swaps need an admin because they can affect squads, entry limits and age eligibility.
import { prisma } from "./prisma";
import { audit, type Actor } from "./audit";
import { ApiError } from "./api";
import { validateRegistrations } from "./eligibility";
import { CLOSED, DRAFTS, findSubject, transition } from "./registration-workflow";
import { newRegNumber } from "./entries";

const LOCKED = ["DRAFT", "REJECTED"];

export async function withdrawFromEvent(studentId: string, eventId: string, reason: string, actor: Actor, ip: string | null) {
  const s = await prisma.student.findUnique({ where: { id: studentId }, select: { status: true, registrations: { include: { event: true } } } });
  if (!s || LOCKED.includes(s.status)) throw new ApiError(409, "You can only withdraw after submitting your registration.");
  const live = s.registrations.filter((r) => !(CLOSED as readonly string[]).includes(r.status));
  const reg = live.find((r) => r.eventId === eventId);
  if (!reg) throw new ApiError(404, "You are not entered in this event.");
  if (live.length === 1) throw new ApiError(409, "This is your only event. To cancel your whole registration, contact the sports office or request deletion below.");
  // The entry is kept (withdrawn), never deleted: it stays visible to the organisers with its history.
  const sub = await findSubject("entry", reg.id);
  if (sub && !(DRAFTS as readonly string[]).includes(sub.status)) await transition(sub, "WITHDRAWN", { actor, reason, ip });
  else if (sub) await transition(sub, "CANCELLED", { actor, reason, ip });
  await prisma.eventChangeRequest.updateMany({ where: { studentId, fromEventId: eventId, status: "PENDING" }, data: { status: "DECLINED", decisionNote: "Withdrawn by the student", decidedAt: new Date() } });
  await audit({ actor, action: "EVENT_WITHDRAWN", studentId, entityType: "Event", entityId: eventId, summary: `Withdrew from ${reg.event.name}: ${reason}`, ip });
}

export async function requestEventChange(studentId: string, input: { fromEventId: string; toEventId: string; weightCategoryId: string | null; reason: string }, actor: Actor, ip: string | null) {
  const s = await prisma.student.findUnique({ where: { id: studentId }, select: { id: true, status: true, gender: true, dob: true, registrations: { select: { eventId: true, status: true } } } });
  if (!s || LOCKED.includes(s.status)) throw new ApiError(409, "You can only request a change after submitting your registration.");
  const live = s.registrations.filter((r) => !(CLOSED as readonly string[]).includes(r.status));
  if (!live.some((r) => r.eventId === input.fromEventId)) throw new ApiError(404, "You are not entered in that event.");
  if (live.some((r) => r.eventId === input.toEventId)) throw new ApiError(409, "You are already entered in the new event.");
  if (await prisma.eventChangeRequest.findFirst({ where: { studentId, status: "PENDING" }, select: { id: true } })) throw new ApiError(409, "You already have a change request waiting. Wait for the sports office to answer it.");
  const { errors } = await validateRegistrations([{ eventId: input.toEventId, weightCategoryId: input.weightCategoryId }], { studentId, gender: s.gender, dob: s.dob }, { requireWeight: true });
  const err = Object.values(errors)[0];
  if (err) throw new ApiError(400, err, { toEventId: err });
  const r = await prisma.eventChangeRequest.create({ data: { studentId, ...input }, include: { fromEvent: true, toEvent: true } });
  await audit({ actor, action: "EVENT_CHANGE_REQUESTED", studentId, entityType: "EventChangeRequest", entityId: r.id, summary: `Asked to move from ${r.fromEvent.name} to ${r.toEvent.name}: ${input.reason}`, ip });
}

export async function decideEventChange(studentId: string, requestId: string, approveIt: boolean, note: string, actor: Actor & { type: "STAFF" }, ip: string | null) {
  const r = await prisma.eventChangeRequest.findUnique({ where: { id: requestId }, include: { fromEvent: true, toEvent: true } });
  if (!r || r.studentId !== studentId || r.status !== "PENDING") throw new ApiError(404, "This request is no longer pending.");
  const decided = { decidedById: actor.id, decidedByName: actor.name, decisionNote: note, decidedAt: new Date() };
  if (approveIt) {
    // Re-check now: the event may have filled up, or the DOB may have been corrected, since the student asked.
    const s = await prisma.student.findUnique({ where: { id: studentId }, select: { gender: true, dob: true } });
    // The deadline isn't re-checked here: the student asked while registration was open.
    const { errors } = await validateRegistrations([{ eventId: r.toEventId, weightCategoryId: r.weightCategoryId }], { studentId, gender: s?.gender ?? null, dob: s?.dob ?? null }, { requireWeight: true, checkWindow: false });
    const err = Object.values(errors)[0];
    if (err) throw new ApiError(409, `Can't approve: ${err}. Decline the request instead.`);
    // The old entry is kept (withdrawn, "moved to …"); the new entry keeps its status and fee, gets its own
    // registration number, and both histories record the move.
    const old = await prisma.registration.findFirst({ where: { studentId, eventId: r.fromEventId } });
    const prior = await prisma.registration.findUnique({ where: { studentId_eventId: { studentId, eventId: r.toEventId } } });
    if (prior && !(CLOSED as readonly string[]).includes(prior.status)) throw new ApiError(409, "The athlete is already entered in the new event.");
    const keep = old && !(CLOSED as readonly string[]).includes(old.status) ? old.status : "PENDING_REVIEW";
    const toEvent = await prisma.event.findUnique({ where: { id: r.toEventId }, select: { tournamentId: true } });
    const regNumber = await newRegNumber();
    await prisma.$transaction(async (tx) => {
      if (old) {
        const sub = await findSubject("entry", old.id, tx);
        if (sub && !(CLOSED as readonly string[]).includes(sub.status)) await transition(sub, (DRAFTS as readonly string[]).includes(sub.status) ? "CANCELLED" : "WITHDRAWN", { actor, reason: `Moved to ${r.toEvent.name} (approved change request)`, tx });
      }
      const data = { weightCategoryId: r.weightCategoryId, status: keep, regNumber, feePaid: old?.feePaid ?? false, tournamentId: toEvent?.tournamentId ?? null, institutionId: old?.institutionId ?? null, delegationId: old?.delegationId ?? null, type: old?.type ?? "INDIVIDUAL", submittedAt: old?.submittedAt ?? new Date() };
      const created = prior ? await tx.registration.update({ where: { id: prior.id }, data }) : await tx.registration.create({ data: { studentId, eventId: r.toEventId, ...data } });
      await tx.registrationHistory.create({ data: { registrationId: created.id, fromStatus: prior?.status ?? "NONE", toStatus: keep, reason: `Moved from ${r.fromEvent.name}${old?.regNumber ? ` (${old.regNumber})` : ""} by an approved change request`, actorId: actor.id, actorName: actor.name, actorType: "STAFF" } });
      await tx.eventChangeRequest.update({ where: { id: r.id }, data: { status: "APPROVED", ...decided } });
    });
  } else {
    await prisma.eventChangeRequest.update({ where: { id: r.id }, data: { status: "DECLINED", ...decided } });
  }
  await audit({ actor, action: "EVENT_CHANGE_DECIDED", studentId, entityType: "EventChangeRequest", entityId: r.id, summary: `Event change ${r.fromEvent.name} → ${r.toEvent.name} ${approveIt ? "approved" : "declined"}: ${note}`, ip });
}

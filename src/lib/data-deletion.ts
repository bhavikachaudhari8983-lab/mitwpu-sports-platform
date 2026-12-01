import type { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { deleteStoredFile } from "./storage";
import { audit, type Actor } from "./audit";

type Tx = Prisma.TransactionClient;
const DELETED = "deleted-student"; // stands in for a removed athlete where a column can't be empty (match history)

/**
 * Everything that hangs off registrations by id but has no database foreign key (Part 5 tables): form answers,
 * submitted snapshots, reviews, correction requests, documents, declarations and history. Deleting a registration
 * row alone would leave these behind, including personal answers and uploaded files. Returns the storage keys of
 * the removed documents so the caller can delete the files once the transaction has committed.
 */
export async function deleteRegistrationChildren(tx: Tx, registrationIds: string[], teamIds: string[] = []): Promise<string[]> {
  if (!registrationIds.length && !teamIds.length) return [];
  const where = { OR: [{ registrationId: { in: registrationIds } }, { teamId: { in: teamIds } }] };
  const docs = await tx.registrationDocument.findMany({ where, select: { storageKey: true } });
  await tx.registrationResponse.deleteMany({ where });
  await tx.registrationSubmission.deleteMany({ where });
  await tx.registrationReview.deleteMany({ where });
  await tx.registrationCorrection.deleteMany({ where });
  await tx.registrationDocument.deleteMany({ where });
  await tx.registrationDeclaration.deleteMany({ where });
  await tx.registrationHistory.deleteMany({ where });
  return docs.map((d) => d.storageKey);
}

/**
 * Permanently removes a student's profile, files and every record that identifies them (DPDP Act deletion).
 * Records that only point at the student by id (no database cascade) are removed or anonymised explicitly, in one
 * transaction: registrations and their answers / snapshots / documents / history, verification decisions,
 * attendance, match-sheet lines; in match history (scores, incidents, substitutions, squads, protests) the athlete is
 * replaced by an anonymous placeholder so results stay correct. Audit entries are kept, with the name redacted.
 */
export async function deleteStudentData(studentId: string, actor: Actor, reason: string, ip?: string | null) {
  const s = await prisma.student.findUnique({ where: { id: studentId }, include: { documents: true } });
  if (!s) return false;
  const files = await prisma.$transaction(async (tx) => {
    const regIds = (await tx.registration.findMany({ where: { studentId }, select: { id: true } })).map((r) => r.id);
    const regFiles = await deleteRegistrationChildren(tx, regIds);
    await tx.verificationDecision.deleteMany({ where: { studentId } });
    await tx.attendance.deleteMany({ where: { subjectType: "STUDENT", subjectId: studentId } });
    await tx.matchTeamSheetPlayer.deleteMany({ where: { studentId } });
    await tx.team.updateMany({ where: { captainId: studentId }, data: { captainId: null } });
    await tx.team.updateMany({ where: { viceCaptainId: studentId }, data: { viceCaptainId: null } });
    await tx.matchTeamSheet.updateMany({ where: { captainId: studentId }, data: { captainId: null } });
    await tx.matchTeamSheet.updateMany({ where: { viceCaptainId: studentId }, data: { viceCaptainId: null } });
    await tx.heatLane.updateMany({ where: { studentId }, data: { studentId: null } });
    await tx.scoreEvent.updateMany({ where: { studentId }, data: { studentId: null } });
    await tx.matchIncident.updateMany({ where: { studentId }, data: { studentId: null } });
    await tx.squadEvent.updateMany({ where: { studentId }, data: { studentId: null } });
    await tx.dispute.updateMany({ where: { requesterStudentId: studentId }, data: { requesterStudentId: null } });
    await tx.matchSubstitution.updateMany({ where: { outStudentId: studentId }, data: { outStudentId: DELETED } });
    await tx.matchSubstitution.updateMany({ where: { inStudentId: studentId }, data: { inStudentId: DELETED } });
    await tx.replacementRequest.updateMany({ where: { outStudentId: studentId }, data: { outStudentId: DELETED } });
    await tx.replacementRequest.updateMany({ where: { inStudentId: studentId }, data: { inStudentId: DELETED } });
    // The student row last: its own relations (documents, registrations, checks, measurements, weigh-ins,
    // verification cases, team memberships) cascade from here.
    await tx.student.delete({ where: { id: studentId } });
    return [...s.documents.map((d) => d.storageKey), ...regFiles];
  });
  // Files only after the database delete committed (a failed transaction keeps both).
  for (const key of files) await deleteStoredFile(key);
  if (s.fullName) {
    const entries = await prisma.auditLog.findMany({ where: { studentId }, select: { id: true, summary: true, actorId: true } });
    for (const e of entries) {
      await prisma.auditLog.update({
        where: { id: e.id },
        data: { summary: e.summary.split(s.fullName).join("[deleted student]"), ...(e.actorId === studentId ? { actorName: "[deleted student]" } : {}) },
      });
    }
  }
  await audit({ actor, action: "DELETION_COMPLETED", studentId, summary: `All data deleted for a student profile (${reason})`, ip });
  return true;
}

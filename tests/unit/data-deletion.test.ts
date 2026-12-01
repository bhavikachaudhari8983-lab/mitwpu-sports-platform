// DPDP deletion: deleting a student must remove (or anonymise) every record that points at them, including the
// Part 5–9 tables that reference registrations / students by id without a database cascade.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../../src/lib/prisma";
import { deleteStudentData } from "../../src/lib/data-deletion";

const tag = `del${Date.now().toString(36)}`;
const made = { sport: "", event: "", team: "" };

after(async () => {
  await prisma.team.deleteMany({ where: { id: made.team } });
  await prisma.event.deleteMany({ where: { id: made.event } });
  await prisma.sport.deleteMany({ where: { id: made.sport } });
  await prisma.$disconnect();
});

test("deleting a student leaves no registration answers, snapshots, documents, history, decisions or match references", async () => {
  const sport = await prisma.sport.create({ data: { name: `Del ${tag}`, slug: `del-${tag}`, isTeam: true } });
  const event = await prisma.event.create({ data: { sportId: sport.id, name: `Open ${tag}`, gender: "MIXED" } });
  made.sport = sport.id; made.event = event.id;
  const s = await prisma.student.create({ data: { studentType: "MITWPU", status: "APPROVED", fullName: `Gone Person ${tag}`, dob: "2004-01-01", email: `${tag}@private.example` } });
  const reg = await prisma.registration.create({ data: { studentId: s.id, eventId: event.id, status: "APPROVED" } });
  const team = await prisma.team.create({ data: { eventId: event.id, name: `T ${tag}`, shortName: "DEL", status: "APPROVED", captainId: s.id, viceCaptainId: s.id } });
  made.team = team.id;
  await prisma.teamMember.create({ data: { teamId: team.id, studentId: s.id } });
  await prisma.registrationResponse.create({ data: { registrationId: reg.id, fieldId: `f-${tag}`, fieldKey: "shirt", value: '"L"' } });
  await prisma.registrationSubmission.create({ data: { registrationId: reg.id, version: 1, kind: "SUBMIT", snapshot: JSON.stringify({ name: s.fullName }), submittedByName: "x" } });
  await prisma.registrationHistory.create({ data: { registrationId: reg.id, fromStatus: "SUBMITTED", toStatus: "APPROVED", actorName: "x" } });
  await prisma.registrationDocument.create({ data: { registrationId: reg.id, label: "ID", storageKey: `del-test/${tag}.pdf`, originalName: "id.pdf", mimeType: "application/pdf", size: 1, sha256: "0", uploadedByType: "STUDENT", uploadedByName: "x" } });
  await prisma.verificationDecision.create({ data: { studentId: s.id, item: "IDENTITY", status: "PASSED", actorName: "x" } });
  await prisma.attendance.create({ data: { subjectType: "STUDENT", subjectId: s.id, status: "PRESENT", method: "QR", checkedById: "x", checkedByName: "x" } });

  assert.equal(await deleteStudentData(s.id, { type: "SYSTEM" }, "test"), true);

  const where = { registrationId: reg.id };
  assert.equal(await prisma.student.count({ where: { id: s.id } }), 0, "student gone");
  assert.equal(await prisma.registration.count({ where: { id: reg.id } }), 0, "registration gone");
  assert.equal(await prisma.registrationResponse.count({ where }), 0, "form answers gone");
  assert.equal(await prisma.registrationSubmission.count({ where }), 0, "submitted snapshots gone");
  assert.equal(await prisma.registrationHistory.count({ where }), 0, "history gone");
  assert.equal(await prisma.registrationDocument.count({ where }), 0, "registration documents gone");
  assert.equal(await prisma.verificationDecision.count({ where: { studentId: s.id } }), 0, "verification decisions gone");
  assert.equal(await prisma.attendance.count({ where: { subjectId: s.id } }), 0, "attendance gone");
  assert.equal(await prisma.teamMember.count({ where: { studentId: s.id } }), 0, "squad membership gone");
  const t = await prisma.team.findUniqueOrThrow({ where: { id: team.id } });
  assert.equal(t.captainId, null, "no longer captain");
  assert.equal(t.viceCaptainId, null, "no longer vice-captain");
  const log = await prisma.auditLog.findFirst({ where: { studentId: s.id, action: "DELETION_COMPLETED" } });
  assert.ok(log && !log.summary.includes(s.fullName!), "deletion recorded without the name");
});

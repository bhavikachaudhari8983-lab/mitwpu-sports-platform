// Part 6 — verification & eligibility against a real database: dynamic checklist, configured age cut-off, separate
// statuses, officer decisions and overrides, corrections with history, institution confirmation, rule changes and
// reverification, appeals, the eligibility gate for registrations, expiry, permissions and reports.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../../src/lib/prisma";
import { ApiError } from "../../src/lib/api";
import type { Viewer } from "../../src/lib/registration-workflow";
import { loadSubject } from "../../src/lib/registration-workflow";
import { acceptDeclaration, startEntry, submitRegistration, uploadRegistrationDocument } from "../../src/lib/registration-service";
import { approveRegistration } from "../../src/lib/registration-review";
import { publishConfig } from "../../src/lib/tournament-config-versions";
import { syncCase } from "../../src/lib/verification";
import {
  caseDetail, confirmInstitution, createAppeal, decideAppeal, decideRequirement, exportCases, listCases, respondToCorrection, runVerificationJobs, setExemption,
} from "../../src/lib/verification-actions";

const tag = `p6${Date.now().toString(36)}`;
const PDF = new TextEncoder().encode("%PDF-1.4\n% part6\n%%EOF\n");
const day = 86_400_000;
const rejects = (p: Promise<unknown>, status: number, msg?: RegExp) => assert.rejects(p, (e: unknown) => e instanceof ApiError && e.status === status && (!msg || msg.test(e.message)));
const ids = { tournaments: [] as string[], students: [] as string[], staff: [] as string[], institutions: [] as string[], sports: [] as string[] };
const S: Record<string, string> = {};
let admin: Viewer & { type: "STAFF" }, org: Viewer & { type: "STAFF" }, org2: Viewer & { type: "STAFF" }, officer: Viewer & { type: "STAFF" }, outsider: Viewer & { type: "STAFF" }, rep: Viewer & { type: "STAFF" }, repB: Viewer & { type: "STAFF" };
const stu = (id: string): Viewer => ({ type: "STUDENT", id, name: "Athlete" });
const sa = (v: Viewer & { type: "STAFF" }) => ({ type: "STAFF" as const, id: v.id, name: v.name, role: v.role as never });

async function mkStaff(role: string, name: string) {
  const u = await prisma.staffUser.create({ data: { email: `${name.toLowerCase().replace(/\W/g, "")}-${tag}@t.example`, name: `${name} ${tag}`, passwordHash: "x", role } });
  ids.staff.push(u.id);
  return { type: "STAFF" as const, id: u.id, name: u.name, role };
}
async function mkRep(institutionId: string, name: string) {
  const v = await mkStaff("REPRESENTATIVE", name);
  const a = await prisma.roleAssignment.create({ data: { staffId: v.id, role: "UNIVERSITY_REPRESENTATIVE", scopeType: "INSTITUTION", scopeId: institutionId, assignedById: admin.id } });
  await prisma.institutionRepresentative.create({ data: { staffId: v.id, institutionId, repType: "SPORTS_OFFICER", fullName: v.name, designation: "Sports officer", officialEmail: `${v.id}@i.example`, status: "APPROVED", roleAssignmentId: a.id } });
  return v;
}
async function mkStudent(name: string, institutionId: string, extra: Record<string, unknown> = {}) {
  const s = await prisma.student.create({ data: { studentType: "OUTSIDE_INDIAN", status: "APPROVED", fullName: `${name} ${tag}`, gender: "MALE", dob: "2003-08-15", dobLocked: true, institutionId, sportsId: `P6-${tag.slice(-5)}-${ids.students.length}`.toUpperCase(), ...extra } });
  ids.students.push(s.id);
  return s.id;
}
async function setRegistration(data: Record<string, unknown>) {
  await prisma.tournamentSettings.upsert({ where: { tournamentId: S.T }, create: { tournamentId: S.T, registration: JSON.stringify(data) }, update: { registration: JSON.stringify(data), state: "DRAFT" } });
}
const publish = (reason: string) => publishConfig(S.T, { reason, confirmImpact: true }, sa(org), null);
const caseOf = (studentId: string) => prisma.verificationCase.findUniqueOrThrow({ where: { tournamentId_studentId: { tournamentId: S.T, studentId } }, include: { requirements: true } });
const line = async (studentId: string, key: string) => (await caseOf(studentId)).requirements.find((r) => r.key === key)!;
async function enter(studentId: string, eventId = S.ev) {
  const r = await startEntry(studentId, eventId, stu(studentId) as never, null);
  if (S.doc) await uploadRegistrationDocument("entry", r.id, { requirementId: S.doc }, { data: PDF, name: "proof.pdf" }, stu(studentId), null);
  if (S.decl) await acceptDeclaration("entry", r.id, { requirementId: S.decl }, stu(studentId), null);
  await submitRegistration("entry", r.id, stu(studentId), null);
  return r.id;
}

before(async () => {
  admin = await mkStaff("ADMIN", "Admin");
  org = await mkStaff("MEDICAL", "Organiser");
  org2 = await mkStaff("MEDICAL", "Second organiser");
  officer = await mkStaff("MEDICAL", "Officer");
  outsider = await mkStaff("MEDICAL", "Outsider");
  const A = await prisma.institution.create({ data: { officialName: `Gamma University ${tag}`, normalizedName: `gamma university ${tag}`, type: "UNIVERSITY", status: "VERIFIED" } });
  const B = await prisma.institution.create({ data: { officialName: `Delta College ${tag}`, normalizedName: `delta college ${tag}`, type: "COLLEGE", status: "VERIFIED" } });
  ids.institutions.push(A.id, B.id); S.A = A.id; S.B = B.id;
  rep = await mkRep(A.id, "Rep A"); repB = await mkRep(B.id, "Rep B");
  const sp = await prisma.sport.create({ data: { name: `Carrom ${tag}`, slug: `carrom-${tag}` } });
  ids.sports.push(sp.id);
  const T = await prisma.tournament.create({ data: { name: `P6 Cup ${tag}`, slug: `p6-cup-${tag}`, season: "2026-27", status: "REGISTRATION_OPEN", scope: "INTER_UNIVERSITY", registrationOpensAt: new Date(Date.now() - day), registrationClosesAt: new Date(Date.now() + 20 * day), startDate: new Date(Date.now() + 30 * day).toISOString().slice(0, 10), endDate: new Date(Date.now() + 31 * day).toISOString().slice(0, 10) } });
  const T2 = await prisma.tournament.create({ data: { name: `P6 Other ${tag}`, slug: `p6-other-${tag}`, season: "2026-27", status: "REGISTRATION_OPEN", scope: "INTER_UNIVERSITY", registrationOpensAt: new Date(Date.now() - day), registrationClosesAt: new Date(Date.now() + 20 * day) } });
  ids.tournaments.push(T.id, T2.id); S.T = T.id; S.T2 = T2.id;
  S.ev = (await prisma.event.create({ data: { sportId: sp.id, tournamentId: T.id, name: "Singles", gender: "MIXED" } })).id;
  S.ev2 = (await prisma.event.create({ data: { sportId: sp.id, tournamentId: T.id, name: "Doubles", gender: "MIXED" } })).id;
  for (const [staff, role, t] of [[org, "ORGANIZER", T.id], [org2, "ORGANIZER", T.id], [officer, "VERIFICATION_OFFICER", T.id], [outsider, "ORGANIZER", T2.id]] as const) await prisma.roleAssignment.create({ data: { staffId: staff.id, role, scopeType: "TOURNAMENT", scopeId: t, tournamentId: t, assignedById: admin.id } });
  // Rules from the (fictional) rulebook: age 17–25 on 1 Jul 2026, an AIU ID checked by an official, enrolment proof, a declaration.
  const C = (data: Record<string, unknown>) => prisma.tournamentCriterion.create({ data: { tournamentId: T.id, createdById: org.id, mandatory: true, participantCategory: "ALL", ...data } as never });
  S.age = (await C({ name: "Age 17–25 on 1 July 2026", category: "AGE", kind: "AGE_RANGE", params: JSON.stringify({ minAge: 17, maxAge: 25, cutoffDate: "2026-07-01" }), validationMethod: "AUTOMATIC", verifier: "VERIFICATION_OFFICER", failureHandling: "BLOCK", ruleSource: "Rulebook s.4" })).id;
  S.aiu = (await C({ name: "AIU Student ID", category: "IDENTITY", kind: "PROFILE_FIELD", params: JSON.stringify({ field: "aiuStudentId" }), validationMethod: "OFFICIAL_CHECK", verifier: "VERIFICATION_OFFICER", failureHandling: "BLOCK", ruleSource: "Rulebook s.6" })).id;
  S.doc = (await prisma.tournamentRequirement.create({ data: { tournamentId: T.id, kind: "DOCUMENT", name: "Enrolment proof", appliesTo: "PARTICIPANT", mandatory: true, createdById: org.id } })).id;
  S.decl = (await prisma.tournamentRequirement.create({ data: { tournamentId: T.id, kind: "DECLARATION", name: "Eligibility declaration", appliesTo: "PARTICIPANT", mandatory: true, createdById: org.id } })).id;
  await setRegistration({ modes: ["INDIVIDUAL"], institutionConfirmation: "REQUIRED", approvalSteps: ["ELIGIBILITY", "ORGANISER"] });
  await publish("Rules entered from the rulebook");
  // Born 2001-03-01: 25 on the cut-off (1 Jul 2026) although older than 25 by the tournament's end — the cut-off decides.
  S.ok = await mkStudent("InRange", A.id, { dob: "2001-03-01", aiuStudentId: "AIU-123" });
  S.old = await mkStudent("TooOld", A.id, { dob: "1999-01-01", aiuStudentId: "AIU-456" });
  S.noId = await mkStudent("NoId", A.id, { dob: "2004-01-01" });
  S.unverifiedDob = await mkStudent("ManualDob", A.id, { dob: "2004-01-01", dobLocked: false, status: "PENDING", aiuStudentId: "AIU-789" });
  S.other = await mkStudent("OtherInst", B.id, { aiuStudentId: "AIU-999" });
});

after(async () => {
  const t = ids.tournaments;
  const caseIds = (await prisma.verificationCase.findMany({ where: { tournamentId: { in: t } }, select: { id: true } })).map((c) => c.id);
  await prisma.verificationAppeal.deleteMany({ where: { caseId: { in: caseIds } } });
  await prisma.verificationReview.deleteMany({ where: { caseId: { in: caseIds } } });
  await prisma.verificationRequirement.deleteMany({ where: { caseId: { in: caseIds } } });
  await prisma.verificationCase.deleteMany({ where: { id: { in: caseIds } } });
  const regIds = (await prisma.registration.findMany({ where: { tournamentId: { in: t } }, select: { id: true } })).map((r) => r.id);
  for (const m of [prisma.registrationHistory, prisma.registrationReview, prisma.registrationSubmission, prisma.registrationCorrection, prisma.registrationDocument, prisma.registrationDeclaration, prisma.registrationResponse] as unknown as Array<{ deleteMany: (a: unknown) => Promise<unknown> }>) await m.deleteMany({ where: { registrationId: { in: regIds } } });
  await prisma.registration.deleteMany({ where: { id: { in: regIds } } });
  for (const m of [prisma.tournamentCriterion, prisma.tournamentRequirement, prisma.tournamentConfigRevision, prisma.tournamentSettings, prisma.tournamentActivity, prisma.event] as unknown as Array<{ deleteMany: (a: unknown) => Promise<unknown> }>) await m.deleteMany({ where: { tournamentId: { in: t } } });
  await prisma.sport.deleteMany({ where: { id: { in: ids.sports } } });
  await prisma.notification.deleteMany({ where: { studentId: { in: ids.students } } });
  await prisma.student.deleteMany({ where: { id: { in: ids.students } } });
  await prisma.staffNotification.deleteMany({ where: { staffId: { in: ids.staff } } });
  await prisma.institutionRepresentative.deleteMany({ where: { staffId: { in: ids.staff } } });
  await prisma.roleAssignment.deleteMany({ where: { staffId: { in: ids.staff } } });
  await prisma.auditLog.deleteMany({ where: { actorId: { in: ids.staff } } });
  await prisma.tournament.deleteMany({ where: { id: { in: t } } });
  await prisma.institution.deleteMany({ where: { id: { in: ids.institutions } } });
  await prisma.staffUser.deleteMany({ where: { id: { in: ids.staff } } });
  await prisma.$disconnect();
});

test("a case is generated from the published rules; nothing is added that isn't configured", async () => {
  S.r = await enter(S.ok);
  const c = await caseOf(S.ok);
  const keys = c.requirements.filter((r) => r.active).map((r) => r.key).sort();
  assert.deepEqual(keys, ["C:" + S.age, "C:" + S.aiu, "R:" + S.decl, "R:" + S.doc, "SYS:INSTITUTION", "SYS:PROFILE", "SYS:REGISTRATION"].sort());
  assert.equal(c.configVersion, 1, "the rule version used is recorded");
  // A tournament with no criteria gets no age/ID/document lines — only the platform's own checks.
  await prisma.tournamentSettings.upsert({ where: { tournamentId: S.T2 }, create: { tournamentId: S.T2, registration: JSON.stringify({ modes: ["INDIVIDUAL"] }) }, update: {} });
  const ev = await prisma.event.create({ data: { sportId: ids.sports[0], tournamentId: S.T2, name: "Open", gender: "MIXED" } });
  const r2 = await startEntry(S.ok, ev.id, stu(S.ok) as never, null);
  await submitRegistration("entry", r2.id, stu(S.ok), null);
  const c2 = await prisma.verificationCase.findUniqueOrThrow({ where: { tournamentId_studentId: { tournamentId: S.T2, studentId: S.ok } }, include: { requirements: true } });
  assert.deepEqual(c2.requirements.map((r) => r.key).sort(), ["SYS:PROFILE", "SYS:REGISTRATION"], "no AIU or age rule is invented");
});

test("age is calculated on the configured cut-off date, never today; unverified dates go to review", async () => {
  assert.equal((await line(S.ok, `C:${S.age}`)).status, "VERIFIED", "25 on 1 July 2026 is within 17–25");
  // Born 1999: 27 on the cut-off. Registration is refused with the reason (an age can't be corrected later).
  await rejects(enter(S.old), 400);
  const r = await prisma.registration.findFirstOrThrow({ where: { studentId: S.old, tournamentId: S.T } });
  await assert.rejects(submitRegistration("entry", r.id, stu(S.old), null), (e: unknown) => e instanceof ApiError && Object.values(e.fieldErrors ?? {}).some((m) => /2026-07-01.*27/.test(m)));
  await enter(S.unverifiedDob);
  assert.equal((await line(S.unverifiedDob, `C:${S.age}`)).status, "UNDER_REVIEW", "a typed date of birth isn't trusted until checked");
});

test("registration, verification and eligibility stay separate; one pending item ≠ eligible", async () => {
  const reg = await loadSubject("entry", S.r);
  assert.equal(reg.status, "PENDING_REVIEW");
  const c = await caseOf(S.ok);
  assert.equal(c.eligibility, "PENDING");
  const reasons = JSON.parse(c.reasons) as string[];
  assert.ok(reasons.some((r) => r.startsWith("Institution confirms")) && reasons.some((r) => r.startsWith("Enrolment proof")) && reasons.some((r) => r.startsWith("AIU Student ID")));
  await rejects(approveRegistration("entry", S.r, null, org, null), 409, /Eligibility/); // the registration waits for eligibility
});

test("officers decide lines; comments required; documents decided on the file; overrides need permission and a reason", async () => {
  const c = await caseOf(S.ok);
  const doc = c.requirements.find((r) => r.key === `R:${S.doc}`)!;
  const aiu = c.requirements.find((r) => r.key === `C:${S.aiu}`)!;
  const age = c.requirements.find((r) => r.key === `C:${S.age}`)!;
  await rejects(decideRequirement(c.id, doc.id, "REJECTED", "", officer, null), 400);
  await rejects(decideRequirement(c.id, doc.id, "VERIFIED", null, outsider, null), 404); // another tournament's organiser
  await rejects(decideRequirement(c.id, doc.id, "VERIFIED", null, stu(S.ok), null), 404); // the participant can't approve themselves
  await decideRequirement(c.id, doc.id, "VERIFIED", null, officer, null);
  assert.equal((await prisma.registrationDocument.findFirstOrThrow({ where: { registrationId: S.r, status: { not: "REPLACED" } } })).status, "ACCEPTED", "the file itself is accepted");
  await decideRequirement(c.id, aiu.id, "VERIFIED", "ID card seen", officer, null);
  await rejects(decideRequirement(c.id, age.id, "INELIGIBLE", "Looks older", officer, null), 403); // overruling an automatic result
  await rejects(decideRequirement(c.id, c.requirements.find((r) => r.key === "SYS:PROFILE")!.id, "VERIFIED", null, org, null), 409); // decided at the desk
  await rejects(setExemption(c.id, "VIP", officer, null), 403);
});

test("institution confirmation: own institution only; confirming completes the registration's institution step", async () => {
  const c = await caseOf(S.ok);
  await rejects(caseDetail(c.id, repB), 404);
  await rejects(confirmInstitution(c.id, "CONFIRMED", null, repB, null), 404);
  await rejects(confirmInstitution(c.id, "REJECTED", "", rep, null), 400);
  await confirmInstitution(c.id, "CONFIRMED", null, rep, null);
  const after = await caseOf(S.ok);
  assert.equal(after.requirements.find((r) => r.key === "SYS:INSTITUTION")!.status, "VERIFIED");
  assert.equal(after.eligibility, "ELIGIBLE", "every configured requirement met");
  assert.ok(await prisma.registrationReview.findFirst({ where: { registrationId: S.r, stage: "INSTITUTION", decision: "PASSED" } }));
  const d = await caseDetail(c.id, rep);
  assert.equal(d.role, "INSTITUTION");
  assert.ok(d.requirements.every((r) => r.key === "SYS:INSTITUTION") && d.docs.length === 0, "the institution sees only its confirmation, no private documents");
  // Eligibility verified → the registration's eligibility step is done; the organiser still approves.
  assert.equal((await loadSubject("entry", S.r)).status, "PENDING_REVIEW");
  await approveRegistration("entry", S.r, null, org, null);
  assert.equal((await loadSubject("entry", S.r)).status, "APPROVED");
});

test("corrections: officer asks, participant re-uploads and responds, history and old files are kept", async () => {
  const rid = await enter(S.noId);
  const c = await caseOf(S.noId);
  const aiu = c.requirements.find((r) => r.key === `C:${S.aiu}`)!;
  assert.equal(aiu.status, "NEEDS_CORRECTION", "a missing ID asked by the rules is a correction, explained");
  await rejects(respondToCorrection(c.id, aiu.id, { response: "Added", value: "x" }, stu(S.noId), null), 400);
  await respondToCorrection(c.id, aiu.id, { response: "Added my AIU ID", value: "aiu-2026-77" }, stu(S.noId), null);
  assert.equal((await prisma.student.findUniqueOrThrow({ where: { id: S.noId } })).aiuStudentId, "AIU-2026-77");
  assert.equal((await line(S.noId, `C:${S.aiu}`)).status, "UNDER_REVIEW");
  const doc = c.requirements.find((r) => r.key === `R:${S.doc}`)!;
  await decideRequirement(c.id, doc.id, "NEEDS_CORRECTION", "The scan is cut off at the bottom", officer, null);
  assert.equal((await line(S.noId, `R:${S.doc}`)).status, "NEEDS_CORRECTION");
  // The registration is already in review, but a file sent back can always be replaced.
  await uploadRegistrationDocument("entry", rid, { requirementId: S.doc }, { data: PDF, name: "full-scan.pdf" }, stu(S.noId), null);
  await respondToCorrection(c.id, doc.id, { response: "Uploaded the full scan" }, stu(S.noId), null);
  assert.equal((await line(S.noId, `R:${S.doc}`)).status, "PENDING");
  const files = await prisma.registrationDocument.findMany({ where: { registrationId: rid }, orderBy: { createdAt: "asc" } });
  assert.deepEqual(files.map((f) => f.status), ["REPLACED", "PENDING"], "the earlier file is kept");
  const hist = await prisma.verificationReview.findMany({ where: { caseId: c.id, requirementId: doc.id } });
  assert.ok(hist.some((h) => h.action === "NEEDS_CORRECTION") && hist.some((h) => h.action === "RESPONSE"));
});

test("rule change: affected cases are flagged for reverification, previous decisions kept, version recorded", async () => {
  const before = await caseOf(S.ok);
  assert.equal(before.eligibility, "ELIGIBLE");
  await prisma.tournamentCriterion.update({ where: { id: S.age }, data: { params: JSON.stringify({ minAge: 17, maxAge: 23, cutoffDate: "2026-07-01" }) } });
  await prisma.tournamentRequirement.update({ where: { id: S.decl }, data: { active: false } });
  const res = await publish("Age limit corrected to 23 per the 2026 circular");
  assert.ok((res as { reverification: { affected: number } }).reverification.affected >= 1);
  const after = await caseOf(S.ok);
  assert.equal(after.configVersion, 2);
  assert.equal(after.needsReverification, true);
  assert.equal(after.requirements.find((r) => r.key === `C:${S.age}`)!.status, "INELIGIBLE", "re-evaluated under the new rule");
  assert.equal(after.requirements.find((r) => r.key === `R:${S.decl}`)!.active, false, "a removed rule is kept as inactive");
  assert.equal(after.requirements.find((r) => r.key === `C:${S.aiu}`)!.status, "VERIFIED", "unchanged rules keep their decisions");
  const change = await prisma.verificationReview.findFirst({ where: { caseId: after.id, action: "RULE_CHANGE", fromStatus: "VERIFIED" } });
  assert.match(change?.comments ?? "", /Previous result: Verified/);
  assert.equal((await prisma.registration.findUniqueOrThrow({ where: { id: S.r } })).status, "APPROVED", "an approved registration isn't silently invalidated");
});

test("appeals: only when enabled; not decided by the person whose decision is appealed", async () => {
  const c = await caseOf(S.noId);
  const aiu = c.requirements.find((r) => r.key === `C:${S.aiu}`)!;
  await decideRequirement(c.id, aiu.id, "REJECTED", "The ID card is for another person", org, null);
  await rejects(createAppeal(c.id, aiu.id, "That is my card, see the photo", stu(S.noId), null), 409, /appeals/);
  await setRegistration({ modes: ["INDIVIDUAL"], institutionConfirmation: "REQUIRED", approvalSteps: ["ELIGIBILITY", "ORGANISER"], appealsEnabled: true, appealDays: 7 });
  await publish("Appeals allowed");
  const a = await createAppeal(c.id, aiu.id, "That is my card, see the photo on the front", stu(S.noId), null);
  await rejects(createAppeal(c.id, aiu.id, "Again, the same appeal text", stu(S.noId), null), 409);
  await rejects(decideAppeal(a.id, "UPHELD", "Fine by me", stu(S.noId) as never, null), 404);
  await rejects(decideAppeal(a.id, "UPHELD", "My own decision was wrong", org, null), 403);
  await decideAppeal(a.id, "UPHELD", "Photo matches; check again at the desk", org2, null);
  assert.equal((await line(S.noId, `C:${S.aiu}`)).status, "UNDER_REVIEW");
});

test("expired documents: the line becomes Expired and eligibility needs correction", async () => {
  const c = await caseOf(S.unverifiedDob);
  const doc = c.requirements.find((r) => r.key === `R:${S.doc}`)!;
  await decideRequirement(c.id, doc.id, "VERIFIED", null, officer, null, { expiresAt: new Date(Date.now() + day) });
  await prisma.registrationDocument.updateMany({ where: { status: "ACCEPTED", label: "Enrolment proof", expiresAt: { not: null } }, data: { expiresAt: new Date(Date.now() - 1000) } });
  assert.ok((await runVerificationJobs()).expired >= 1);
  assert.equal((await line(S.unverifiedDob, `R:${S.doc}`)).status, "EXPIRED");
  assert.equal((await caseOf(S.unverifiedDob)).eligibility === "ELIGIBLE", false);
});

test("exemption by an authorised organiser, with a reason; dashboard, privacy and reports", async () => {
  const c = await caseOf(S.ok); // ineligible since the age limit was lowered
  await rejects(setExemption(c.id, "x", org, null), 400);
  await setExemption(c.id, "Organising committee decision 12/2026", org, null);
  assert.equal((await caseOf(S.ok)).eligibility, "EXEMPT");
  await rejects(caseDetail(c.id, stu(S.old)), 404); // another participant
  const mine = await caseDetail(c.id, stu(S.ok));
  assert.equal(mine.role, "PARTICIPANT");
  assert.ok(mine.reviews.every((r) => r.action !== "NOTE"), "staff-only notes aren't shown to participants");
  const list = await listCases(S.T, { eligibility: "EXEMPT" }, officer);
  assert.ok(list.rows.some((r) => r.id === c.id));
  assert.ok(list.counts.status && list.counts.eligibility);
  await rejects(listCases(S.T, {}, outsider), 404);
  const { csv } = await exportCases(S.T, {}, officer, null);
  assert.ok(csv.startsWith("Participant,Sports ID"));
  assert.ok(!csv.includes("2001-03-01") && !csv.includes("registration-docs"), "no dates of birth or documents in the report");
  await rejects(exportCases(S.T, {}, rep, null), 404);
  // Re-syncing is safe: no duplicate lines.
  await syncCase(S.T, S.ok);
  const again = await caseOf(S.ok);
  assert.equal(new Set(again.requirements.map((r) => r.key)).size, again.requirements.length);
});

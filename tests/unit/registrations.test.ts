// Part 5 — registration management, against a real database: settings-driven methods, the window and late
// registration, dynamic forms, documents, approval steps, corrections, waitlist and capacity (incl. concurrency),
// withdrawal, institution isolation, privacy, tournament scope, export, notifications, cancellation and the upgrade.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../../src/lib/prisma";
import { ApiError } from "../../src/lib/api";
import type { Viewer } from "../../src/lib/registration-workflow";
import { canMove, loadSubject } from "../../src/lib/registration-workflow";
import {
  acceptDeclaration, applicantDetail, registerTeam, resubmitRegistration, saveAnswers, startEntry, startInstitutionEntry, submitRegistration, teamMember, uploadRegistrationDocument, withdrawRegistration,
} from "../../src/lib/registration-service";
import {
  approveRegistration, decideWithdrawal, exportRegistrations, extendCorrection, listRegistrations, markDocumentsMissing, passStep, rejectRegistration, requestCorrection, reviewDocument, runRegistrationJobs,
  closeRegistrationsForTournament,
} from "../../src/lib/registration-review";
import { saveFormField } from "../../src/lib/registration-forms";
import { registrationReceipt } from "../../src/lib/registration-receipt";
import { publishConfig } from "../../src/lib/tournament-config-versions";
import { upgradeRegistrations } from "../../src/lib/upgrade";

const tag = `p5${Date.now().toString(36)}`;
const PDF = new TextEncoder().encode("%PDF-1.4\n% part5 test\n%%EOF\n");
const PNG_AS_TXT = new TextEncoder().encode("just some text, not an allowed file");
const rejects = (p: Promise<unknown>, status: number, msg?: RegExp) => assert.rejects(p, (e: unknown) => e instanceof ApiError && e.status === status && (!msg || msg.test(e.message)));
const day = 86_400_000;

const ids = { tournaments: [] as string[], students: [] as string[], staff: [] as string[], institutions: [] as string[], sports: [] as string[] };
let admin: Viewer & { type: "STAFF" };
let org: Viewer & { type: "STAFF" }; // organiser of T only
let org2: Viewer & { type: "STAFF" }; // organiser of T2 only
let verifier: Viewer & { type: "STAFF" }; // verification officer of T (view only)
let rep: Viewer & { type: "STAFF" }; // representative of instA
let repB: Viewer & { type: "STAFF" }; // representative of instB
const S: Record<string, string> = {};
const stu = (id: string, name = "Athlete"): Viewer => ({ type: "STUDENT", id, name });

async function mkTournament(name: string, extra: Record<string, unknown> = {}) {
  const t = await prisma.tournament.create({ data: { name: `${name} ${tag}`, slug: `${name.toLowerCase().replace(/\W+/g, "-")}-${tag}`, season: "2026-27", status: "REGISTRATION_OPEN", scope: "INTER_UNIVERSITY", registrationOpensAt: new Date(Date.now() - day), registrationClosesAt: new Date(Date.now() + 20 * day), startDate: new Date(Date.now() + 30 * day).toISOString().slice(0, 10), endDate: new Date(Date.now() + 32 * day).toISOString().slice(0, 10), ...extra } });
  ids.tournaments.push(t.id);
  return t;
}
async function settings(tournamentId: string, section: "registration" | "teams" | "participation", data: Record<string, unknown>) {
  await prisma.tournamentSettings.upsert({ where: { tournamentId }, create: { tournamentId, [section]: JSON.stringify(data) }, update: { [section]: JSON.stringify(data), state: "DRAFT" } });
}
async function mkStaff(role: string, name: string) {
  const u = await prisma.staffUser.create({ data: { email: `${name.toLowerCase().replace(/\W/g, "")}-${tag}@t.example`, name: `${name} ${tag}`, passwordHash: "x", role } });
  ids.staff.push(u.id);
  return { type: "STAFF" as const, id: u.id, name: u.name, role };
}
async function assign(staffId: string, role: string, tournamentId: string) {
  await prisma.roleAssignment.create({ data: { staffId, role, scopeType: "TOURNAMENT", scopeId: tournamentId, tournamentId, assignedById: admin.id } });
}
async function mkRep(institutionId: string, name: string) {
  const v = await mkStaff("REPRESENTATIVE", name);
  const a = await prisma.roleAssignment.create({ data: { staffId: v.id, role: "UNIVERSITY_REPRESENTATIVE", scopeType: "INSTITUTION", scopeId: institutionId, assignedById: admin.id } });
  await prisma.institutionRepresentative.create({ data: { staffId: v.id, institutionId, repType: "SPORTS_OFFICER", fullName: v.name, designation: "Sports officer", officialEmail: `${v.id}@inst.example`, status: "APPROVED", roleAssignmentId: a.id } });
  return v;
}
async function mkStudent(name: string, institutionId: string | null, extra: Record<string, unknown> = {}) {
  const s = await prisma.student.create({ data: { studentType: "OUTSIDE_INDIAN", status: "APPROVED", fullName: `${name} ${tag}`, gender: "MALE", dob: "2004-05-01", institutionId, sportsId: `P5-${tag.slice(-5)}-${ids.students.length}`.toUpperCase(), ...extra } });
  ids.students.push(s.id);
  return s.id;
}

before(async () => {
  admin = await mkStaff("ADMIN", "Admin");
  org = await mkStaff("OFFICIAL", "Organiser");
  org2 = await mkStaff("MEDICAL", "Other organiser"); // no base registration access (officials see every tournament's desk)
  verifier = await mkStaff("OFFICIAL", "Verifier");
  const instA = await prisma.institution.create({ data: { officialName: `Alpha University ${tag}`, normalizedName: `alpha university ${tag}`, type: "UNIVERSITY", status: "VERIFIED" } });
  const instB = await prisma.institution.create({ data: { officialName: `Beta College ${tag}`, normalizedName: `beta college ${tag}`, type: "COLLEGE", status: "VERIFIED" } });
  ids.institutions.push(instA.id, instB.id);
  S.instA = instA.id; S.instB = instB.id;
  rep = await mkRep(instA.id, "Rep A");
  repB = await mkRep(instB.id, "Rep B");
  const chess = await prisma.sport.create({ data: { name: `Chess ${tag}`, slug: `chess-${tag}` } });
  const kabaddi = await prisma.sport.create({ data: { name: `Kabaddi ${tag}`, slug: `kabaddi-${tag}`, isTeam: true } });
  ids.sports.push(chess.id, kabaddi.id);
  const T = await mkTournament("Part5 Cup");
  const T2 = await mkTournament("Part5 Other");
  S.T = T.id; S.T2 = T2.id;
  S.ev = (await prisma.event.create({ data: { sportId: chess.id, tournamentId: T.id, name: "Open", gender: "MIXED" } })).id;
  S.evSmall = (await prisma.event.create({ data: { sportId: chess.id, tournamentId: T.id, name: "Blitz", gender: "MIXED", maxEntries: 1 } })).id;
  S.evTeam = (await prisma.event.create({ data: { sportId: kabaddi.id, tournamentId: T.id, name: "Men", gender: "MALE", rosterMin: 2 } })).id;
  S.ev2 = (await prisma.event.create({ data: { sportId: chess.id, tournamentId: T2.id, name: "Open", gender: "MIXED" } })).id;
  await assign(org.id, "ORGANIZER", T.id);
  await assign(org2.id, "ORGANIZER", T2.id);
  await assign(verifier.id, "VERIFICATION_OFFICER", T.id);
  S.d = (await prisma.delegation.create({ data: { tournamentId: T.id, institutionId: instA.id, status: "REGISTRATION_IN_PROGRESS", leadStaffId: rep.id, createdById: rep.id } })).id;
  S.dB = (await prisma.delegation.create({ data: { tournamentId: T.id, institutionId: instB.id, status: "REGISTRATION_IN_PROGRESS", leadStaffId: repB.id, createdById: repB.id } })).id;
  for (let i = 0; i < 6; i++) S[`a${i}`] = await mkStudent(`Alpha${i}`, instA.id);
  S.b0 = await mkStudent("Beta0", instB.id);
  S.pending = await mkStudent("Pending", instA.id, { status: "PENDING" });
  S.draftProfile = await mkStudent("Draft", instA.id, { status: "DRAFT" });
});

after(async () => {
  const t = ids.tournaments;
  const regIds = (await prisma.registration.findMany({ where: { OR: [{ tournamentId: { in: t } }, { studentId: { in: ids.students } }] }, select: { id: true } })).map((r) => r.id);
  const teamIds = (await prisma.team.findMany({ where: { tournamentId: { in: t } }, select: { id: true } })).map((r) => r.id);
  const either = { OR: [{ registrationId: { in: regIds } }, { teamId: { in: teamIds } }] };
  await prisma.registrationHistory.deleteMany({ where: either });
  await prisma.registrationReview.deleteMany({ where: either });
  await prisma.registrationSubmission.deleteMany({ where: either });
  await prisma.registrationCorrection.deleteMany({ where: either });
  await prisma.registrationDocument.deleteMany({ where: either });
  await prisma.registrationDeclaration.deleteMany({ where: either });
  await prisma.registrationResponse.deleteMany({ where: either });
  await prisma.teamMember.deleteMany({ where: { teamId: { in: teamIds } } });
  await prisma.team.deleteMany({ where: { id: { in: teamIds } } });
  await prisma.registration.deleteMany({ where: { id: { in: regIds } } });
  await prisma.registrationFormField.deleteMany({ where: { tournamentId: { in: t } } });
  await prisma.tournamentRequirement.deleteMany({ where: { tournamentId: { in: t } } });
  await prisma.tournamentConfigRevision.deleteMany({ where: { tournamentId: { in: t } } });
  await prisma.tournamentSettings.deleteMany({ where: { tournamentId: { in: t } } });
  await prisma.tournamentActivity.deleteMany({ where: { tournamentId: { in: t } } });
  await prisma.tournamentStatusChange.deleteMany({ where: { tournamentId: { in: t } } });
  await prisma.tournamentInvitation.deleteMany({ where: { tournamentId: { in: t } } });
  await prisma.delegation.deleteMany({ where: { tournamentId: { in: t } } });
  await prisma.event.deleteMany({ where: { tournamentId: { in: t } } });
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

test("state machine: only defined moves; no jumping from a draft to approved or back from withdrawn", () => {
  assert.equal(canMove("DRAFT", "APPROVED"), false);
  assert.equal(canMove("WITHDRAWN", "PENDING_REVIEW"), false);
  assert.equal(canMove("CORRECTION_REQUESTED", "APPROVED"), false);
  assert.equal(canMove("CORRECTION_REQUESTED", "RESUBMITTED"), true);
  assert.equal(canMove("WAITLISTED", "APPROVED"), true);
  assert.equal(canMove("APPROVED", "WITHDRAWN"), true);
});

test("registration methods, profile and window come from the tournament (nothing hardcoded)", async () => {
  await rejects(startEntry(S.draftProfile, S.ev, stu(S.draftProfile) as never, null), 409, /athlete profile/);
  await settings(S.T, "registration", { modes: ["TEAM"] });
  await rejects(startEntry(S.a0, S.ev, stu(S.a0) as never, null), 409, /individual/);
  await settings(S.T, "registration", { modes: ["INDIVIDUAL", "TEAM", "DELEGATION"] });
  await rejects(startEntry(S.a0, S.evTeam, stu(S.a0) as never, null), 409, /Team events/);
  // Window closed (direct API call after the deadline) → refused; a configured late window lets it through, marked late.
  await prisma.tournament.update({ where: { id: S.T2 }, data: { registrationClosesAt: new Date(Date.now() - day) } });
  await rejects(startEntry(S.a0, S.ev2, stu(S.a0) as never, null), 409, /closed/);
  const lateLocal = new Date(Date.now() + 2 * day + 5.5 * 3600_000).toISOString().slice(0, 16);
  await settings(S.T2, "registration", { lateRegistrationAllowed: true, lateRegistrationDeadline: lateLocal });
  const r = await startEntry(S.a0, S.ev2, stu(S.a0) as never, null);
  assert.equal((await submitRegistration("entry", r.id, stu(S.a0), null)).status, "PENDING_REVIEW");
  assert.equal((await prisma.registration.findUniqueOrThrow({ where: { id: r.id } })).late, true);
  // Same click twice returns the same draft (no duplicates); a second registration for the same event is refused.
  const d1 = await startEntry(S.a1, S.ev, stu(S.a1) as never, null);
  const d2 = await startEntry(S.a1, S.ev, stu(S.a1) as never, null);
  assert.equal(d1.id, d2.id);
  assert.equal(d2.resumed, true);
  S.r1 = d1.id;
});

test("dynamic form: safe field types, validation, only applicable fields, versioned with the settings", async () => {
  const actor = { type: "STAFF" as const, id: org.id, name: org.name, role: "OFFICIAL" as never };
  await rejects(saveFormField(S.T, { key: "Bad Key", label: "x", fieldType: "TEXT" }, actor, null), 400);
  await rejects(saveFormField(S.T, { key: "shirt", label: "Shirt size", fieldType: "SELECT", options: ["M"] }, actor, null), 400);
  await rejects(saveFormField(S.T, { key: "evil", label: "Evil", fieldType: "TEXT", validation: { pattern: "(a+)+$" } }, actor, null), 400); // no custom regex
  await saveFormField(S.T, { key: "shirt", label: "Shirt size", fieldType: "SELECT", options: ["S", "M", "L"], required: true }, actor, null);
  await saveFormField(S.T, { key: "contact_email", label: "Contact email", fieldType: "EMAIL", required: true }, actor, null);
  await saveFormField(S.T, { key: "team_only", label: "Team colours", fieldType: "TEXT", appliesTo: "TEAM" }, actor, null);
  await saveFormField(S.T, { key: "staff_note", label: "Staff note", fieldType: "TEXT", visibility: "REVIEWERS" }, actor, null);
  const v = stu(S.a1);
  await rejects(saveAnswers("entry", S.r1, { shirt: "XXL" }, v, null), 400);
  await rejects(saveAnswers("entry", S.r1, { contact_email: "not-an-email" }, v, null), 400);
  await rejects(saveAnswers("entry", S.r1, { team_only: "red" }, v, null), 400, /isn't part/);
  await rejects(saveAnswers("entry", S.r1, { staff_note: "hi" }, v, null), 400, /isn't part/);
  await saveAnswers("entry", S.r1, { shirt: "M" }, v, null);
  assert.equal((await prisma.registration.findUniqueOrThrow({ where: { id: S.r1 } })).status, "STARTED", "a saved draft is kept");
  await rejects(submitRegistration("entry", S.r1, v, null), 400); // contact_email missing
  await saveAnswers("entry", S.r1, { contact_email: "A@Example.com" }, v, null);
  // Publish v1 with the form; a field added afterwards is only a draft and isn't asked yet.
  await publishConfig(S.T, { reason: null, confirmImpact: true }, actor, null);
  await saveFormField(S.T, { key: "later", label: "Added later", fieldType: "TEXT", required: true }, actor, null);
  const d = await applicantDetail("entry", S.r1, v);
  assert.ok(d.fields.some((f) => f.key === "shirt") && !d.fields.some((f) => f.key === "later"), "the published form is used");
  assert.equal(d.answers.contact_email, "a@example.com");
});

test("documents and declarations: only configured ones, type/size checked from the bytes, history kept", async () => {
  const actor = { type: "STAFF" as const, id: org.id, name: org.name, role: "OFFICIAL" as never };
  await prisma.registrationFormField.updateMany({ where: { tournamentId: S.T, key: "later" }, data: { active: false } });
  const req = await prisma.tournamentRequirement.create({ data: { tournamentId: S.T, kind: "DOCUMENT", name: "Enrolment proof", appliesTo: "PARTICIPANT", mandatory: true, createdById: org.id } });
  const decl = await prisma.tournamentRequirement.create({ data: { tournamentId: S.T, kind: "DECLARATION", name: "Eligibility declaration", appliesTo: "PARTICIPANT", mandatory: true, createdById: org.id } });
  await publishConfig(S.T, { reason: "Documents added", confirmImpact: true }, actor, null);
  S.req = req.id; S.decl = decl.id;
  const v = stu(S.a1);
  await rejects(submitRegistration("entry", S.r1, v, null), 400);
  await rejects(uploadRegistrationDocument("entry", S.r1, { requirementId: "nope" }, { data: PDF, name: "x.pdf" }, v, null), 400);
  await rejects(uploadRegistrationDocument("entry", S.r1, { requirementId: req.id }, { data: PNG_AS_TXT, name: "x.pdf" }, v, null), 415);
  await rejects(uploadRegistrationDocument("entry", S.r1, { requirementId: req.id }, { data: new Uint8Array(11 * 1024 * 1024), name: "big.pdf" }, v, null), 413);
  await uploadRegistrationDocument("entry", S.r1, { requirementId: req.id }, { data: PDF, name: "first.pdf" }, v, null);
  await uploadRegistrationDocument("entry", S.r1, { requirementId: req.id }, { data: PDF, name: "second.pdf" }, v, null);
  const docs = await prisma.registrationDocument.findMany({ where: { registrationId: S.r1 }, orderBy: { createdAt: "asc" } });
  assert.deepEqual(docs.map((x) => x.status), ["REPLACED", "PENDING"], "the earlier file is kept, marked replaced");
  await acceptDeclaration("entry", S.r1, { requirementId: decl.id }, v, null);
  // Another athlete can't upload to, or see, this registration.
  await rejects(uploadRegistrationDocument("entry", S.r1, { requirementId: req.id }, { data: PDF, name: "x.pdf" }, stu(S.a2), null), 404);
  await rejects(applicantDetail("entry", S.r1, stu(S.a2)), 404);
});

test("submission never approves; approval needs every configured step; rejection needs a reason", async () => {
  const actor = { type: "STAFF" as const, id: org.id, name: org.name, role: "OFFICIAL" as never };
  await settings(S.T, "registration", { modes: ["INDIVIDUAL", "TEAM", "DELEGATION"], approvalSteps: ["DOCUMENTS", "ORGANISER"], waitlistEnabled: true });
  await publishConfig(S.T, { reason: "Review steps", confirmImpact: true }, actor, null);
  const v = stu(S.a1);
  const r = await submitRegistration("entry", S.r1, v, null);
  assert.equal(r.status, "PENDING_REVIEW", "the athlete is verified, but submitting alone doesn't approve");
  await rejects(submitRegistration("entry", S.r1, v, null), 409); // duplicate submission
  const receipt = await registrationReceipt("entry", S.r1, v);
  assert.ok(receipt.pdf.length > 500);
  await rejects(approveRegistration("entry", S.r1, null, org, null), 409, /Document review/);
  await rejects(passStep("entry", S.r1, "DOCUMENTS", null, org, null), 409, /Accept or reject/);
  await rejects(approveRegistration("entry", S.r1, null, verifier, null), 403); // can view, can't approve
  await rejects(approveRegistration("entry", S.r1, null, org2, null), 404); // another tournament's organiser
  // Invalid file → back for documents → replaced → back to review.
  const doc = await prisma.registrationDocument.findFirstOrThrow({ where: { registrationId: S.r1, status: "PENDING" } });
  await rejects(reviewDocument(doc.id, "REJECTED", null, org, null), 400);
  await markDocumentsMissing("entry", S.r1, [`R:${S.req}`], "The enrolment letter is not signed", org, null);
  assert.equal((await loadSubject("entry", S.r1)).status, "PENDING_DOCUMENTS");
  await uploadRegistrationDocument("entry", S.r1, { requirementId: S.req }, { data: PDF, name: "signed.pdf" }, v, null);
  assert.equal((await loadSubject("entry", S.r1)).status, "PENDING_REVIEW");
  const fresh = await prisma.registrationDocument.findFirstOrThrow({ where: { registrationId: S.r1, status: "PENDING" } });
  await reviewDocument(fresh.id, "ACCEPTED", null, org, null);
  await passStep("entry", S.r1, "DOCUMENTS", "Signed letter seen", org, null);
  assert.equal((await loadSubject("entry", S.r1)).status, "PENDING_REVIEW", "the organiser step still needs a person");
  await approveRegistration("entry", S.r1, "All good", org, null);
  assert.equal((await loadSubject("entry", S.r1)).status, "APPROVED");
  const notes = await prisma.notification.findMany({ where: { studentId: S.a1 } });
  assert.ok(notes.some((n) => /Approved/.test(n.title)), "the athlete is notified in the app");
  assert.ok((await prisma.staffNotification.count({ where: { staffId: org.id, kind: "REGISTRATION_REVIEW" } })) > 0, "reviewers are notified");
  // Rejecting needs a reason.
  const r2 = await startEntry(S.a2, S.ev, stu(S.a2) as never, null);
  await saveAnswers("entry", r2.id, { shirt: "S", contact_email: "x@y.example" }, stu(S.a2), null);
  await uploadRegistrationDocument("entry", r2.id, { requirementId: S.req }, { data: PDF, name: "e.pdf" }, stu(S.a2), null);
  await acceptDeclaration("entry", r2.id, { requirementId: S.decl }, stu(S.a2), null);
  await submitRegistration("entry", r2.id, stu(S.a2), null);
  await rejects(rejectRegistration("entry", r2.id, "", org, null), 400);
  await rejectRegistration("entry", r2.id, "Not a registered student this year", org, null);
  assert.equal((await loadSubject("entry", r2.id)).status, "REJECTED");
});

test("corrections: named fields only, documents re-uploaded, previous submission kept, deadlines enforced", async () => {
  const v = stu(S.a3);
  const r = await startEntry(S.a3, S.ev, v as never, null);
  await saveAnswers("entry", r.id, { shirt: "L", contact_email: "a3@x.example" }, v, null);
  await uploadRegistrationDocument("entry", r.id, { requirementId: S.req }, { data: PDF, name: "a.pdf" }, v, null);
  await acceptDeclaration("entry", r.id, { requirementId: S.decl }, v, null);
  await submitRegistration("entry", r.id, v, null);
  await rejects(requestCorrection("entry", r.id, { fields: ["shirt"], documents: [], message: "short", deadline: null }, org, null), 400);
  await rejects(requestCorrection("entry", r.id, { fields: ["nonsense"], documents: [], message: "Please fix the shirt size field", deadline: null }, org, null), 400);
  await requestCorrection("entry", r.id, { fields: ["shirt"], documents: [S.req], message: "Shirt size and a clearer enrolment proof, please", deadline: new Date(Date.now() + day) }, org, null);
  assert.equal((await loadSubject("entry", r.id)).status, "CORRECTION_REQUESTED");
  await rejects(saveAnswers("entry", r.id, { contact_email: "other@x.example" }, v, null), 409, /didn't ask/);
  await saveAnswers("entry", r.id, { shirt: "M" }, v, null);
  await rejects(resubmitRegistration("entry", r.id, "Changed the size", v, null), 400); // document not re-uploaded yet
  await uploadRegistrationDocument("entry", r.id, { requirementId: S.req }, { data: PDF, name: "clear.pdf" }, v, null);
  await resubmitRegistration("entry", r.id, "Changed the size and uploaded a clear scan", v, null);
  assert.equal((await loadSubject("entry", r.id)).status, "RESUBMITTED");
  const subs = await prisma.registrationSubmission.findMany({ where: { registrationId: r.id }, orderBy: { version: "asc" } });
  assert.equal(subs.length, 2);
  assert.equal(JSON.parse(subs[0].snapshot).answers.shirt, "L", "the first submission's values are kept");
  assert.equal(JSON.parse(subs[1].snapshot).answers.shirt, "M");
  assert.equal((await prisma.registrationCorrection.findFirstOrThrow({ where: { registrationId: r.id } })).status, "RESPONDED");
  // A missed deadline blocks resubmission until a reviewer extends it.
  await requestCorrection("entry", r.id, { fields: ["shirt"], documents: [], message: "One more check of the size please", deadline: new Date(Date.now() + day) }, org, null);
  await prisma.registrationCorrection.updateMany({ where: { registrationId: r.id, status: "OPEN" }, data: { deadline: new Date(Date.now() - 1000) } });
  assert.equal((await runRegistrationJobs()).corrections >= 1, true);
  await rejects(resubmitRegistration("entry", r.id, "Late answer", v, null), 409, /deadline/);
  await extendCorrection("entry", r.id, new Date(Date.now() + 2 * day), org, null);
  await resubmitRegistration("entry", r.id, "Size confirmed", v, null);
});

test("capacity: enforced under a lock (two at once for the last place), waitlist, promotion only as configured", async () => {
  const actor = { type: "STAFF" as const, id: org.id, name: org.name, role: "OFFICIAL" as never };
  await prisma.registrationFormField.updateMany({ where: { tournamentId: S.T }, data: { active: false } });
  await prisma.tournamentRequirement.updateMany({ where: { tournamentId: S.T }, data: { active: false } });
  await settings(S.T, "registration", { modes: ["INDIVIDUAL", "TEAM", "DELEGATION"], waitlistEnabled: false });
  await publishConfig(S.T, { reason: "No waitlist", confirmImpact: true }, actor, null);
  const [x, y] = await Promise.all([startEntry(S.a4, S.evSmall, stu(S.a4) as never, null), startEntry(S.a5, S.evSmall, stu(S.a5) as never, null)]);
  const results = await Promise.allSettled([submitRegistration("entry", x.id, stu(S.a4), null), submitRegistration("entry", y.id, stu(S.a5), null)]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1, "exactly one gets the last place");
  const refused = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
  assert.ok(refused.reason instanceof ApiError && refused.reason.status === 409 && /full/.test(refused.reason.message));
  const [winner, loser] = results[0].status === "fulfilled" ? [x.id, y.id] : [y.id, x.id];
  // With a waitlist and automatic promotion: the second goes on the waitlist and moves up when the place frees.
  await settings(S.T, "registration", { modes: ["INDIVIDUAL", "TEAM", "DELEGATION"], waitlistEnabled: true, waitlistPromotion: "AUTO_IN_ORDER" });
  await publishConfig(S.T, { reason: "Waitlist on", confirmImpact: true }, actor, null);
  const loserStudent = loser === x.id ? S.a4 : S.a5, winnerStudent = winner === x.id ? S.a4 : S.a5;
  assert.equal((await submitRegistration("entry", loser, stu(loserStudent), null)).waitlisted, true);
  const list = await listRegistrations(S.T, { status: "WAITLISTED" }, org);
  assert.equal(list.rows.find((r) => r.id === loser)?.waitlistPosition, 1);
  await withdrawRegistration("entry", winner, "Exam clash on that day", stu(winnerStudent), null);
  assert.equal((await loadSubject("entry", loser)).status, "PENDING_REVIEW", "promoted automatically because the settings say so");
  assert.equal((await prisma.registration.findUniqueOrThrow({ where: { id: winner } })).status, "WITHDRAWN", "kept, not deleted");
});

test("withdrawal rules come from the settings; organiser approval when required", async () => {
  const actor = { type: "STAFF" as const, id: org.id, name: org.name, role: "OFFICIAL" as never };
  const sid = await mkStudent("Withdrawer", S.instA);
  const v = stu(sid);
  const r = await startEntry(sid, S.ev, v as never, null);
  await submitRegistration("entry", r.id, v, null);
  await settings(S.T, "registration", { modes: ["INDIVIDUAL", "TEAM", "DELEGATION"], withdrawal: "NOT_ALLOWED" });
  await publishConfig(S.T, { reason: "No withdrawals", confirmImpact: true }, actor, null);
  await rejects(withdrawRegistration("entry", r.id, "Changed my mind", v, null), 409);
  await settings(S.T, "registration", { modes: ["INDIVIDUAL", "TEAM", "DELEGATION"], withdrawal: "NEEDS_APPROVAL" });
  await publishConfig(S.T, { reason: "Withdrawals need approval", confirmImpact: true }, actor, null);
  const res = await withdrawRegistration("entry", r.id, "Injured my wrist", v, null);
  assert.equal((res as { requested?: boolean }).requested, true);
  await decideWithdrawal("entry", r.id, true, "Medical note seen", org, null);
  assert.equal((await loadSubject("entry", r.id)).status, "WITHDRAWN");
});

test("institutions: representatives enter only their own athletes; ids never come from the browser; isolation", async () => {
  const actor = { type: "STAFF" as const, id: org.id, name: org.name, role: "OFFICIAL" as never };
  await settings(S.T, "registration", { modes: ["INDIVIDUAL", "TEAM", "DELEGATION"], approvalSteps: ["INSTITUTION", "ORGANISER"] });
  await publishConfig(S.T, { reason: "Institution step", confirmImpact: true }, actor, null);
  await rejects(startInstitutionEntry(S.d, S.b0, S.ev, rep, null), 404); // athlete of another institution
  await rejects(startInstitutionEntry(S.dB, S.a0, S.ev, rep, null), 404); // someone else's delegation
  const e = await startInstitutionEntry(S.d, S.a0, S.ev, rep, null);
  const row = await prisma.registration.findUniqueOrThrow({ where: { id: e.id } });
  assert.equal(row.institutionId, S.instA);
  assert.equal(row.type, "DELEGATION");
  await submitRegistration("entry", e.id, rep, null);
  await rejects(applicantDetail("entry", e.id, repB), 404, undefined); // other institution can't see it
  await rejects(saveAnswers("entry", e.id, {}, stu(S.a0), null), 403); // the athlete sees it but the institution runs it
  const st = await import("../../src/lib/registration-workflow").then((m) => m.stepState);
  const steps = await st(await loadSubject("entry", e.id), ["INSTITUTION", "ORGANISER"]);
  assert.ok(steps.passed.has("INSTITUTION"), "the institution itself submitted, so its confirmation is done");
  // Teams: own institution's players only; settings limit the squad.
  await settings(S.T, "teams", { maxTeamSize: 2, captainRequired: true });
  await publishConfig(S.T, { reason: "Team limits", confirmImpact: true }, actor, null);
  const t = await registerTeam({ eventId: S.evTeam, name: `Alpha ${tag}`, shortName: "ALP", delegationId: S.d }, rep, null);
  await rejects(registerTeam({ eventId: S.evTeam, name: `Beta ${tag}`, shortName: "BET", delegationId: S.d }, repB, null), 404); // not their delegation
  await rejects(teamMember(t.id, "add", { studentId: S.b0 }, rep, null), 409); // other institution's athlete
  await teamMember(t.id, "add", { studentId: S.a2 }, rep, null);
  await teamMember(t.id, "add", { studentId: S.a3 }, rep, null);
  await rejects(teamMember(t.id, "add", { studentId: S.a4 }, rep, null), 409, /full/);
  await rejects(submitRegistration("team", t.id, rep, null), 400); // captain required
  await teamMember(t.id, "captain", { studentId: S.a2 }, rep, null);
  assert.equal((await submitRegistration("team", t.id, rep, null)).status, "PENDING_REVIEW");
  await rejects(teamMember(t.id, "add", { studentId: S.a4 }, rep, null), 409); // locked after submission
  // A revoked representative loses access on the next request.
  await prisma.institutionRepresentative.updateMany({ where: { staffId: rep.id }, data: { status: "REVOKED" } });
  await rejects(applicantDetail("team", t.id, rep), 404);
  await prisma.institutionRepresentative.updateMany({ where: { staffId: rep.id }, data: { status: "APPROVED" } });
  // A suspended institution keeps read access but can't make registrations.
  await prisma.institution.update({ where: { id: S.instA }, data: { status: "SUSPENDED" } });
  await rejects(startInstitutionEntry(S.d, S.a1, S.evSmall, rep, null), 403);
  await prisma.institution.update({ where: { id: S.instA }, data: { status: "VERIFIED" } });
});

test("participation rules: internal tournaments and invitations", async () => {
  const T3 = await mkTournament("Part5 Internal", { scope: "INTERNAL" });
  const ev = await prisma.event.create({ data: { sportId: ids.sports[0], tournamentId: T3.id, name: "Open", gender: "MIXED" } });
  await rejects(startEntry(S.b0, ev.id, stu(S.b0) as never, null), 409, /MIT-WPU students only/);
  const T4 = await mkTournament("Part5 Invite", { scope: "INVITATIONAL" });
  const ev4 = await prisma.event.create({ data: { sportId: ids.sports[0], tournamentId: T4.id, name: "Open", gender: "MIXED" } });
  await settings(T4.id, "participation", { invitationRequired: true });
  await rejects(startEntry(S.b0, ev4.id, stu(S.b0) as never, null), 409, /invitation/);
  await prisma.tournamentInvitation.create({ data: { tournamentId: T4.id, institutionId: S.instB, status: "ACCEPTED", invitedById: admin.id } });
  assert.ok((await startEntry(S.b0, ev4.id, stu(S.b0) as never, null)).id);
});

test("export: filtered, permission-aware, no formulas, audited", async () => {
  await prisma.student.update({ where: { id: S.a3 }, data: { fullName: `=HYPERLINK("x") ${tag}` } });
  const { csv, count } = await exportRegistrations({ tournamentId: S.T }, { status: "EVERYTHING" }, org, null);
  assert.ok(count > 0);
  assert.ok(csv.includes(`"'=HYPERLINK(""x"") ${tag}"`), "formula cells are neutralised");
  assert.ok(!/api\/registration-docs/.test(csv), "no document links");
  const inst = await exportRegistrations({ tournamentId: S.T, institutionId: S.instA }, { status: "EVERYTHING" }, rep, null);
  assert.ok(!inst.csv.includes(`Beta0 ${tag}`), "an institution's export has only its own registrations");
  await rejects(exportRegistrations({ tournamentId: S.T, institutionId: S.instA }, {}, repB, null), 403);
  await rejects(exportRegistrations({ tournamentId: S.T }, {}, org2, null), 404);
  assert.ok(await prisma.auditLog.findFirst({ where: { actorId: org.id, action: "DATA_EXPORTED" } }));
});

test("tournament cancelled: registrations are cancelled and kept; the upgrade renames older statuses with history", async () => {
  const T5 = await mkTournament("Part5 Cancel");
  const ev = await prisma.event.create({ data: { sportId: ids.sports[0], tournamentId: T5.id, name: "Open", gender: "MIXED" } });
  const r = await startEntry(S.a1, ev.id, stu(S.a1) as never, null);
  await submitRegistration("entry", r.id, stu(S.a1), null);
  const n = await closeRegistrationsForTournament(T5.id, "Tournament cancelled: venue unavailable", { type: "SYSTEM" });
  assert.equal(n, 1);
  assert.equal((await prisma.registration.findUniqueOrThrow({ where: { id: r.id } })).status, "CANCELLED");
  // Older stored values.
  const old = await prisma.registration.create({ data: { studentId: S.pending, eventId: S.ev2, status: "PENDING_VERIFICATION" } });
  await upgradeRegistrations();
  const up = await prisma.registration.findUniqueOrThrow({ where: { id: old.id } });
  assert.equal(up.status, "PENDING_REVIEW");
  assert.equal(up.tournamentId, S.T2);
  assert.ok(await prisma.registrationHistory.findFirst({ where: { registrationId: old.id, fromStatus: "PENDING_VERIFICATION", toStatus: "PENDING_REVIEW" } }));
  await upgradeRegistrations(); // safe to re-run
  assert.equal(await prisma.registrationHistory.count({ where: { registrationId: old.id } }), 1);
});

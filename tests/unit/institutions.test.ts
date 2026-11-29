// Part 2 — Institutions & Delegations, through the real services and database.
// Registry + duplicates, verification, representatives (request → approve / info / reject / revoke), invitations
// (invite, skip, accept, decline, expire, resend), delegations (edit, submit, double submit, correction, approve,
// reject, resubmit, cancel), documents (validation, replacement, access), merge, legacy-name mapping, and the
// cross-institution / cross-tournament isolation rules.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../../src/lib/prisma";
import { ApiError } from "../../src/lib/api";
import type { Actor } from "../../src/lib/audit";
import { can } from "../../src/lib/permissions";
import { assignRole } from "../../src/lib/role-assignments";
import { addAlias, createInstitution, DuplicateWarning, findSimilar, mergeInstitutions, nameSimilarity, normaliseInstitutionName, setInstitutionStatus, updateInstitution } from "../../src/lib/institutions";
import { approveRequest, rejectRequest, requestMoreInfo, requestRepresentation, revokeRepresentative, submitRequest, updateRequest, withdrawRequest } from "../../src/lib/representatives";
import { delegationFor, inviteInstitutions, respondToInvitation, resendInvitation, reviewDelegation, startDelegation, submitDelegation, updateDelegation, withdrawInvitation } from "../../src/lib/delegations";
import { mayAccessDocument, openDocument, reviewDocument, uploadInstitutionDocument } from "../../src/lib/institution-documents";
import { mapToInstitution, scanLegacyNames, undoMapping } from "../../src/lib/institution-mapping";
import { transitionTournament } from "../../src/lib/tournament-lifecycle";

type StaffActor = Extract<Actor, { type: "STAFF" }>;
const tag = `in${Date.now().toString(36)}`;
const T = (s: string) => `${s} ${tag}`; // unique names so reruns never collide with real or earlier data
const status = (p: Promise<unknown>, code: number) => assert.rejects(p, (e: unknown) => e instanceof ApiError && e.status === code);
const act = (u: { id: string; name: string; role: string }): StaffActor => ({ type: "STAFF", id: u.id, name: u.name, role: u.role as StaffActor["role"] });
const PDF = new Uint8Array(Buffer.from("%PDF-1.4\n% test document for unit tests\n%%EOF\n"));
const ids = { staff: [] as string[], institutions: [] as string[], tournaments: [] as string[], events: [] as string[], sport: "", students: [] as string[] };

async function mk(name: string, role: string) {
  const u = await prisma.staffUser.create({ data: { email: `${name.toLowerCase().replace(/\W/g, "")}-${tag}@t.example`, name, role, passwordHash: "x" } });
  ids.staff.push(u.id);
  return act(u);
}
let admin: StaffActor, org1: StaffActor, org2: StaffActor, repA: StaffActor, repB: StaffActor, outsider: StaffActor;
let T1 = "", T2 = "", E1 = "";

before(async () => {
  admin = await mk("Inst Admin", "SUPER_ADMIN");
  org1 = await mk("Organiser One", "OFFICIAL");
  org2 = await mk("Organiser Two", "OFFICIAL");
  repA = await mk("Rep A", "REPRESENTATIVE");
  repB = await mk("Rep B", "REPRESENTATIVE");
  outsider = await mk("Outsider", "REPRESENTATIVE");
  const sport = await prisma.sport.create({ data: { name: T("Sport"), slug: `s-${tag}` } });
  ids.sport = sport.id;
  for (const n of ["One", "Two"]) {
    const t = await prisma.tournament.create({ data: { name: T(`Inter Cup ${n}`), slug: `ic-${n}-${tag}`.toLowerCase(), season: "2026-27", status: "REGISTRATION_OPEN", scope: "INTER_UNIVERSITY", startDate: "2027-02-01", endDate: "2027-02-03" } });
    ids.tournaments.push(t.id);
    const e = await prisma.event.create({ data: { sportId: sport.id, tournamentId: t.id, name: "Open", gender: "MIXED" } });
    ids.events.push(e.id);
  }
  [T1, T2] = ids.tournaments;
  E1 = ids.events[0];
  await assignRole({ staffId: org1.id, role: "ORGANIZER", tournamentId: T1 }, admin, null);
  await assignRole({ staffId: org2.id, role: "ORGANIZER", tournamentId: T2 }, admin, null);
});

after(async () => {
  const inst = { in: ids.institutions };
  const dels = (await prisma.delegation.findMany({ where: { OR: [{ institutionId: inst }, { tournamentId: { in: ids.tournaments } }] }, select: { id: true } })).map((d) => d.id);
  await prisma.institutionDocument.deleteMany({ where: { institutionId: inst } });
  await prisma.delegationEvent.deleteMany({ where: { delegationId: { in: dels } } });
  await prisma.delegationManager.deleteMany({ where: { delegationId: { in: dels } } });
  await prisma.delegation.deleteMany({ where: { id: { in: dels } } });
  await prisma.tournamentInvitation.deleteMany({ where: { OR: [{ institutionId: inst }, { tournamentId: { in: ids.tournaments } }] } });
  await prisma.institutionRepresentative.deleteMany({ where: { institutionId: inst } });
  await prisma.roleAssignment.deleteMany({ where: { OR: [{ staffId: { in: ids.staff } }, { scopeId: inst }] } });
  await prisma.institutionNameMapping.deleteMany({ where: { sourceText: { contains: tag } } });
  await prisma.institutionMerge.deleteMany({ where: { OR: [{ sourceId: inst }, { targetId: inst }] } });
  await prisma.institutionEvent.deleteMany({ where: { OR: [{ institutionId: inst }, { tournamentId: { in: ids.tournaments } }] } });
  await prisma.student.deleteMany({ where: { id: { in: ids.students } } });
  await prisma.institutionAlias.deleteMany({ where: { institutionId: inst } });
  await prisma.institution.updateMany({ where: { id: inst }, data: { parentId: null, mergedIntoId: null } });
  await prisma.institution.deleteMany({ where: { id: inst } });
  await prisma.event.deleteMany({ where: { id: { in: ids.events } } });
  await prisma.sport.deleteMany({ where: { id: ids.sport } });
  await prisma.tournamentStatusChange.deleteMany({ where: { tournamentId: { in: ids.tournaments } } });
  await prisma.tournament.deleteMany({ where: { id: { in: ids.tournaments } } });
  await prisma.auditLog.deleteMany({ where: { actorId: { in: ids.staff } } });
  await prisma.staffUser.deleteMany({ where: { id: { in: ids.staff } } });
  await prisma.$disconnect();
});

const track = <T extends { id: string }>(i: T) => { ids.institutions.push(i.id); return i; };
let A = "", B = "", repAReq = "";

test("names: normalisation and similarity catch the usual variants without merging anything", () => {
  const n = normaliseInstitutionName;
  assert.equal(n("MIT-WPU"), "MIT WPU");
  assert.ok(nameSimilarity(n("MIT WPU"), n("MIT World Peace University")) >= 0.8, "short form");
  assert.ok(nameSimilarity(n("MIT World Peace University Pune"), n("MIT World Peace University")) >= 0.8, "with city");
  assert.ok(nameSimilarity(n("COEP Technological University"), n("MIT World Peace University")) < 0.6, "different institutions");
});

test("registry: create, duplicate warning on create and rename, admin-only creation, aliases", async () => {
  const a = track(await createInstitution({ officialName: T("Alpha World Peace University"), shortName: `AWPU${tag}`, type: "UNIVERSITY", city: "Pune", state: "Maharashtra" }, { acknowledgeDuplicates: true }, admin, null)); // earlier runs may have left look-alikes
  A = a.id;
  assert.equal(a.status, "PENDING_VERIFICATION");
  await assert.rejects(createInstitution({ officialName: T("Alpha World Peace University Pune"), type: "UNIVERSITY" }, {}, admin, null), (e: unknown) => e instanceof DuplicateWarning && e.candidates.some((c) => c.id === A));
  const sim = await findSimilar(`AWPU${tag}`);
  assert.equal(sim[0]?.id, A, "short name finds it");
  await status(createInstitution({ officialName: T("Organiser Made College"), type: "COLLEGE" }, {}, org1, null), 403);
  const b = track(await createInstitution({ officialName: T("Beta Technological University"), type: "UNIVERSITY", officialEmail: "sports@beta.example" }, { acknowledgeDuplicates: true }, admin, null));
  B = b.id;
  await assert.rejects(updateInstitution(B, { officialName: T("Alpha World Peace University") }, {}, admin, null), (e: unknown) => e instanceof DuplicateWarning);
  await status(updateInstitution(B, { officialEmail: "not-an-email" }, {}, admin, null), 400);
  await addAlias(A, T("Alpha WPU Pune Campus"), admin, null);
  await status(addAlias(B, T("Alpha WPU Pune Campus"), admin, null), 409);
  // Affiliation: a college affiliated with B; no cycles.
  const c = track(await createInstitution({ officialName: T("Gamma Affiliated College"), type: "COLLEGE", parentId: B }, { acknowledgeDuplicates: true }, admin, null));
  await status(updateInstitution(B, { parentId: c.id }, {}, admin, null), 400);
});

test("verification: method required, reasons for reject/suspend/archive, illegal moves refused, history kept", async () => {
  await status(setInstitutionStatus(A, "VERIFIED", {}, admin, null), 400);
  await status(setInstitutionStatus(A, "VERIFIED", { method: "OFFICIAL_WEBSITE" }, org1, null), 403);
  await setInstitutionStatus(A, "VERIFIED", { method: "OFFICIAL_WEBSITE", notes: "Checked website" }, admin, null);
  await status(setInstitutionStatus(A, "REJECTED", { reason: "x" }, admin, null), 409); // verified → rejected isn't a move
  await status(setInstitutionStatus(A, "SUSPENDED", {}, admin, null), 400);
  await setInstitutionStatus(A, "SUSPENDED", { reason: "Pending enquiry" }, admin, null);
  await setInstitutionStatus(A, "VERIFIED", {}, admin, null); // reactivate keeps the original verification
  const inst = await prisma.institution.findUniqueOrThrow({ where: { id: A } });
  assert.equal(inst.verificationMethod, "OFFICIAL_WEBSITE");
  assert.ok((await prisma.institutionEvent.count({ where: { entityId: A, action: "STATUS" } })) >= 3);
});

test("representatives: nothing is granted before approval; unverified institutions can't get representatives", async () => {
  const r = await requestRepresentation({ institutionId: A, repType: "SPORTS_OFFICER", fullName: "Rep A", designation: "Director of Sports", officialEmail: "dsa@alpha.example" }, repA, null);
  repAReq = r.id;
  assert.equal(r.status, "DRAFT");
  assert.ok(!(await can(repA, "delegations.create", { institutionId: A })), "draft grants nothing");
  await status(requestRepresentation({ institutionId: A, repType: "SPORTS_OFFICER", fullName: "Rep A", designation: "x y", officialEmail: "a@a.example" }, repA, null), 409); // one open request
  await status(requestRepresentation({ institutionId: A, repType: "SPORTS_OFFICER", fullName: "Org", designation: "Head", officialEmail: "o@o.example" }, org1, null), 403); // only institution user accounts
  await submitRequest(r.id, repA, null);
  await status(submitRequest(r.id, outsider, null), 404); // someone else's request is invisible
  await requestMoreInfo(r.id, "Please attach the appointment letter", admin, null);
  await updateRequest(r.id, { repType: "SPORTS_OFFICER", fullName: "Rep A", designation: "Director of Sports", officialEmail: "dsa@alpha.example", authorizationInfo: "Letter ref 12/2026" }, repA, null);
  await submitRequest(r.id, repA, null);
  assert.ok(!(await can(repA, "delegations.create", { institutionId: A })), "submitted grants nothing");
  await approveRequest(r.id, "Letter checked", admin, null);
  assert.ok(await can(repA, "delegations.create", { institutionId: A }));
  assert.ok(!(await can(repA, "delegations.create", { institutionId: B })), "only their own institution");
  assert.ok(!(await can(repA, "institutions.verify")), "no platform authority");
  // B: proposed by its representative as a new institution? Here B exists but is unverified: approval must wait.
  const rb = await requestRepresentation({ institutionId: B, repType: "SPORTS_DEPARTMENT", fullName: "Rep B", designation: "Sports Officer", officialEmail: "so@beta.example", submit: true }, repB, null);
  await status(approveRequest(rb.id, null, admin, null), 409);
  await setInstitutionStatus(B, "VERIFIED", { method: "OFFICIAL_EMAIL" }, admin, null);
  await approveRequest(rb.id, null, admin, null);
  // A rejected request needs a reason.
  const ro = await requestRepresentation({ institutionId: A, repType: "FACULTY_COORDINATOR", fullName: "Outsider", designation: "Coach", officialEmail: "o@gmail.example", submit: true }, outsider, null);
  await status(rejectRequest(ro.id, "", admin, null), 400);
  await rejectRequest(ro.id, "Not a staff member of the institution", admin, null);
  assert.ok(!(await can(outsider, "institutions.view", { institutionId: A })));
});

test("a representative can propose a new institution; it waits for verification", async () => {
  const r = await requestRepresentation({ newInstitution: { officialName: T("Delta Institute of Sport"), type: "INSTITUTE", city: "Mumbai" }, acknowledgeDuplicates: true, repType: "AUTHORIZED_OFFICIAL", fullName: "Outsider", designation: "Registrar", officialEmail: "reg@delta.example", submit: true }, outsider, null);
  track({ id: r.institutionId });
  const inst = await prisma.institution.findUniqueOrThrow({ where: { id: r.institutionId } });
  assert.equal(inst.status, "PENDING_VERIFICATION");
  await status(approveRequest(r.id, null, admin, null), 409);
  await withdrawRequest(r.id, "Wrong institution name", outsider, null);
  assert.equal((await prisma.institutionRepresentative.findUniqueOrThrow({ where: { id: r.id } })).status, "WITHDRAWN");
});

let delA = "";
test("invitations: verified only, no duplicates, scoped to the tournament's organisers, accept opens a delegation", async () => {
  const c = track(await createInstitution({ officialName: T("Epsilon Unverified College"), type: "COLLEGE" }, { acknowledgeDuplicates: true }, admin, null));
  const res = await inviteInstitutions(T1, [A, B, c.id], { message: "Welcome", deadline: new Date(Date.now() + 7 * 86_400_000) }, org1, null);
  assert.deepEqual(res.invited.sort(), [A, B].sort());
  assert.ok(res.skipped.some((s) => s.institutionId === c.id && /pending verification/.test(s.reason)));
  assert.equal(res.emailStatus === "NOT_CONFIGURED" || res.emailStatus === "DEMO" || res.emailStatus === "NO_RECIPIENT", true, "never claims a real email when none is configured");
  const again = await inviteInstitutions(T1, [A], {}, org1, null);
  assert.equal(again.invited.length, 0, "no duplicate invitation");
  assert.equal(await prisma.tournamentInvitation.count({ where: { tournamentId: T1, institutionId: A } }), 1);
  await status(inviteInstitutions(T1, [A], {}, org2, null), 403); // organiser of another tournament
  await status(inviteInstitutions(T1, [A], {}, repA, null), 403);
  const invA = await prisma.tournamentInvitation.findUniqueOrThrow({ where: { tournamentId_institutionId: { tournamentId: T1, institutionId: A } } });
  const invB = await prisma.tournamentInvitation.findUniqueOrThrow({ where: { tournamentId_institutionId: { tournamentId: T1, institutionId: B } } });
  await status(respondToInvitation(invA.id, true, null, repB, null), 404); // B's representative can't touch A's invitation
  const r = await respondToInvitation(invA.id, true, null, repA, null);
  delA = r.delegationId!;
  await status(respondToInvitation(invA.id, true, null, repA, null), 409); // already accepted
  // Expiry, then resend with a new deadline, then decline.
  await prisma.tournamentInvitation.update({ where: { id: invB.id }, data: { deadline: new Date(Date.now() - 1000) } });
  await status(respondToInvitation(invB.id, true, null, repB, null), 409);
  assert.equal((await prisma.tournamentInvitation.findUniqueOrThrow({ where: { id: invB.id } })).status, "EXPIRED");
  await resendInvitation(invB.id, { deadline: new Date(Date.now() + 86_400_000) }, org1, null);
  await respondToInvitation(invB.id, false, "Exams that week", repB, null);
  assert.equal((await prisma.tournamentInvitation.findUniqueOrThrow({ where: { id: invB.id } })).status, "DECLINED");
  await status(startDelegation(T1, B, repB, null), 409); // declined: no delegation
  await status(withdrawInvitation(invA.id, "changed plans", org1, null), 409); // has a delegation: withdraw that instead
});

test("delegations: edit, complete-before-submit, no double submission, correction loop, approval, isolation", async () => {
  await status(delegationFor(delA, repB), 404); // another institution
  await status(delegationFor(delA, org2), 404); // another tournament's organiser
  assert.ok(await delegationFor(delA, org1)); // this tournament's organiser
  await status(submitDelegation(delA, true, repA, null), 400); // nothing filled in
  await updateDelegation(delA, { contactName: "Rep A", contactEmail: "dsa@alpha.example", eventIds: [E1], managers: [{ name: "Manager One", email: "m1@alpha.example" }], plannedParticipants: 12 }, repA, null);
  await status(updateDelegation(delA, { eventIds: [ids.events[1]] }, repA, null), 400); // event of another tournament
  await status(updateDelegation(delA, { notes: "x" }, repB, null), 404);
  await status(submitDelegation(delA, false, repA, null), 400); // declaration
  await submitDelegation(delA, true, repA, null);
  await status(submitDelegation(delA, true, repA, null), 409); // twice
  await status(reviewDelegation(delA, "APPROVE", null, org2, null), 404);
  await status(reviewDelegation(delA, "REJECT", "", org1, null), 400);
  await reviewDelegation(delA, "START_REVIEW", null, org1, null);
  await reviewDelegation(delA, "REQUEST_CORRECTION", "Add a second manager", org1, null);
  await updateDelegation(delA, { managers: [{ name: "Manager One", email: "m1@alpha.example" }, { name: "Manager Two", email: "m2@alpha.example" }] }, repA, null);
  await submitDelegation(delA, true, repA, null);
  await reviewDelegation(delA, "APPROVE", null, org1, null);
  const d = await prisma.delegation.findUniqueOrThrow({ where: { id: delA } });
  assert.equal(d.status, "APPROVED");
  assert.ok(d.confirmedAt);
  await status(updateDelegation(delA, { notes: "late change" }, repA, null), 409);
  assert.ok((await prisma.institutionEvent.count({ where: { entityType: "DELEGATION", entityId: delA } })) >= 6, "full history");
  // Rejected → resubmitted (B, open tournament, without invitation in T2).
  const dB = await startDelegation(T2, B, repB, null);
  assert.equal((await startDelegation(T2, B, repB, null)).id, dB.id, "starting twice returns the same delegation");
  await updateDelegation(dB.id, { contactName: "Rep B", contactEmail: "so@beta.example", eventIds: [ids.events[1]], managers: [{ name: "Manager B", email: "m@beta.example" }] }, repB, null);
  await submitDelegation(dB.id, true, repB, null);
  await reviewDelegation(dB.id, "REJECT", "Wrong events", org2, null);
  await submitDelegation(dB.id, true, repB, null);
  assert.equal((await prisma.delegation.findUniqueOrThrow({ where: { id: dB.id } })).status, "SUBMITTED");
});

test("a suspended institution's representatives keep read access only; revocation ends access at once", async () => {
  await setInstitutionStatus(B, "SUSPENDED", { reason: "Enquiry" }, admin, null);
  assert.ok(await can(repB, "delegations.view", { institutionId: B }));
  assert.ok(!(await can(repB, "delegations.submit", { institutionId: B })));
  await setInstitutionStatus(B, "VERIFIED", {}, admin, null);
  const rb = await prisma.institutionRepresentative.findFirstOrThrow({ where: { staffId: repB.id, institutionId: B, status: "APPROVED" } });
  await status(revokeRepresentative(rb.id, "", admin, null), 400);
  await revokeRepresentative(rb.id, "Left the institution", admin, null);
  assert.ok(!(await can(repB, "delegations.view", { institutionId: B })), "revoked: no access on the next check");
  assert.equal((await prisma.roleAssignment.findUniqueOrThrow({ where: { id: rb.roleAssignmentId! } })).status, "REVOKED");
});

test("documents: validated, private, replaceable with history, and only for those entitled", async () => {
  await status(uploadInstitutionDocument({ data: new Uint8Array(Buffer.from("MZ not a pdf file at all")), fileName: "x.exe", type: "DELEGATION_DECLARATION", delegationId: delA }, admin, null), 415);
  await status(uploadInstitutionDocument({ data: new Uint8Array(6 * 1024 * 1024).fill(0x25), fileName: "big.pdf", type: "OTHER", institutionId: A }, admin, null), 413);
  // A's private institution document and a delegation document.
  const priv = await uploadInstitutionDocument({ data: PDF, fileName: "proof.pdf", type: "INSTITUTION_PROOF", institutionId: A }, repA, null);
  await status(uploadInstitutionDocument({ data: PDF, fileName: "x.pdf", type: "OTHER", institutionId: A }, repB, null), 403);
  await status(uploadInstitutionDocument({ data: PDF, fileName: "x.pdf", type: "OTHER", delegationId: delA }, repA, null), 409); // approved: locked
  const del = await uploadInstitutionDocument({ data: PDF, fileName: "decl.pdf", type: "DELEGATION_DECLARATION", delegationId: delA }, admin, null);
  assert.ok(await mayAccessDocument(priv, repA, "institution_documents.download"));
  assert.ok(!(await mayAccessDocument(priv, repB, "institution_documents.download")), "other institution");
  assert.ok(!(await mayAccessDocument(priv, org1, "institution_documents.download")), "organisers don't see institutions' private documents");
  assert.ok(await mayAccessDocument(del, org1, "institution_documents.download"), "organiser sees delegation documents of their tournament");
  assert.ok(!(await mayAccessDocument(del, org2, "institution_documents.download")), "not of other tournaments");
  await status(openDocument(priv.id, org2, null), 404);
  const opened = await openDocument(del.id, org1, null);
  assert.ok(opened.data.length > 10);
  // Replacement keeps the old file as SUPERSEDED.
  const v2 = await uploadInstitutionDocument({ data: PDF, fileName: "proof-v2.pdf", type: "INSTITUTION_PROOF", institutionId: A, replacesId: priv.id }, repA, null);
  assert.equal((await prisma.institutionDocument.findUniqueOrThrow({ where: { id: priv.id } })).status, "SUPERSEDED");
  assert.equal(v2.replacesId, priv.id);
  // Review: organisers may review delegation documents of their tournament only; reasons for rejection.
  await status(reviewDocument(del.id, "REJECTED", "", org1, null), 400);
  await reviewDocument(del.id, "ACCEPTED", null, org1, null);
  await status(reviewDocument(v2.id, "ACCEPTED", null, org1, null), 404); // can't even see it
  // Representative-request evidence: requester and admins only.
  await status(uploadInstitutionDocument({ data: PDF, fileName: "letter.pdf", type: "REPRESENTATIVE_AUTHORIZATION", representativeId: repAReq }, repA, null), 409); // approved: closed
  const openReq = await requestRepresentation({ institutionId: B, repType: "DELEGATION_COORDINATOR", fullName: "Rep A", designation: "Coordinator", officialEmail: "c@beta.example" }, repA, null);
  const ev = await uploadInstitutionDocument({ data: PDF, fileName: "letter.pdf", type: "REPRESENTATIVE_AUTHORIZATION", representativeId: openReq.id }, repA, null);
  await status(uploadInstitutionDocument({ data: PDF, fileName: "letter.pdf", type: "REPRESENTATIVE_AUTHORIZATION", representativeId: openReq.id }, repB, null), 404);
  assert.ok(!(await mayAccessDocument(ev, org1, "institution_documents.view")));
  // Audit records hold no file contents or storage keys.
  const leaks = await prisma.auditLog.count({ where: { OR: [{ details: { contains: priv.storageKey } }, { summary: { contains: priv.storageKey } }, { details: { contains: "%PDF" } }] } });
  assert.equal(leaks, 0);
});

test("merge: references move, nothing is deleted, names become aliases; clashes are refused", async () => {
  const dup = track(await createInstitution({ officialName: T("Alpha WPU Duplicate"), type: "UNIVERSITY" }, { acknowledgeDuplicates: true }, admin, null));
  const s = await prisma.student.create({ data: { studentType: "OUTSIDE_INDIAN", email: `s-${tag}@t.example`, universityName: T("Alpha WPU Duplicate"), institutionId: dup.id } });
  ids.students.push(s.id);
  await status(mergeInstitutions(dup.id, A, "", admin, null), 400);
  await status(mergeInstitutions(dup.id, A, "Same university", org1, null), 403);
  const r = await mergeInstitutions(dup.id, A, "Same university", admin, null);
  assert.equal(r.moved.students, 1);
  assert.equal((await prisma.student.findUniqueOrThrow({ where: { id: s.id } })).institutionId, A);
  const src = await prisma.institution.findUniqueOrThrow({ where: { id: dup.id } });
  assert.equal(src.status, "MERGED");
  assert.equal(src.mergedIntoId, A);
  assert.ok(await prisma.institutionAlias.findFirst({ where: { institutionId: A, normalizedName: normaliseInstitutionName(T("Alpha WPU Duplicate")) } }));
  // A and B both take part in T1 (A: delegation; B: invitation) → merging them is refused.
  await status(mergeInstitutions(B, A, "test clash", admin, null), 409);
});

test("legacy names: scan suggests, mapping links and can be undone; typed text is never changed", async () => {
  const s = await prisma.student.create({ data: { studentType: "OUTSIDE_INDIAN", email: `l-${tag}@t.example`, universityName: T("beta technological university") } });
  ids.students.push(s.id);
  const sum = await scanLegacyNames(admin);
  assert.ok(sum.names >= 1);
  const m = await prisma.institutionNameMapping.findUniqueOrThrow({ where: { normalizedText: normaliseInstitutionName(T("beta technological university")) } });
  assert.equal(m.status, "SUGGESTED");
  assert.ok(JSON.parse(m.suggestions!).some((x: { id: string }) => x.id === B));
  assert.equal((await prisma.student.findUniqueOrThrow({ where: { id: s.id } })).institutionId, null, "the scan links nothing");
  const counts = await mapToInstitution(m.id, B, admin, null);
  assert.equal(counts.students, 1);
  const linked = await prisma.student.findUniqueOrThrow({ where: { id: s.id } });
  assert.equal(linked.institutionId, B);
  assert.equal(linked.universityName, T("beta technological university"), "original text kept");
  await undoMapping(m.id, admin, null);
  assert.equal((await prisma.student.findUniqueOrThrow({ where: { id: s.id } })).institutionId, null);
});

test("cancelling a tournament closes its delegations and open invitations", async () => {
  await transitionTournament(T2, "CANCELLED", { actor: admin, reason: "Venue unavailable" });
  const ds = await prisma.delegation.findMany({ where: { tournamentId: T2 } });
  assert.ok(ds.length >= 1 && ds.every((d) => d.status === "CANCELLED"));
});

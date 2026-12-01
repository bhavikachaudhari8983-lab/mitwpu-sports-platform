// Part 4 — tournament settings & rules through the real services and database.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { prisma } from "../../src/lib/prisma";
import { ApiError } from "../../src/lib/api";
import type { Actor } from "../../src/lib/audit";
import { assignRole } from "../../src/lib/role-assignments";
import { TOURNAMENT_SCOPES } from "../../src/lib/tournaments";
import { addEvent, saveWizardStep, toLocalInZone } from "../../src/lib/tournament-workflows";
import {
  attachRulebook, confirmRulebook, createRulebook, linkGoverningBody, saveCriterion, saveDeadline, saveGoverningBody, saveRequirement, saveRule, saveSection, setInstitutionRole,
  setRulebookStatus, updateEventConfig, updateRulebook, uploadRulebookFile,
} from "../../src/lib/tournament-settings";
import { checklistFrom, configAtVersion, configProblems, decideConfig, effectiveConfig, evaluateAutomatic, publishConfig, setRequiresApproval, submitConfig, upgradeSettings, withdrawConfig } from "../../src/lib/tournament-config-versions";
import { checklistFor } from "../../src/lib/verification-checklist";

type StaffActor = Extract<Actor, { type: "STAFF" }>;
const tag = `ts${Date.now().toString(36)}`;
const status = (p: Promise<unknown>, code: number) => assert.rejects(p, (e: unknown) => e instanceof ApiError && e.status === code);
const act = (u: { id: string; name: string; role: string }): StaffActor => ({ type: "STAFF", id: u.id, name: u.name, role: u.role as StaffActor["role"] });
const ids = { staff: [] as string[], tournaments: [] as string[], sports: [] as string[], institutions: [] as string[], gbs: [] as string[], rulebooks: [] as string[], students: [] as string[] };
const PDF = new Uint8Array(Buffer.from("%PDF-1.4\n% official rulebook test\n%%EOF\n"));
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const local = (n: number) => toLocalInZone(new Date(Date.now() + n * 86_400_000), "Asia/Kolkata");
async function mk(name: string, role: string) {
  const u = await prisma.staffUser.create({ data: { email: `${name.toLowerCase().replace(/\W/g, "")}-${tag}@t.example`, name, role, passwordHash: "x" } });
  ids.staff.push(u.id);
  return act(u);
}
let admin: StaffActor, admin2: StaffActor, org: StaffActor, other: StaffActor, officer: StaffActor;
let T = "", T2 = "", SA = "", SB = "", EA = "", EB = "", HOST = "";

before(async () => {
  admin = await mk("TS Admin", "ADMIN");
  admin2 = await mk("TS Admin Two", "SUPER_ADMIN");
  org = await mk("TS Organiser", "OFFICIAL");
  other = await mk("TS Other", "OFFICIAL");
  officer = await mk("TS Registration Officer", "OFFICIAL");
  for (const n of ["Hoops", "Chess"]) ids.sports.push((await prisma.sport.create({ data: { name: `TS ${n} ${tag}`, slug: `ts-${n}-${tag}`.toLowerCase(), isTeam: n === "Hoops" } })).id);
  [SA, SB] = ids.sports;
  T = await saveWizardStep(null, 1, { name: `TS Cup ${tag}`, season: "2026-27", category: "CHAMPIONSHIP", sportIds: [SA, SB] }, {}, admin, null);
  await saveWizardStep(T, 2, { scope: "INTER_UNIVERSITY" }, {}, admin, null);
  await saveWizardStep(T, 3, { startDate: day(30), endDate: day(33), registrationOpensAt: local(-1), registrationClosesAt: local(20), timezone: "Asia/Kolkata" }, {}, admin, null);
  T2 = await saveWizardStep(null, 1, { name: `TS Internal ${tag}`, season: "2026-27", category: "LEAGUE" }, {}, admin, null);
  ids.tournaments.push(T, T2);
  EA = (await addEvent(T, { sportId: SA, name: "Men", gender: "MALE" }, admin, null)).id;
  EB = (await addEvent(T, { sportId: SB, name: "Open", gender: "MIXED" }, admin, null)).id;
  await assignRole({ staffId: org.id, role: "ORGANIZER", tournamentId: T }, admin, null);
  await assignRole({ staffId: other.id, role: "ORGANIZER", tournamentId: T2 }, admin, null);
  await assignRole({ staffId: officer.id, role: "REGISTRATION_OFFICER", tournamentId: T }, admin, null);
  HOST = (await prisma.institution.create({ data: { officialName: `TS Host University ${tag}`, normalizedName: `TS HOST ${tag}`.toUpperCase(), type: "UNIVERSITY", status: "VERIFIED" } })).id;
  ids.institutions.push(HOST);
});

after(async () => {
  const tIn = { in: ids.tournaments };
  for (const m of ["tournamentConfigRevision", "tournamentGoverningBody", "tournamentRulebook", "tournamentRule", "tournamentCriterion", "tournamentRequirement", "tournamentDeadline", "tournamentInstitutionRole", "tournamentSettings", "tournamentActivity", "tournamentVenue", "tournamentSport", "tournamentStatusChange", "tournamentReview", "tournamentPostponement"] as const)
    await (prisma[m] as unknown as { deleteMany: (a: unknown) => Promise<unknown> }).deleteMany({ where: { tournamentId: tIn } });
  const evs = (await prisma.event.findMany({ where: { tournamentId: tIn }, select: { id: true } })).map((e) => e.id);
  await prisma.registration.deleteMany({ where: { eventId: { in: evs } } });
  await prisma.verificationDecision.deleteMany({ where: { studentId: { in: ids.students } } });
  await prisma.student.deleteMany({ where: { id: { in: ids.students } } });
  await prisma.event.deleteMany({ where: { id: { in: evs } } });
  await prisma.roleAssignment.deleteMany({ where: { OR: [{ tournamentId: tIn }, { staffId: { in: ids.staff } }] } });
  await prisma.tournament.deleteMany({ where: { id: tIn } });
  await prisma.rulebook.deleteMany({ where: { id: { in: ids.rulebooks } } });
  await prisma.rulebook.deleteMany({ where: { uploadedById: { in: ids.staff } } });
  await prisma.governingBody.deleteMany({ where: { OR: [{ id: { in: ids.gbs } }, { name: { contains: tag } }] } });
  await prisma.institution.deleteMany({ where: { id: { in: ids.institutions } } });
  await prisma.sport.deleteMany({ where: { id: { in: ids.sports } } });
  await prisma.auditLog.deleteMany({ where: { actorId: { in: ids.staff } } });
  await prisma.staffUser.deleteMany({ where: { id: { in: ids.staff } } });
  await prisma.$disconnect();
});

test("AIU is not hard-coded: no AIU scope, no AIU checks in the code, linking AIU implies nothing", async () => {
  assert.ok(!(TOURNAMENT_SCOPES as readonly string[]).includes("AIU"), "AIU is a governing body, not a participation scope");
  // No code outside the one-time migration may branch on an "AIU" scope or require AIU items by itself.
  const walk = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
  const offenders = walk("src").filter((f) => /\.(ts|tsx)$/.test(f) && !f.endsWith("tournament-config-versions.ts")).filter((f) => /scope\s*===\s*"AIU"|req\.add\("AIU"\)|maxAge:\s*25|under\s*25/i.test(readFileSync(f, "utf8")));
  assert.deepEqual(offenders, [], `hard-coded AIU logic in: ${offenders.join(", ")}`);
  const aiu = await saveGoverningBody(null, { name: `Association of Indian Universities ${tag}`, shortName: "AIU", orgType: "UNIVERSITY_AUTHORITY", website: "https://aiu.ac.in" }, admin, null);
  ids.gbs.push(aiu.id);
  await linkGoverningBody(T, aiu.id, { role: "PRIMARY" }, true, org, null);
  const { config } = await effectiveConfig(T);
  assert.equal(config.criteria.length, 0, "linking AIU creates no criteria");
  assert.deepEqual(checklistFrom(config, { isHost: false }), [], "no requirements are invented");
  assert.deepEqual(await evaluateAutomatic(config, { isHost: false, dob: "1990-01-01" }), [], "no universal age limit");
  const { errors } = await configProblems(T);
  assert.ok(errors.some((e) => e.includes("no rulebook is applied")), "the organiser must apply or confirm the applicable rules");
});

test("participation scope: an internal tournament can't take external institutions; invitational forces invitations", async () => {
  await status(saveSection(T2, "participation", { invitationRequired: true }, other, null), 409);
  await status(saveSection(T2, "registration", { modes: ["DELEGATION"] }, other, null), 409);
  await status(saveRequirement(T2, null, { kind: "DOCUMENT", name: "Institution letter", appliesTo: "INSTITUTION" }, other, null), 409);
  await saveSection(T2, "registration", { modes: ["INDIVIDUAL"] }, other, null);
  await status(saveSection(T, "registration", { modes: ["OPEN", "INVITATION"] }, org, null), 400);
  await saveSection(T, "registration", { modes: ["INDIVIDUAL", "TEAM", "DELEGATION"], waitlistEnabled: true, participantCapacity: 400 }, org, null);
  await saveSection(T, "participation", { delegationRequired: true, institutionApprovalRequired: true, eligibleInstitutionTypes: ["UNIVERSITY"] }, org, null);
  await prisma.tournament.update({ where: { id: T2 }, data: { scope: "INVITATIONAL" } });
  await saveSection(T2, "participation", { invitationRequired: false }, other, null);
  const s = await prisma.tournamentSettings.findUniqueOrThrow({ where: { tournamentId: T2 } });
  assert.equal(JSON.parse(s.participation).invitationRequired, true, "invitational tournaments always require invitations");
  assert.ok((await configProblems(T2)).warnings.some((w) => w.includes("no institutions are invited")));
  await prisma.tournament.update({ where: { id: T2 }, data: { scope: "OTHER" } });
  await status(saveSection(T2, "participation", {}, other, null), 400);
  await prisma.tournament.update({ where: { id: T2 }, data: { scope: "INTERNAL" } });
});

test("host & co-hosts come from the registry; scope separate from governing body", async () => {
  await setInstitutionRole(T, HOST, "CO_HOST", true, org, null);
  await status(setInstitutionRole(T, "nope", "CO_HOST", true, org, null), 400);
  await saveSection(T, "host", { organiserName: "Sports Office", organiserEmail: "sports@host.example" }, org, null);
  await status(saveSection(T, "host", { organiserEmail: "bad" }, org, null), 400);
  const t = await prisma.tournament.findUniqueOrThrow({ where: { id: T } });
  assert.equal(t.scope, "INTER_UNIVERSITY", "the governing body didn't change the scope");
});

test("governing bodies: library is admin-only; duplicates refused; several per tournament; none is fine", async () => {
  await status(saveGoverningBody(null, { name: `Federation ${tag}`, orgType: "NATIONAL_FEDERATION" }, org, null), 403);
  const fed = await saveGoverningBody(null, { name: `National Hoops Federation ${tag}`, orgType: "NATIONAL_FEDERATION" }, admin, null);
  ids.gbs.push(fed.id);
  await status(saveGoverningBody(null, { name: `National Hoops Federation ${tag}`, orgType: "NATIONAL_FEDERATION" }, admin, null), 409);
  await linkGoverningBody(T, fed.id, { role: "SANCTIONING", reference: "SAN-1" }, true, org, null);
  assert.equal(await prisma.tournamentGoverningBody.count({ where: { tournamentId: T } }), 2);
  assert.ok(!(await configProblems(T2)).errors.some((e) => e.includes("rulebook")), "a tournament with no governing body needs no rulebook");
});

let RB1 = "", RB2 = "", LINK = "";
test("rulebooks: upload, review, freeze, new version supersedes, tournaments keep their snapshot", async () => {
  const aiu = await prisma.governingBody.findFirstOrThrow({ where: { name: { contains: tag }, shortName: "AIU" } });
  const r1 = await createRulebook({ title: `AIU Hoops Regulations ${tag}`, governingBodyId: aiu.id, sportId: SA, edition: "2026-27", version: "1.0", documentType: "OFFICIAL_RULEBOOK", sourceUrl: "https://aiu.ac.in/sports", forTournamentId: T }, org, null);
  RB1 = r1.id; ids.rulebooks.push(RB1);
  await status(attachRulebook(T, RB1, null, org, null), 409); // drafts can't be applied
  await uploadRulebookFile(RB1, { data: PDF, name: "aiu-hoops.pdf" }, org, null);
  assert.equal((await prisma.rulebook.findUniqueOrThrow({ where: { id: RB1 } })).status, "UPLOADED");
  await status(setRulebookStatus(RB1, "VERIFIED", null, org, null), 403); // not the library permission
  await setRulebookStatus(RB1, "VERIFIED", "Checked against the source", admin, null);
  await status(updateRulebook(RB1, { title: "Changed", version: "1.0", documentType: "OFFICIAL_RULEBOOK" }, admin, null), 409); // frozen
  await attachRulebook(T, RB1, null, org, null);
  LINK = (await prisma.tournamentRulebook.findFirstOrThrow({ where: { tournamentId: T, rulebookId: RB1 } })).id;
  assert.ok((await configProblems(T)).errors.some((e) => e.includes("Confirm that")), "the organiser must confirm the version");
  await confirmRulebook(T, LINK, org, null);
  const r2 = await createRulebook({ title: `AIU Hoops Regulations ${tag}`, governingBodyId: aiu.id, version: "2.0", edition: "2027-28", documentType: "OFFICIAL_RULEBOOK", sourceUrl: "https://aiu.ac.in/sports", previousVersionId: RB1 }, admin, null);
  RB2 = r2.id; ids.rulebooks.push(RB2);
  await setRulebookStatus(RB2, "UNDER_REVIEW", null, admin2, null); // a source link but no file: review first
  await setRulebookStatus(RB2, "VERIFIED", null, admin2, null);
  assert.equal((await prisma.rulebook.findUniqueOrThrow({ where: { id: RB1 } })).status, "SUPERSEDED");
  const link = await prisma.tournamentRulebook.findUniqueOrThrow({ where: { id: LINK } });
  assert.equal(link.snapshotVersion, "1.0", "the tournament keeps the version it applied");
  assert.ok((await configProblems(T)).warnings.some((w) => w.includes("superseded")));
  await status(attachRulebook(T, RB1, SA, org, null), 409); // superseded versions can't be newly applied
});

test("eligibility criteria: entered values only, validated, conflicts refused, sport-specific, evaluated automatically", async () => {
  await status(saveCriterion(T, null, { name: "Age", category: "AGE", kind: "AGE_RANGE", params: { maxAge: 25 }, validationMethod: "AUTOMATIC", verifier: "VERIFICATION_OFFICER" }, org, null), 400); // no cut-off date
  await status(saveCriterion(T, null, { name: "Age", category: "AGE", kind: "AGE_RANGE", params: { minAge: 30, maxAge: 20, cutoffDate: "2026-07-01" }, validationMethod: "AUTOMATIC", verifier: "VERIFICATION_OFFICER" }, org, null), 400);
  await status(saveCriterion(T, null, { name: "Age", category: "AGE", kind: "AGE_RANGE", params: { maxAge: 24, cutoffDate: "2026-02-30" }, validationMethod: "AUTOMATIC", verifier: "VERIFICATION_OFFICER" }, org, null), 400);
  await saveCriterion(T, null, { name: "Age per the AIU regulations s.4", category: "AGE", kind: "AGE_RANGE", params: { minAge: 17, maxAge: 24, cutoffDate: "2026-07-01" }, validationMethod: "AUTOMATIC", verifier: "VERIFICATION_OFFICER", sportId: SA, ruleSource: "AIU Hoops Regulations 2026-27 s.4", rulebookId: RB1 }, org, null);
  await status(saveCriterion(T, null, { name: "Second age rule", category: "AGE", kind: "AGE_RANGE", params: { maxAge: 23, cutoffDate: "2026-07-01" }, validationMethod: "AUTOMATIC", verifier: "VERIFICATION_OFFICER", sportId: SA }, org, null), 409);
  await saveCriterion(T, null, { name: "Bona fide full-time student", category: "STUDENT_STATUS", kind: "MANUAL", validationMethod: "INSTITUTION_CONFIRMATION", evidence: "Bona fide certificate", verifier: "INSTITUTION_REPRESENTATIVE" }, org, null);
  await status(saveCriterion(T, null, { name: "X", category: "OTHER", kind: "MANUAL", validationMethod: "AUTOMATIC", verifier: "ORGANISER" }, org, null), 400);
  await status(saveCriterion(T, null, { name: "X", category: "OTHER", kind: "MANUAL", validationMethod: "OFFICIAL_CHECK", verifier: "ORGANISER" }, officer, null), 403); // view-only role
  const { config } = await effectiveConfig(T);
  const hoops = checklistFrom(config, { isHost: false, eventIds: [EA] });
  const chess = checklistFrom(config, { isHost: false, eventIds: [EB] });
  assert.ok(hoops.some((i) => i.label.startsWith("Age")) && !chess.some((i) => i.label.startsWith("Age")), "sport-specific: the age rule applies to hoops only");
  const fails = await evaluateAutomatic(config, { isHost: false, dob: "1999-01-01", eventIds: [EA] });
  assert.equal(fails.length, 1);
  assert.ok((await evaluateAutomatic(config, { isHost: false, dob: "2006-03-01", eventIds: [EA] })).length === 0);
  assert.ok((await evaluateAutomatic(config, { isHost: false, dob: "1999-01-01", eventIds: [EB] })).length === 0, "chess has no age rule");
  // Another tournament's checklist is entirely different.
  const { config: c2 } = await effectiveConfig(T2);
  assert.deepEqual(checklistFrom(c2, { isHost: true }), []);
});

test("documents, team settings, events and deadlines are validated", async () => {
  await status(saveRequirement(T, null, { kind: "DOCUMENT", name: "Unknown doc", docType: "NOT_A_TYPE" }, org, null), 400);
  await saveRequirement(T, null, { kind: "DOCUMENT", name: "Bona fide certificate", docType: "BONAFIDE", participantCategory: "EXTERNAL_STUDENTS" }, org, null);
  await saveRequirement(T, null, { kind: "DECLARATION", name: "Eligibility declaration" }, org, null);
  await status(saveRequirement(T, null, { kind: "DOCUMENT", name: "Late doc", deadline: local(60) }, org, null), 400); // after the tournament
  const { config } = await effectiveConfig(T);
  assert.ok(checklistFrom(config, { isHost: false }).some((i) => i.label === "Bona fide certificate"));
  assert.ok(!checklistFrom(config, { isHost: true }).some((i) => i.label === "Bona fide certificate"), "external-only document not shown to host students");
  await status(saveSection(T, "teams", { minTeamSize: 12, maxTeamSize: 10 }, org, null), 400);
  await status(saveSection(T, "teams", { starters: 5, substitutes: 7, squadSize: 10 }, org, null), 400);
  await saveSection(T, "teams", { minTeamSize: 5, maxTeamSize: 12, starters: 5, substitutes: 7, squadSize: 12, managerRequired: true, captainRequired: true }, org, null);
  await status(addEvent(T, { sportId: SA, name: "Men", gender: "MALE" }, org, null).then(() => updateEventConfig(T, EA, { name: "Men", gender: "MALE" }, org, null)).then(async () => { const e = await prisma.event.findFirstOrThrow({ where: { tournamentId: T, name: "Men", id: { not: EA } } }); return updateEventConfig(T, e.id, { name: "Men" }, org, null); }), 409);
  await status(saveDeadline(T, null, { kind: "TEAM_SUBMISSION", at: local(40) }, org, null), 400); // after the end
  await saveDeadline(T, null, { kind: "TEAM_SUBMISSION", at: local(15) }, org, null);
  await status(saveDeadline(T, null, { kind: "DELEGATION", at: local(16) }, org, null), 400); // must be before team submission
  await saveDeadline(T, null, { kind: "DELEGATION", at: local(10) }, org, null);
  await status(saveDeadline(T, null, { kind: "APPEAL", at: local(5) }, org, null), 400); // appeals can't close before the start
});

test("versions: publish freezes; later edits stay draft; impact needs confirmation; history kept", async () => {
  // Leave the hoops sport's duplicate event inactive so publishing isn't blocked by it.
  await status(publishConfig(T, {}, other, null), 404);
  const v1 = await publishConfig(T, {}, org, null);
  assert.equal(v1.version, 1);
  const s = await prisma.student.create({ data: { studentType: "OUTSIDE_INDIAN", email: `st-${tag}@t.example`, fullName: "TS Athlete", dob: "2005-05-05" } });
  ids.students.push(s.id);
  await prisma.registration.create({ data: { studentId: s.id, eventId: EB, status: "APPROVED" } });
  await saveCriterion(T, null, { name: "Chess rating card", category: "OTHER", kind: "MANUAL", validationMethod: "DOCUMENT_CHECK", verifier: "VERIFICATION_OFFICER", sportId: SB }, org, null);
  assert.equal((await prisma.tournamentSettings.findUniqueOrThrow({ where: { tournamentId: T } })).state, "DRAFT");
  const eff = await effectiveConfig(T);
  assert.equal(eff.version, 1);
  assert.ok(!eff.config.criteria.some((c) => c.name === "Chess rating card"), "the published version doesn't change until a new one is published");
  await status(publishConfig(T, {}, org, null), 400); // reason required now
  await assert.rejects(publishConfig(T, { reason: "Added the chess rating requirement" }, org, null), (e: unknown) => e instanceof ApiError && e.status === 409 && (e as unknown as { impact: { entries: number } }).impact.entries === 1);
  const v2 = await publishConfig(T, { reason: "Added the chess rating requirement", confirmImpact: true }, org, null);
  assert.equal(v2.version, 2);
  assert.equal((await prisma.registration.findFirstOrThrow({ where: { studentId: s.id } })).status, "APPROVED", "existing entries are not changed");
  const old = await configAtVersion(T, 1);
  assert.ok(old && !old.criteria.some((c) => c.name === "Chess rating card"), "version 1 is preserved");
  const rev = await prisma.tournamentConfigRevision.findFirstOrThrow({ where: { tournamentId: T, version: 2 } });
  assert.ok(JSON.parse(rev.changes!).some((c: { item: string }) => c.item === "Chess rating card"));
  // The desk checklist now comes from the configuration.
  const desk = await checklistFor(s.id);
  assert.equal(desk.find((r) => r.item === "AIU")?.required, false);
  assert.equal(desk.find((r) => r.item === "STUDENT_STATUS")?.required, true, "from the configured bona fide criterion");
});

test("approval workflow and cross-tournament protection", async () => {
  await status(setRequiresApproval(T, true, org, null), 403);
  await setRequiresApproval(T, true, admin, null);
  await saveRule(T, null, { category: "CONDUCT", title: "Fair play", body: "Respect officials and opponents." }, org, null);
  await status(publishConfig(T, { reason: "Added conduct rule", confirmImpact: true }, org, null), 409); // needs approval
  await submitConfig(T, "Conduct rule added", org, null);
  await status(saveRule(T, null, { category: "CONDUCT", title: "More", body: "x" }, org, null), 409); // edits wait
  await status(decideConfig(T, "APPROVED", null, org, null), 403);
  await status(decideConfig(T, "CHANGES_REQUESTED", "", admin, null), 400);
  await decideConfig(T, "CHANGES_REQUESTED", "Cite the rulebook section", admin, null);
  await submitConfig(T, "Cited", org, null);
  await withdrawConfig(T, org);
  await submitConfig(T, "Cited, again", org, null);
  await decideConfig(T, "APPROVED", "OK", admin, null);
  const v3 = await publishConfig(T, { reason: "Conduct rule approved", confirmImpact: true }, org, null);
  assert.equal(v3.version > 2, true);
  await status(saveRule(T, null, { category: "MATCH", title: "x", body: "y" }, other, null), 404); // other tournament's organiser
  await status(saveSection(T, "teams", { minTeamSize: 2 }, other, null), 404);
});

test("existing tournaments: the old AIU scope is migrated to configured, to-be-confirmed requirements", async () => {
  const legacy = await prisma.tournament.create({ data: { name: `TS Legacy AIU ${tag}`, slug: `ts-legacy-${tag}`, season: "2026-27", status: "PUBLISHED", scope: "AIU", requiredDocs: "MEDICAL_CERT" } });
  ids.tournaments.push(legacy.id);
  await upgradeSettings();
  const t = await prisma.tournament.findUniqueOrThrow({ where: { id: legacy.id } });
  assert.equal(t.scope, "INTER_UNIVERSITY");
  assert.ok(await prisma.tournamentGoverningBody.findFirst({ where: { tournamentId: legacy.id } }));
  const crit = await prisma.tournamentCriterion.findMany({ where: { tournamentId: legacy.id } });
  assert.ok(crit.every((c) => c.needsConfirmation) && !crit.some((c) => c.kind === "AGE_RANGE"), "no age rule is invented; carried-over items need confirmation");
  assert.ok(await prisma.tournamentRequirement.findFirst({ where: { tournamentId: legacy.id, docType: "MEDICAL_CERT" } }), "old required documents copied");
  assert.ok((await configProblems(legacy.id)).errors.some((e) => e.includes("Confirm or remove")));
  await upgradeSettings(); // re-run changes nothing
  assert.equal(await prisma.tournamentCriterion.count({ where: { tournamentId: legacy.id } }), crit.length);
});

// Part 3 — tournament lifecycle management through the real services and database: wizard (create, drafts,
// validation, duplicates), readiness, approval, registration open / close / deadline, date changes with conflicts,
// postponement (with and without dates, repeated), venues, pause / resume and the scoring gate, completion checklist,
// archive / reopen, cancellation (nothing deleted), visibility, notifications, scope and unauthorised access.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../../src/lib/prisma";
import { ApiError } from "../../src/lib/api";
import type { Actor } from "../../src/lib/audit";
import { assignRole } from "../../src/lib/role-assignments";
import { checkTransition, phaseOf, transitionTournament } from "../../src/lib/tournament-lifecycle";
import {
  DateConflictWarning, TournamentDuplicateWarning, addEvent, applyDeadlines, archiveTournament, assertMatchOperable, cancelTournament, changeDates, changeVenue, completeTournament,
  completionChecklist, confirmPostponedDates, correctClosedTournament, decideApproval, openRegistration, parseLocalInZone, pauseTournament, postponeTournament, publishProblems,
  reopenTournament, resumeFromPostponement, resumeTournament, saveWizardStep, setVisibility, submitForApproval, toLocalInZone,
} from "../../src/lib/tournament-workflows";
import { publicTournament } from "../../src/lib/public-tournament";
import { listTournaments, tournamentTimeline } from "../../src/lib/tournament-list";

type StaffActor = Extract<Actor, { type: "STAFF" }>;
const tag = `lc${Date.now().toString(36)}`;
const status = (p: Promise<unknown>, code: number) => assert.rejects(p, (e: unknown) => e instanceof ApiError && e.status === code);
const act = (u: { id: string; name: string; role: string }): StaffActor => ({ type: "STAFF", id: u.id, name: u.name, role: u.role as StaffActor["role"] });
const ids = { staff: [] as string[], tournaments: [] as string[], sport: "", venues: [] as string[], courts: [] as string[], students: [] as string[] };
async function mk(name: string, role: string) {
  const u = await prisma.staffUser.create({ data: { email: `${name.toLowerCase().replace(/\W/g, "")}-${tag}@t.example`, name, role, passwordHash: "x" } });
  ids.staff.push(u.id);
  return act(u);
}
let admin: StaffActor, admin2: StaffActor, org: StaffActor, other: StaffActor;
let T = "", T2 = "", V1 = "", V2 = "", C1 = "", E = "", M = "";
const iso = (d: Date) => toLocalInZone(d, "Asia/Kolkata");
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000);
const dayStr = (n: number) => inDays(n).toISOString().slice(0, 10);

before(async () => {
  admin = await mk("LC Admin", "ADMIN");
  admin2 = await mk("LC Admin Two", "SUPER_ADMIN");
  org = await mk("LC Organiser", "OFFICIAL");
  other = await mk("LC Other Organiser", "OFFICIAL");
  ids.sport = (await prisma.sport.create({ data: { name: `LC Sport ${tag}`, slug: `lc-${tag}` } })).id;
  for (const n of ["A", "B"]) {
    const v = await prisma.venue.create({ data: { name: `LC Venue ${n} ${tag}` } });
    ids.venues.push(v.id);
    ids.courts.push((await prisma.court.create({ data: { venueId: v.id, name: "Court 1" } })).id);
  }
  [V1, V2] = ids.venues;
  C1 = ids.courts[0];
});

after(async () => {
  const tIn = { in: ids.tournaments };
  const evs = (await prisma.event.findMany({ where: { tournamentId: tIn }, select: { id: true } })).map((e) => e.id);
  await prisma.notificationDelivery.deleteMany({ where: { notification: { tournamentId: tIn } } });
  await prisma.notification.deleteMany({ where: { tournamentId: tIn } });
  await prisma.match.deleteMany({ where: { eventId: { in: evs } } });
  await prisma.registration.deleteMany({ where: { eventId: { in: evs } } });
  await prisma.student.deleteMany({ where: { id: { in: ids.students } } });
  await prisma.event.deleteMany({ where: { id: { in: evs } } });
  await prisma.tournamentInvitation.deleteMany({ where: { tournamentId: tIn } });
  await prisma.delegation.deleteMany({ where: { tournamentId: tIn } });
  for (const m of ["tournamentActivity", "tournamentPostponement", "tournamentReview", "tournamentVenue", "tournamentSport", "tournamentStatusChange"] as const) await (prisma[m] as unknown as { deleteMany: (a: unknown) => Promise<unknown> }).deleteMany({ where: { tournamentId: tIn } });
  await prisma.roleAssignment.deleteMany({ where: { OR: [{ tournamentId: tIn }, { staffId: { in: ids.staff } }] } });
  await prisma.institutionEvent.deleteMany({ where: { tournamentId: tIn } });
  await prisma.tournament.deleteMany({ where: { id: tIn } });
  await prisma.court.deleteMany({ where: { id: { in: ids.courts } } });
  await prisma.venue.deleteMany({ where: { id: { in: ids.venues } } });
  await prisma.sport.deleteMany({ where: { id: ids.sport } });
  await prisma.auditLog.deleteMany({ where: { actorId: { in: ids.staff } } });
  await prisma.staffUser.deleteMany({ where: { id: { in: ids.staff } } });
  await prisma.$disconnect();
});

test("state machine: approval and registration stages follow each tournament's workflow", () => {
  const noApproval = { requiresApproval: false, hasRegistration: true };
  const approval = { requiresApproval: true, hasRegistration: true };
  assert.ok((checkTransition("DRAFT", "PUBLISHED", null, noApproval) as { kind?: string }).kind === "NEXT");
  const skip = checkTransition("DRAFT", "PUBLISHED", null, approval);
  assert.ok(skip.ok && skip.kind === "SKIP" && skip.adminOnly, "skipping approval is admin-only");
  assert.equal(checkTransition("DRAFT", "UNDER_REVIEW", null, noApproval).ok, false);
  const noReg = checkTransition("PUBLISHED", "VERIFICATION", null, { requiresApproval: false, hasRegistration: false });
  assert.ok(noReg.ok && noReg.kind === "NEXT", "no registration: straight on");
  assert.equal(checkTransition("FIXTURES_GENERATED", "SUSPENDED").ok, false, "pause only while in progress");
  assert.ok((checkTransition("CANCELLED", "ARCHIVED") as { kind?: string }).kind === "ARCHIVE");
  const reopen = checkTransition("ARCHIVED", "COMPLETED", "COMPLETED");
  assert.ok(reopen.ok && reopen.kind === "REOPEN" && reopen.needsReason && reopen.adminOnly);
  assert.equal(phaseOf("PARTICIPANTS_CONFIRMED"), "UPCOMING");
  assert.equal(phaseOf("SUSPENDED"), "PAUSED");
  assert.equal(phaseOf("CERTIFICATES_ISSUED"), "COMPLETED");
});

test("time zones: local times are read in the tournament's zone", () => {
  assert.equal(parseLocalInZone("2027-01-15T09:00", "Asia/Kolkata")!.toISOString(), "2027-01-15T03:30:00.000Z");
  assert.equal(parseLocalInZone("2027-07-01T09:00", "Europe/London")!.toISOString(), "2027-07-01T08:00:00.000Z");
  assert.equal(toLocalInZone(new Date("2027-01-15T03:30:00Z"), "Asia/Kolkata"), "2027-01-15T09:00");
});

test("wizard: platform permission to create, drafts saved step by step, validation, duplicate warning, history", async () => {
  await status(saveWizardStep(null, 1, { name: `LC Cup ${tag}`, season: "2026-27" }, {}, org, null), 403);
  await status(saveWizardStep(null, 2, { scope: "INTERNAL" }, {}, admin, null), 400);
  T = await saveWizardStep(null, 1, { name: `LC Cup ${tag}`, season: "2026-27", category: "CHAMPIONSHIP", sportIds: [ids.sport], edition: "1st" }, {}, admin, null);
  ids.tournaments.push(T);
  const t = await prisma.tournament.findUniqueOrThrow({ where: { id: T } });
  assert.equal(t.status, "DRAFT");
  assert.equal(t.visibility, "PRIVATE", "new tournaments start private");
  assert.ok(t.code?.startsWith("MWS-2026-"), `code ${t.code}`);
  await assert.rejects(saveWizardStep(null, 1, { name: `lc cup ${tag}`, season: "2026-27" }, {}, admin, null), (e: unknown) => e instanceof TournamentDuplicateWarning);
  await status(saveWizardStep(T, 2, { scope: "NOPE" }, {}, admin, null), 400);
  await saveWizardStep(T, 2, { scope: "INTER_UNIVERSITY", competitionType: "TEAM", governingBody: "AIU", formatSummary: "Knockout" }, {}, admin, null);
  await status(saveWizardStep(T, 3, { startDate: dayStr(20), endDate: dayStr(18) }, {}, admin, null), 400); // end before start
  await status(saveWizardStep(T, 3, { startDate: dayStr(20), endDate: dayStr(22), registrationOpensAt: iso(inDays(1)), registrationClosesAt: iso(inDays(30)) }, {}, admin, null), 400); // deadline after the end
  await status(saveWizardStep(T, 3, { startDate: dayStr(20), endDate: dayStr(22), timezone: "Mars/Olympus" }, {}, admin, null), 400);
  await saveWizardStep(T, 3, { startDate: dayStr(20), endDate: dayStr(22), registrationOpensAt: iso(inDays(-1)), registrationClosesAt: iso(inDays(10)), timezone: "Asia/Kolkata" }, {}, admin, null);
  await saveWizardStep(T, 4, { primaryVenueId: V1, venueDetails: "Main gate 2" }, {}, admin, null);
  await saveWizardStep(T, 6, { visibility: "PUBLIC", participantLimit: 200 }, {}, admin, null);
  const t2 = await prisma.tournament.findUniqueOrThrow({ where: { id: T } });
  assert.equal(t2.wizardStep, 6);
  assert.equal(t2.governingBody, "AIU");
  assert.equal(t2.scope, "INTER_UNIVERSITY", "scope and governing body are separate fields");
  assert.ok((await prisma.tournamentActivity.count({ where: { tournamentId: T } })) >= 5);
});

test("publishing needs complete information and an organiser; organisers act only in their own tournament", async () => {
  const problems = await publishProblems(T);
  assert.ok(problems.some((p) => p.includes("event")) && problems.some((p) => p.includes("organiser")), problems.join(" | "));
  await status(transitionTournament(T, "PUBLISHED", { actor: admin }), 409);
  E = (await addEvent(T, { sportId: ids.sport, name: "Open", gender: "MIXED" }, admin, null)).id;
  await assignRole({ staffId: org.id, role: "ORGANIZER", tournamentId: T }, admin, null);
  T2 = await saveWizardStep(null, 1, { name: `LC Other ${tag}`, season: "2026-27", category: "LEAGUE" }, {}, admin, null);
  ids.tournaments.push(T2);
  await assignRole({ staffId: other.id, role: "ORGANIZER", tournamentId: T2 }, admin, null);
  await status(transitionTournament(T, "PUBLISHED", { actor: other }), 403); // another tournament's organiser
  await transitionTournament(T, "PUBLISHED", { actor: org });
  const mine = await listTournaments({}, org);
  assert.ok(mine.rows.every((r) => r.id === T), "organisers list only their tournaments");
});

test("registration: opens only with a future deadline, closes at the deadline, reopening needs a reason", async () => {
  await openRegistration(T, {}, org, null);
  assert.equal((await prisma.tournament.findUniqueOrThrow({ where: { id: T } })).status, "REGISTRATION_OPEN");
  await prisma.tournament.update({ where: { id: T }, data: { registrationClosesAt: inDays(-0.01) } });
  await applyDeadlines(T);
  assert.equal((await prisma.tournament.findUniqueOrThrow({ where: { id: T } })).status, "REGISTRATION_CLOSED");
  await status(openRegistration(T, { reason: "Late entries from two colleges" }, org, null), 400); // deadline passed: new one needed
  await status(openRegistration(T, { newDeadline: iso(inDays(5)) }, org, null), 400); // reopening needs a reason
  await openRegistration(T, { newDeadline: iso(inDays(5)), reason: "Late entries from two colleges" }, org, null);
  assert.equal((await prisma.tournament.findUniqueOrThrow({ where: { id: T } })).status, "REGISTRATION_OPEN");
  await transitionTournament(T, "REGISTRATION_CLOSED", { actor: org });
});

test("date changes: reason, validation, conflicts with fixtures, old values kept, deadline extension doesn't reopen", async () => {
  const s = await prisma.student.create({ data: { studentType: "OUTSIDE_INDIAN", email: `st-${tag}@t.example`, fullName: "LC Athlete" } });
  ids.students.push(s.id);
  await prisma.registration.create({ data: { studentId: s.id, eventId: E, status: "APPROVED" } });
  M = (await prisma.match.create({ data: { eventId: E, round: 1, roundLabel: "R1", slot: 1, courtId: C1, scheduledAt: parseLocalInZone(`${dayStr(21)}T10:00`, "Asia/Kolkata") } })).id;
  await status(changeDates(T, { endDate: dayStr(25) }, "", {}, org, null), 400);
  await status(changeDates(T, { startDate: dayStr(30), endDate: dayStr(28) }, "Venue clash", {}, org, null), 400);
  await status(changeDates(T, { startDate: dayStr(20) }, "Board exams", {}, other, null), 403);
  await assert.rejects(changeDates(T, { startDate: dayStr(23), endDate: dayStr(25) }, "Board exams moved", {}, org, null), (e: unknown) => e instanceof DateConflictWarning && e.conflicts.matchesOutside === 1);
  const res = await changeDates(T, { startDate: dayStr(23), endDate: dayStr(25), registrationClosesAt: iso(inDays(8)) }, "Board exams moved", { acknowledgeConflicts: true }, org, null);
  assert.ok(res.registrationStaysClosed, "extending the deadline doesn't reopen registration");
  assert.equal((await prisma.tournament.findUniqueOrThrow({ where: { id: T } })).status, "REGISTRATION_CLOSED");
  const hist = await prisma.tournamentActivity.findFirst({ where: { tournamentId: T, category: "DATE", field: "startDate" }, orderBy: { createdAt: "desc" } });
  assert.equal(hist?.oldValue, dayStr(20));
  assert.equal(hist?.newValue, dayStr(23));
  assert.equal((await prisma.match.findUniqueOrThrow({ where: { id: M } })).scheduledAt?.toISOString(), parseLocalInZone(`${dayStr(21)}T10:00`, "Asia/Kolkata")!.toISOString(), "fixtures are never moved automatically");
  await prisma.match.update({ where: { id: M }, data: { scheduledAt: parseLocalInZone(`${dayStr(24)}T10:00`, "Asia/Kolkata") } });
});

test("postponement: without new dates, resume refused until confirmed, original dates kept, repeatable, athletes notified", async () => {
  const before = await prisma.tournament.findUniqueOrThrow({ where: { id: T } });
  const r = await postponeTournament(T, { reason: "Heavy rain forecast", invitationsAffected: true }, org, null);
  assert.equal(r.notification.inApp, 1, "the entered athlete gets an in-app notice");
  assert.notEqual(r.notification.institutionEmailStatus, "SENT", "no email is claimed without email delivery");
  const t = await prisma.tournament.findUniqueOrThrow({ where: { id: T } });
  assert.equal(t.status, "POSTPONED");
  assert.equal(t.postponementState, "NEW_DATE_PENDING");
  const p = await prisma.tournamentPostponement.findFirstOrThrow({ where: { tournamentId: T } });
  assert.equal(p.previousStartDate, before.startDate);
  assert.ok(JSON.parse(p.affected!).scheduledMatches >= 1);
  await status(resumeFromPostponement(T, {}, org, null), 409);
  await confirmPostponedDates(T, { startDate: dayStr(40), endDate: dayStr(42) }, "New slot at the stadium", { acknowledgeConflicts: true }, org, null);
  assert.equal((await prisma.tournament.findUniqueOrThrow({ where: { id: T } })).postponementState, "NEW_DATE_CONFIRMED");
  await resumeFromPostponement(T, {}, org, null);
  assert.equal((await prisma.tournament.findUniqueOrThrow({ where: { id: T } })).status, "REGISTRATION_CLOSED");
  await postponeTournament(T, { reason: "Stadium unavailable again", newStartDate: dayStr(50), newEndDate: dayStr(52), acknowledgeConflicts: true }, org, null);
  assert.equal(await prisma.tournamentPostponement.count({ where: { tournamentId: T } }), 2, "every postponement is kept");
  await resumeFromPostponement(T, {}, org, null);
  assert.ok((await prisma.notification.count({ where: { tournamentId: T, studentId: ids.students[0] } })) >= 3);
});

test("venues: add, change main venue (affected matches reported), refuse removing a venue with matches", async () => {
  await status(changeVenue(T, { action: "ADD", venueId: V2, reason: "" }, org, null), 400);
  await changeVenue(T, { action: "ADD", venueId: V2, reason: "Second hall needed" }, org, null);
  const r = await changeVenue(T, { action: "SET_PRIMARY", venueId: V2, reason: "Main hall under repair" }, org, null);
  assert.equal(r.matchesAffected, 1, "the match at the old main venue is reported, not moved");
  await status(changeVenue(T, { action: "REMOVE", venueId: V1, reason: "Not needed" }, org, null), 409);
  await status(changeVenue(T, { action: "ADD", venueId: V1, reason: "x x x" }, other, null), 403);
  assert.ok(await prisma.tournamentActivity.findFirst({ where: { tournamentId: T, category: "VENUE", field: "SET_PRIMARY" } }));
});

test("pause and resume: only in progress, reason required, scoring blocked while paused, nothing erased", async () => {
  await status(pauseTournament(T, { category: "WEATHER", reason: "Rain on court 1" }, org, null), 409); // not in progress
  await transitionTournament(T, "TOURNAMENT_IN_PROGRESS", { actor: admin, reason: "Started on paper at the venue" });
  await prisma.match.update({ where: { id: M }, data: { status: "LIVE", homeScore: 3, awayScore: 1 } });
  await status(pauseTournament(T, { category: "NOPE", reason: "Rain heavy" }, org, null), 400);
  const p = await pauseTournament(T, { category: "WEATHER", reason: "Heavy rain on court 1", notes: "Covers on" }, org, null);
  assert.equal(p.liveMatchesAtPause, 1);
  await status(assertMatchOperable(M), 409);
  const m = await prisma.match.findUniqueOrThrow({ where: { id: M } });
  assert.equal(m.homeScore, 3, "scores kept while paused");
  await resumeTournament(T, "Rain stopped", org, null);
  await assertMatchOperable(M);
  assert.equal((await prisma.tournament.findUniqueOrThrow({ where: { id: T } })).status, "TOURNAMENT_IN_PROGRESS");
});

test("completion: checklist adapts, blocks with open matches, admin override needs a reason; then edits are locked", async () => {
  const items = await completionChecklist(T);
  assert.equal(items.find((i) => i.key === "matches")?.state, "BLOCK");
  await status(completeTournament(T, { confirm: true }, org, null), 409);
  await status(completeTournament(T, { confirm: false }, admin, null), 400);
  await completeTournament(T, { confirm: true, overrideReason: "Final abandoned; result agreed by both teams" }, admin, null);
  const t = await prisma.tournament.findUniqueOrThrow({ where: { id: T } });
  assert.equal(t.status, "COMPLETED");
  assert.ok(t.completedAt && t.completedById === admin.id);
  await status(saveWizardStep(T, 1, { name: `LC Cup ${tag}`, season: "2026-27" }, {}, org, null), 409);
  await status(correctClosedTournament(T, { description: "Corrected" }, "Spelling fix", org, null), 403);
  await correctClosedTournament(T, { description: "Corrected description" }, "Spelling fix after the event", admin, null);
});

test("archive and reopen: archive keeps everything; only platform administrators reopen, with a reason", async () => {
  await status(archiveTournament(T, { confirm: false }, org, null), 400);
  await status(archiveTournament(T, { confirm: true }, org, null), 403); // organisers don't archive (tournament admins do)
  await archiveTournament(T, { confirm: true, notes: "Season closed" }, admin, null);
  assert.ok((await prisma.tournament.findUniqueOrThrow({ where: { id: T } })).archivedAt);
  assert.equal(await prisma.registration.count({ where: { eventId: E } }), 1, "records preserved");
  await status(reopenTournament(T, "Need to fix a result", org, null), 403);
  await reopenTournament(T, "Need to correct a result", admin, null);
  assert.equal((await prisma.tournament.findUniqueOrThrow({ where: { id: T } })).status, "COMPLETED");
});

test("approval workflow: submit, no self-approval, organisers can't approve, return for changes, approve", async () => {
  await saveWizardStep(T2, 6, { requiresApproval: true }, {}, admin, null);
  await status(saveWizardStep(T2, 6, { requiresApproval: false }, {}, other, null), 403);
  await saveWizardStep(T2, 3, { startDate: dayStr(60), endDate: dayStr(61), registrationOpensAt: iso(inDays(1)), registrationClosesAt: iso(inDays(50)) }, {}, other, null);
  await addEvent(T2, { sportId: ids.sport, name: "Singles", gender: "MALE" }, other, null);
  await status(transitionTournament(T2, "PUBLISHED", { actor: other }), 403); // approval can't be skipped by organisers
  await submitForApproval(T2, "Ready", other, null);
  await status(decideApproval(T2, "APPROVED", null, other, null), 403);
  await status(decideApproval(T2, "CHANGES_REQUESTED", "", admin, null), 400);
  await decideApproval(T2, "CHANGES_REQUESTED", "Add the rules document", admin, null);
  assert.equal((await prisma.tournament.findUniqueOrThrow({ where: { id: T2 } })).status, "DRAFT");
  await submitForApproval(T2, "Rules added", admin2, null);
  await status(decideApproval(T2, "APPROVED", null, admin2, null), 403); // own submission
  await decideApproval(T2, "APPROVED", "Looks good", admin, null);
  assert.equal((await prisma.tournament.findUniqueOrThrow({ where: { id: T2 } })).status, "APPROVED");
  assert.equal(await prisma.tournamentReview.count({ where: { tournamentId: T2 } }), 2);
});

test("visibility: private / internal / public decide the public page; cancellation keeps every record", async () => {
  await transitionTournament(T2, "PUBLISHED", { actor: other });
  const slug = (await prisma.tournament.findUniqueOrThrow({ where: { id: T2 } })).slug;
  await setVisibility(T2, "PRIVATE", "Not announced yet", other, null);
  assert.equal(await publicTournament(slug, null), null);
  await setVisibility(T2, "INTERNAL", "Campus only", other, null);
  assert.equal(await publicTournament(slug, null), null);
  assert.ok(await publicTournament(slug, { role: "OFFICIAL", isOurUniversity: true }));
  await setVisibility(T2, "PUBLIC", "Announced", other, null);
  assert.ok(await publicTournament(slug, null));
  await status(setVisibility(T2, "PUBLIC", null, org, null), 403); // not their tournament
  await status(cancelTournament(T2, { reason: "Funding withdrawn", confirm: false }, admin, null), 400);
  await status(cancelTournament(T2, { reason: "Funding withdrawn", confirm: true }, other, null), 403); // organisers don't cancel
  const r = await cancelTournament(T2, { reason: "Funding withdrawn", confirm: true, withdrawInvitations: false }, admin, null);
  assert.ok(r.impact);
  const pub = await publicTournament(slug, null);
  assert.ok(pub?.notice?.text.includes("cancelled"), "public cancellation notice");
  assert.equal(await prisma.event.count({ where: { tournamentId: T2 } }), 1, "events kept");
  const timeline = await tournamentTimeline(T2);
  assert.ok(timeline.some((i) => i.kind === "STATUS" && i.newValue === "CANCELLED"));
  assert.ok(timeline.some((i) => i.kind === "VISIBILITY"));
});

test("scheduled jobs: deadlines close, one reminder per deadline, a new reminder after an extension", async () => {
  const { runLifecycleJobs } = await import("../../src/lib/tournament-jobs");
  const id = await saveWizardStep(null, 1, { name: `LC Jobs ${tag}`, season: "2026-27", category: "CUP", sportIds: [ids.sport] }, {}, admin, null);
  ids.tournaments.push(id);
  await prisma.tournament.update({ where: { id }, data: { status: "REGISTRATION_OPEN", startDate: dayStr(10), endDate: dayStr(11), registrationOpensAt: inDays(-2), registrationClosesAt: inDays(1) } });
  const s = await prisma.student.create({ data: { studentType: "OUTSIDE_INDIAN", email: `job-${tag}@t.example`, fullName: "LC Job Athlete" } });
  ids.students.push(s.id);
  const ev = await addEvent(id, { sportId: ids.sport, name: "Jobs open", gender: "MIXED" }, admin, null);
  await prisma.registration.create({ data: { studentId: s.id, eventId: ev.id, status: "SUBMITTED" } });
  const r1 = await runLifecycleJobs();
  assert.ok(r1.reminded >= 1);
  const r2 = await runLifecycleJobs();
  assert.equal(await prisma.notification.count({ where: { tournamentId: id, studentId: s.id } }), 1, "a second run doesn't remind again");
  void r2;
  await prisma.tournament.update({ where: { id }, data: { registrationClosesAt: inDays(1.5) } });
  await runLifecycleJobs();
  assert.equal(await prisma.notification.count({ where: { tournamentId: id, studentId: s.id } }), 2, "extended deadline gets its own reminder");
  await prisma.tournament.update({ where: { id }, data: { registrationClosesAt: inDays(-0.01) } });
  await runLifecycleJobs();
  assert.equal((await prisma.tournament.findUniqueOrThrow({ where: { id } })).status, "REGISTRATION_CLOSED", "deadline closed by the job");
  assert.equal(await prisma.registration.count({ where: { eventId: ev.id } }), 1, "entries kept");
});

test("logo / banner: images only, size limit, permission; event dates must sit inside the tournament", async () => {
  const { setTournamentImage } = await import("../../src/lib/tournament-workflows");
  const id = await saveWizardStep(null, 1, { name: `LC Images ${tag}`, season: "2026-27", category: "CUP" }, {}, admin, null);
  ids.tournaments.push(id);
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82]);
  await status(setTournamentImage(id, "logo", new Uint8Array(Buffer.from("%PDF-1.4 not an image file")), admin, null), 415);
  await status(setTournamentImage(id, "logo", new Uint8Array(4 * 1024 * 1024).fill(0x89), admin, null), 413);
  await status(setTournamentImage(id, "logo", PNG, other, null), 403);
  await setTournamentImage(id, "logo", PNG, admin, null);
  const t = await prisma.tournament.findUniqueOrThrow({ where: { id } });
  assert.equal(t.logoMime, "image/png");
  assert.ok(t.logoKey);
  // Event dates
  await saveWizardStep(id, 3, { startDate: dayStr(70), endDate: dayStr(72), hasRegistration: false }, {}, admin, null);
  const ev = await addEvent(id, { sportId: ids.sport, name: "Dated", gender: "MIXED" }, admin, null);
  await prisma.tournament.update({ where: { id }, data: { status: "PUBLISHED" } });
  await status(changeDates(id, { eventDates: { [ev.id]: dayStr(80) } }, "Event moved to day two", {}, admin, null), 400);
  await changeDates(id, { eventDates: { [ev.id]: dayStr(71) } }, "Event moved to day two", {}, admin, null);
  assert.equal((await prisma.event.findUniqueOrThrow({ where: { id: ev.id } })).eventDate, dayStr(71));
  assert.ok(await prisma.tournamentActivity.findFirst({ where: { tournamentId: id, field: "event:Dated", newValue: dayStr(71) } }));
});

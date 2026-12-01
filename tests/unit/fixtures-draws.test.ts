// Part 8 — tournament formats, draws & fixtures: pure generators (round robin, knockout byes, seeds apart, third place,
// groups, institution separation, heats), readiness with reasons and overrides, the draw lifecycle (reproducible
// random seed, approve, lock, publish, redraw with history), publication visibility, progression placeholders, best
// third places and unresolved ties, venue rules, rest time, automatic scheduling with explanations, manual changes,
// postponement without reset, permissions, exports and the upgrade.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../../src/lib/prisma";
import { ApiError } from "../../src/lib/api";
import type { Actor } from "../../src/lib/audit";
import {
  allocateGroups, doubleElimination, heatsFor, knockout, laneOrder, repeatEncounters, rngFromSeed, roundRobin, separateInstitutionsInBracket, withThirdPlace, type Entrant,
} from "../../src/lib/fixtures";
import { approveDraw, createDraw, drawReadiness, drawsOf, editDraft, lockDraw, overrideReadiness, publishDraw, unlockDraw, unresolvedTies, validateFormat } from "../../src/lib/draws";
import { fixtureRows, fixturesCsv, fixtureStatus, scheduleConflicts } from "../../src/lib/fixture-views";
import { addUnavailability, autoSchedule, replaceEntrant, updateVenueDetails } from "../../src/lib/fixture-scheduling";
import { scheduleMatch, setMatchStatus } from "../../src/lib/match-management";
import { generateKnockoutStage, recordResult } from "../../src/lib/competition";
import { can } from "../../src/lib/permissions";
import { postponeTournament } from "../../src/lib/tournament-workflows";
import { upgradeFixtures } from "../../src/lib/upgrade";

const tag = `p8${Date.now().toString(36)}`;
const day = 86_400_000;
const rejects = (p: Promise<unknown>, status: number, msg?: RegExp) => assert.rejects(p, (e: unknown) => e instanceof ApiError && e.status === status && (!msg || msg.test(e.message)));
const ids = { tournaments: [] as string[], students: [] as string[], staff: [] as string[], institutions: [] as string[], sports: [] as string[], venues: [] as string[] };
type SA = Actor & { type: "STAFF" };
let admin: SA, tadmin: SA, org: SA, coord: SA, scorer: SA, outsider: SA;
const S: Record<string, string> = {};

const E = (name: string, inst: string, seed: number | null = null): Entrant => ({ teamId: `t-${name}`, studentId: null, name, institution: inst, division: null, seed });

async function mkStaff(role: string, name: string) {
  const u = await prisma.staffUser.create({ data: { email: `${name.toLowerCase().replace(/\W/g, "")}-${tag}@t.example`, name: `${name} ${tag}`, passwordHash: "x", role } });
  ids.staff.push(u.id);
  return { type: "STAFF" as const, id: u.id, name: u.name, role: role as never };
}
async function mkTournament(name: string) {
  const t = await prisma.tournament.create({ data: { name: `${name} ${tag}`, slug: `${name.toLowerCase().replace(/\W+/g, "-")}-${tag}`, season: "2026-27", status: "REGISTRATION_OPEN", scope: "INTER_UNIVERSITY", registrationOpensAt: new Date(Date.now() - day), registrationClosesAt: new Date(Date.now() + 5 * day), startDate: "2027-02-01", endDate: "2027-02-05" } });
  ids.tournaments.push(t.id);
  for (const [s, role] of [[tadmin, "TOURNAMENT_ADMIN"], [org, "ORGANIZER"], [coord, "VENUE_COORDINATOR"], [scorer, "SCORER"]] as const) await prisma.roleAssignment.create({ data: { staffId: s.id, role, scopeType: "TOURNAMENT", scopeId: t.id, tournamentId: t.id, assignedById: admin.id } });
  return t.id;
}
let n = 0;
async function mkStudent(name: string, inst: string, status = "APPROVED") {
  const s = await prisma.student.create({ data: { studentType: "OUTSIDE_INDIAN", status, fullName: `${name} ${tag}`, gender: "MALE", universityName: inst, sportsId: `P8-${tag.slice(-5)}-${n++}`.toUpperCase() } });
  ids.students.push(s.id);
  return s.id;
}
/** An individual event with athletes; `entries` = [name, institution, entry status, seed]. */
async function individualEvent(t: string, sportId: string, name: string, format: string, entries: Array<[string, string, string?, number?]>, extra: Record<string, unknown> = {}) {
  const ev = await prisma.event.create({ data: { sportId, tournamentId: t, name, gender: "MALE", format, ...extra } });
  const people: string[] = [];
  for (const [nm, inst, st, seed] of entries) {
    const sid = await mkStudent(nm, inst);
    people.push(sid);
    await prisma.registration.create({ data: { studentId: sid, eventId: ev.id, status: st ?? "APPROVED", seed: seed ?? null } });
  }
  return { ev: ev.id, people };
}

before(async () => {
  admin = await mkStaff("ADMIN", "Admin");
  tadmin = await mkStaff("MEDICAL", "TAdmin"); org = await mkStaff("MEDICAL", "Organiser"); coord = await mkStaff("OFFICIAL", "Coordinator"); scorer = await mkStaff("OFFICIAL", "Scorer"); outsider = await mkStaff("MEDICAL", "Outsider");
  S.ind = (await prisma.sport.create({ data: { name: `Squash ${tag}`, slug: `squash-${tag}` } })).id;
  S.team = (await prisma.sport.create({ data: { name: `Kabaddi ${tag}`, slug: `kabaddi-${tag}`, isTeam: true } })).id;
  ids.sports.push(S.ind, S.team);
  S.T = await mkTournament("P8 Cup");
});

after(async () => {
  const t = ids.tournaments;
  const evs = (await prisma.event.findMany({ where: { tournamentId: { in: t } }, select: { id: true } })).map((e) => e.id);
  await prisma.notification.deleteMany({ where: { studentId: { in: ids.students } } });
  await prisma.staffNotification.deleteMany({ where: { staffId: { in: ids.staff } } });
  await prisma.match.deleteMany({ where: { eventId: { in: evs } } });
  await prisma.heat.deleteMany({ where: { eventId: { in: evs } } });
  await prisma.draw.deleteMany({ where: { eventId: { in: evs } } });
  await prisma.readinessOverride.deleteMany({ where: { eventId: { in: evs } } });
  await prisma.registration.deleteMany({ where: { eventId: { in: evs } } });
  await prisma.teamMember.deleteMany({ where: { team: { eventId: { in: evs } } } });
  await prisma.team.deleteMany({ where: { eventId: { in: evs } } });
  await prisma.event.deleteMany({ where: { id: { in: evs } } });
  await prisma.venueUnavailability.deleteMany({ where: { venueId: { in: ids.venues } } });
  await prisma.court.deleteMany({ where: { venueId: { in: ids.venues } } });
  await prisma.venue.deleteMany({ where: { id: { in: ids.venues } } });
  await prisma.roleAssignment.deleteMany({ where: { staffId: { in: ids.staff } } });
  for (const id of t) {
    await prisma.tournamentActivity.deleteMany({ where: { tournamentId: id } });
    await prisma.tournamentPostponement.deleteMany({ where: { tournamentId: id } });
    await prisma.tournamentStatusChange.deleteMany({ where: { tournamentId: id } });
  }
  await prisma.tournament.deleteMany({ where: { id: { in: t } } }).catch(() => {});
  await prisma.student.deleteMany({ where: { id: { in: ids.students } } }).catch(() => {});
  await prisma.sport.deleteMany({ where: { id: { in: ids.sports } } }).catch(() => {});
});

// ---------------------------------------------------------------- pure generators
test("round robin: odd numbers get byes (no fake matches), every pair once; double round robin swaps home and away", () => {
  const es = ["A", "B", "C", "D", "E"].map((x) => E(x, "U"));
  const rr = roundRobin(es, null);
  assert.equal(rr.length, 10, "5 entrants → 10 real matches, byes are simply absent");
  assert.ok(rr.every((m) => m.home && m.away));
  const pairs = new Set(rr.map((m) => [m.home!.name, m.away!.name].sort().join("")));
  assert.equal(pairs.size, 10);
  const dbl = repeatEncounters(rr, 2);
  assert.equal(dbl.length, 20);
  const first = dbl[0], mirror = dbl.find((m) => m.key === `${first.key.replace(":leg1", "")}:leg2`)!;
  assert.equal(mirror.home!.name, first.away!.name);
  assert.ok(mirror.round > Math.max(...rr.map((m) => m.round)), "second leg follows the first");
});

test("knockout: non-power-of-two field gets byes for the top seeds; seeds 1 and 2 only meet in the final; third-place match", () => {
  const es = [1, 2, 3, 4, 5, 6].map((s) => E(`S${s}`, "U", s));
  const ko = knockout(es, null);
  const r1 = ko.filter((m) => m.round === 1);
  assert.equal(r1.filter((m) => m.bye).length, 2, "6 entrants in an 8-bracket → 2 byes");
  assert.ok(r1.filter((m) => m.bye).every((m) => ["S1", "S2"].includes((m.home ?? m.away)!.name)), "byes go to the top seeds");
  const half = (name: string) => r1.findIndex((m) => m.home?.name === name || m.away?.name === name) < r1.length / 2;
  assert.notEqual(half("S1"), half("S2"));
  const tp = withThirdPlace(ko.map((m) => ({ ...m, stage: "KNOCKOUT" })), null);
  const third = tp.find((m) => m.bracket === "THIRD_PLACE")!;
  assert.equal(tp.filter((m) => m.loserNextKey === third.key).length, 2, "both semi-final losers feed the third-place match");
  assert.throws(() => doubleElimination(es, null), /4, 8, 16 or 32/);
});

test("groups: unequal groups refused unless allowed; institutions kept apart where possible; bracket separation; heats and lanes", () => {
  const es = ["A1", "A2", "B1", "B2", "C1", "C2", "D1"].map((x) => E(x, `Inst ${x[0]}`));
  assert.throws(() => allocateGroups(es, ["A", "B"]), /don't divide equally/);
  const g = allocateGroups(es, ["A", "B"], { allowUnequal: true, separateInstitutions: true });
  assert.deepEqual(Object.values(g.groups).map((x) => x.length).sort(), [3, 4]);
  for (const members of Object.values(g.groups)) {
    const insts = members.map((m) => m.institution);
    assert.equal(new Set(insts).size, insts.length, "no group has two entrants of one institution");
  }
  const order = [E("X1", "X", 1), E("Y1", "Y", 2), E("X2", "X"), E("Z1", "Z")]; // positions: 1 v 4, 2 v 3 → X1 v Z1, Y1 v X2: fine
  const clash = [E("X1", "X", 1), E("Y1", "Y", 2), E("Z1", "Z"), E("X2", "X")]; // 1 v 4 = X1 v X2 (same institution)
  const sep = separateInstitutionsInBracket(clash);
  const ko = knockout(sep.order, null).filter((m) => m.round === 1);
  assert.ok(ko.every((m) => m.home!.institution !== m.away!.institution), "first-round clash removed by swapping unseeded entrants");
  assert.equal(separateInstitutionsInBracket(order).notes.length, 0);
  assert.deepEqual(laneOrder(8), [4, 5, 3, 6, 2, 7, 1, 8]);
  const heats = heatsFor([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((s) => E(`R${s}`, "U", s)), 6);
  assert.equal(heats.length, 2);
  assert.equal(heats[0].lanes.find((l) => l.entrant.name === "R1")!.lane, 3, "top seed in a centre lane");
  assert.equal(heats[1].lanes.find((l) => l.entrant.name === "R2")!.lane, 3, "seeds shared between heats");
});

test("a recorded random seed reproduces the same order; different seeds can differ", () => {
  const a = rngFromSeed("abc"), b = rngFromSeed("abc"), c = rngFromSeed("abd");
  const seq = (r: () => number) => Array.from({ length: 5 }, r);
  assert.deepEqual(seq(a), seq(b));
  assert.notDeepEqual(seq(rngFromSeed("abc")), seq(c));
});

// ---------------------------------------------------------------- readiness and draws
test("readiness: reasons for every exclusion; overrides need a reason and never cover hard problems", async () => {
  const { ev, people } = await individualEvent(S.T, S.ind, "Readiness", "KNOCKOUT", [["Ready1", "U1"], ["Ready2", "U2"], ["Pending", "U3", "PENDING_REVIEW"], ["Gone", "U4", "WITHDRAWN"]]);
  await prisma.verificationCase.create({ data: { tournamentId: S.T, studentId: people[1], eligibility: "INELIGIBLE", status: "VERIFIED", reasons: "[]" } });
  const r = await drawReadiness(ev);
  assert.equal(r.ready.length, 1);
  const why = Object.fromEntries(r.excluded.map((e) => [e.name.split(" ")[0], e.problems.map((p) => p.code)]));
  assert.deepEqual(why.Ready2, ["ELIGIBILITY"]);
  assert.deepEqual(why.Pending, ["ENTRY_STATUS"]);
  assert.equal(r.excluded.find((e) => e.name.startsWith("Gone"))!.problems[0].hard, true);
  await rejects(overrideReadiness(ev, `s:${people[1]}`, "short", org, null), 400);
  await rejects(overrideReadiness(ev, `s:${people[3]}`, "Withdrawn but wants back in", org, null), 409, /Can't override/);
  await overrideReadiness(ev, `s:${people[1]}`, "Appeal upheld by the jury on 2 Feb, paperwork follows", org, null);
  const r2 = await drawReadiness(ev);
  assert.equal(r2.ready.length, 2);
  assert.ok(r2.ready.find((e) => e.overridden)?.overrideReason?.includes("Appeal"));
  assert.ok(await prisma.auditLog.findFirst({ where: { action: "READINESS_OVERRIDDEN", entityId: ev } }));
  await prisma.verificationCase.deleteMany({ where: { tournamentId: S.T, studentId: people[1] } });
});

test("team readiness uses squad status, withdrawals and eligible players", async () => {
  const ev = (await prisma.event.create({ data: { sportId: S.team, tournamentId: S.T, name: "Teams", gender: "MALE", format: "LEAGUE", rosterMin: 2 } })).id;
  const mk = async (name: string, data: Record<string, unknown>, players: number) => {
    const t = await prisma.team.create({ data: { eventId: ev, tournamentId: S.T, name: `${name} ${tag}`, shortName: name.slice(0, 3).toUpperCase(), ...data } });
    for (let i = 0; i < players; i++) await prisma.teamMember.create({ data: { teamId: t.id, studentId: await mkStudent(`${name}P${i}`, name) } });
    return t.id;
  };
  await mk("Ready", { squadStatus: "APPROVED" }, 2);
  await mk("Locked", { squadStatus: "LOCKED" }, 3);
  await mk("Unapproved", { squadStatus: "SUBMITTED" }, 2);
  await mk("Short", { squadStatus: "APPROVED" }, 1);
  await mk("Withdrawn", { status: "WITHDRAWN", squadStatus: "WITHDRAWN" }, 2);
  const r = await drawReadiness(ev);
  assert.deepEqual(r.ready.map((e) => e.name.split(" ")[0]).sort(), ["Locked", "Ready"]);
  const codes = Object.fromEntries(r.excluded.map((e) => [e.name.split(" ")[0], e.problems.map((p) => p.code).join(",")]));
  assert.equal(codes.Unapproved, "SQUAD");
  assert.equal(codes.Short, "ELIGIBLE_PLAYERS");
  assert.equal(codes.Withdrawn, "TEAM_STATUS");
});

test("draw lifecycle: seeds never invented, reproducible random draw, draft hidden, approve → lock → publish, redraw keeps history", async () => {
  const entries: Array<[string, string]> = [["Ann", "U1"], ["Bob", "U2"], ["Cid", "U3"], ["Dev", "U4"], ["Eve", "U5"]];
  const { ev } = await individualEvent(S.T, S.ind, "Lifecycle", "KNOCKOUT", entries);
  await rejects(createDraw(ev, { method: "SEEDED" }, org, null, { canApprove: false }), 400, /No seeds/);
  const d1 = await createDraw(ev, { method: "RANDOM", rngSeed: "fixed-seed-1" }, org, null, { canApprove: false });
  assert.equal(d1.matches, 4, "5 entrants → 4 real matches (3 byes recorded as byes)");
  const order1 = (await drawsOf(ev))[0].entrants.map((e) => e.key);
  // Same seed again (a new version): identical order.
  await createDraw(ev, { method: "RANDOM", rngSeed: "fixed-seed-1", reason: "check" }, org, null, { canApprove: false });
  const [v2, v1] = await drawsOf(ev);
  assert.deepEqual(v2.entrants.map((e) => e.key), order1);
  assert.equal(v1.status, "SUPERSEDED");
  assert.ok((v1.fixtures ?? []).length > 0, "the replaced version keeps a snapshot of its fixtures");
  // Draft fixtures are not public and have DRAFT / AWAITING statuses.
  assert.equal((await fixtureRows(S.T, { eventId: ev }, { kind: "PUBLIC" })).length, 0);
  const staffRows = await fixtureRows(S.T, { eventId: ev }, { kind: "STAFF_ALL" });
  assert.ok(staffRows.some((r) => r.fixtureStatus === "DRAFT"));
  assert.ok(staffRows.some((r) => r.fixtureStatus === "AWAITING_PARTICIPANTS" && (/^Winner of Match \d+$/.test(r.home) || /^Winner of Match \d+$/.test(r.away))), "placeholders name the feeder match");
  assert.ok(staffRows.some((r) => r.bye && r.fixtureStatus === "BYE"));
  await rejects(publishDraw(v2.id, tadmin, null), 409, /approved/);
  await rejects(lockDraw(v2.id, tadmin, null), 409, /Approve/);
  await approveDraw(v2.id, tadmin, null);
  assert.ok((await fixtureRows(S.T, { eventId: ev }, { kind: "STAFF_ALL" })).some((r) => r.fixtureStatus === "PENDING_CONFIRMATION"));
  await lockDraw(v2.id, tadmin, null);
  await rejects(createDraw(ev, { method: "RANDOM" }, org, null, { canApprove: false }), 409, /locked/);
  await rejects(editDraft(v2.id, { order: v2.entrants.map((e) => e.key).reverse() }, null, org, null), 409);
  await rejects(unlockDraw(v2.id, "no", tadmin, null), 400);
  await unlockDraw(v2.id, "Seed list correction from the referee", tadmin, null);
  await lockDraw(v2.id, tadmin, null);
  const pub = await publishDraw(v2.id, org, null);
  assert.ok(pub.published >= 4 && pub.notified >= 5, "published and every athlete told once");
  const publicRows = await fixtureRows(S.T, { eventId: ev }, { kind: "PUBLIC" });
  assert.equal(publicRows.length, 4, "public sees the published real fixtures, not byes");
  // Redraw of a published draw: tournament admins only, with a reason; old version kept; athletes told.
  await rejects(createDraw(ev, { method: "RANDOM" }, org, null, { canApprove: false }), 403);
  await rejects(createDraw(ev, { method: "RANDOM" }, tadmin, null, { canApprove: true }), 400, /Explain/);
  const before = await prisma.notification.count({ where: { title: { startsWith: "Draw redone" } } });
  await createDraw(ev, { method: "RANDOM", reason: "An entrant was drawn twice by the old software" }, tadmin, null, { canApprove: true });
  assert.ok((await prisma.notification.count({ where: { title: { startsWith: "Draw redone" } } })) > before);
  const all = await drawsOf(ev);
  assert.equal(all.length, 3);
  assert.equal(all.find((d) => d.version === 2)!.status, "SUPERSEDED");
  assert.ok(all.find((d) => d.version === 2)!.publishedAt, "the published version stays on record");
  // Once a match has been played, no redraw.
  const cur = all[0];
  await approveDraw(cur.id, tadmin, null);
  await publishDraw(cur.id, tadmin, null);
  const playable = (await prisma.match.findMany({ where: { eventId: ev, bye: false } })).find((m) => (m.homeStudentId && m.awayStudentId))!;
  await recordResult(playable.id, { homeScore: 2, awayScore: 0 }, admin, null);
  await rejects(createDraw(ev, { method: "RANDOM", reason: "trying after play started" }, tadmin, null, { canApprove: true }), 409, /played/);
});

test("format validation: double elimination counts, groups too small, Swiss rounds", () => {
  const base = { seeding: "RANDOM", groupCount: null, qualifiersPerGroup: null, swissRounds: null, formatOptions: null };
  assert.match(validateFormat({ ...base, format: "DOUBLE_ELIMINATION" }, [6])[0].text, /4, 8, 16 or 32/);
  assert.ok(validateFormat({ ...base, format: "GROUPS_KNOCKOUT", groupCount: 3, qualifiersPerGroup: 2 }, [6]).some((p) => p.field === "qualifiersPerGroup"));
  assert.ok(validateFormat({ ...base, format: "SWISS", swissRounds: 5 }, [4]).some((p) => p.field === "swissRounds"));
  assert.ok(validateFormat({ ...base, format: "CUSTOM" }, [8])[0].text.includes("aren't available"));
  assert.equal(validateFormat({ ...base, format: "KNOCKOUT" }, [5]).length, 0);
});

test("groups → knockout: manual group move before lock, best third places, unresolved ties stop it until the organiser decides", async () => {
  const names: Array<[string, string]> = [["G1", "U1"], ["G2", "U2"], ["G3", "U3"], ["G4", "U4"], ["G5", "U5"], ["G6", "U6"]];
  const { ev } = await individualEvent(S.T, S.ind, "Groups", "GROUPS_KNOCKOUT", names, { groupCount: 2, qualifiersPerGroup: 1, formatOptions: JSON.stringify({ bestThirdPlaces: 1 }) });
  // bestThirdPlaces here means the best 2nd-placed (qualifiersPerGroup + 1).
  await createDraw(ev, { method: "RANDOM", rngSeed: "groups" }, org, null, { canApprove: false });
  const draw = (await drawsOf(ev))[0];
  assert.deepEqual(Object.values(draw.entrants.reduce<Record<string, number>>((acc, e) => ({ ...acc, [e.group!]: (acc[e.group!] ?? 0) + 1 }), {})), [3, 3]);
  const mover = draw.entrants.find((e) => e.group === "A")!;
  await rejects(editDraft(draw.id, { move: { key: mover.key, group: "B" } }, "Seeding committee request", org, null), 400, /same size/);
  await prisma.event.update({ where: { id: ev }, data: { formatOptions: JSON.stringify({ bestThirdPlaces: 1, allowUnequalGroups: true }) } });
  await editDraft(draw.id, { move: { key: mover.key, group: "B" } }, "Seeding committee request", org, null);
  const moved = (await drawsOf(ev))[0];
  assert.equal(moved.entrants.find((e) => e.key === mover.key)!.group, "B");
  assert.equal(await prisma.match.count({ where: { eventId: ev, group: "A" } }), 1, "group A of 2 → one match, rebuilt");
  assert.ok(await prisma.auditLog.findFirst({ where: { action: "DRAW_CHANGED", entityId: draw.id } }));
  await prisma.event.update({ where: { id: ev }, data: { formatOptions: JSON.stringify({ bestThirdPlaces: 1 }) } });
  // Equal groups again via a fresh draw, then play every group match as a draw → everyone level.
  const d2 = await createDraw(ev, { method: "RANDOM", rngSeed: "groups2" }, org, null, { canApprove: false });
  await approveDraw(d2.draw.id, tadmin, null);
  await publishDraw(d2.draw.id, tadmin, null);
  for (const m of await prisma.match.findMany({ where: { eventId: ev, bye: false } })) await recordResult(m.id, { homeScore: 1, awayScore: 1 }, admin, null);
  const ties = await unresolvedTies(ev);
  assert.ok(ties.length >= 2, "level on every tie-breaker in each group and among the runners-up");
  await rejects(generateKnockoutStage(ev, org, null), 409, /Unresolved tie/);
  const tieOrder = Object.fromEntries(ties.map((t) => [t.id, t.entrants.map((e) => e.key)]));
  await rejects(generateKnockoutStage(ev, org, null, { tieOrder }), 400, /reason/);
  await generateKnockoutStage(ev, org, null, { tieOrder, reason: "Drawing of lots in front of both managers" });
  const ko = await prisma.match.findMany({ where: { eventId: ev, stage: "KNOCKOUT" } });
  assert.ok(ko.length >= 2, "3 qualifiers (2 winners + best runner-up) → semi-final with a bye and a final");
  assert.ok(ko.every((m) => !m.publishedAt), "new stage waits for publication");
  assert.ok(ko.every((m) => m.drawId === d2.draw.id));
  const audit = await prisma.auditLog.findFirst({ where: { action: "FIXTURES_GENERATED", entityId: ev }, orderBy: { createdAt: "desc" } });
  assert.match(audit!.summary, /Drawing of lots/);
  const r = await publishDraw(d2.draw.id, tadmin, null);
  assert.ok(r.published >= 2);
});

// ---------------------------------------------------------------- scheduling
test("venue rules, rest time and automatic scheduling with an explanation; feeder order respected", async () => {
  const v = await prisma.venue.create({ data: { name: `P8 Arena ${tag}` } });
  ids.venues.push(v.id);
  const c1 = await prisma.court.create({ data: { venueId: v.id, name: "Court 1" } });
  const c2 = await prisma.court.create({ data: { venueId: v.id, name: "Court 2" } });
  await updateVenueDetails(v.id, { type: "INDOOR_HALL", capacity: 300, sportIds: [S.team], opensAt: "08:00", closesAt: "20:00" }, admin, null);
  const { ev } = await individualEvent(S.T, S.ind, "Sched", "KNOCKOUT", [["K1", "U1"], ["K2", "U2"], ["K3", "U3"], ["K4", "U4"]], { breakMinutes: 30, periods: 1, periodMinutes: 25 });
  const d = await createDraw(ev, { method: "RANDOM", rngSeed: "sched" }, org, null, { canApprove: false });
  const semis = await prisma.match.findMany({ where: { eventId: ev, round: 1 }, orderBy: { slot: "asc" } });
  const day1 = new Date("2027-02-02T03:30:00Z"); // 09:00 IST
  await rejects(scheduleMatch(semis[0].id, { scheduledAt: day1, courtId: c1.id, durationMin: null }, coord, null), 409, /isn't set up for this sport/);
  await updateVenueDetails(v.id, { type: "INDOOR_HALL", capacity: 300, sportIds: null, opensAt: "08:00", closesAt: "20:00" }, admin, null);
  await rejects(scheduleMatch(semis[0].id, { scheduledAt: new Date("2027-02-02T16:00:00Z"), courtId: c1.id, durationMin: null }, coord, null), 409, /open 08:00–20:00/);
  const un = await addUnavailability(v.id, c2.id, new Date("2027-02-02T02:30:00Z"), new Date("2027-02-02T06:30:00Z"), "Floor resurfacing", admin, null);
  assert.equal(un.affected.length, 0);
  await rejects(scheduleMatch(semis[0].id, { scheduledAt: day1, courtId: c2.id, durationMin: null }, coord, null), 409, /Floor resurfacing/);
  // Automatic: both semis on Court 1 (Court 2 is closed for maintenance until 12:00 IST), then the final after rest.
  const rep = await autoSchedule(ev, { courtIds: [c1.id, c2.id], from: day1, to: new Date("2027-02-02T12:30:00Z"), dayStart: "09:00", dayEnd: "18:00", gapMinutes: 10 }, coord, null);
  assert.equal(rep.scheduled.length, 3, rep.failed.map((f) => f.reason).join(" | "));
  const ms = await prisma.match.findMany({ where: { eventId: ev, bye: false }, orderBy: { round: "asc" } });
  const final = ms.find((m) => m.round === 2)!;
  for (const s of ms.filter((m) => m.round === 1)) assert.ok(final.scheduledAt!.getTime() >= s.scheduledAt!.getTime() + (45 + 30) * 60_000, "final after both semis plus rest");
  assert.ok(ms.every((m) => m.courtId !== c2.id || m.scheduledAt!.getTime() >= new Date("2027-02-02T06:30:00Z").getTime()), "nothing on the court under maintenance");
  assert.ok(rep.explanation[0].includes("3 of 3"));
  assert.equal(await prisma.scheduleChange.count({ where: { matchId: { in: ms.map((m) => m.id) }, kind: "SCHEDULED", reason: "Automatic scheduling" } }), 3);
  // Running again changes nothing (already scheduled fixtures are never moved).
  const again = await autoSchedule(ev, { courtIds: [c1.id], from: day1, to: null, dayStart: "09:00", dayEnd: "18:00", gapMinutes: 10 }, coord, null);
  assert.equal(again.scheduled.length, 0);
  // Rest-time clash: an athlete of semi 1 can't start another match 10 minutes after it ends.
  const s1 = (await prisma.match.findUniqueOrThrow({ where: { id: semis[0].id } }));
  const other = await individualEvent(S.T, S.ind, "Sched2", "KNOCKOUT", [["L1", "U1"], ["L2", "U2"]], { breakMinutes: 30 });
  await prisma.registration.create({ data: { studentId: s1.homeStudentId!, eventId: other.ev, status: "APPROVED" } });
  await createDraw(other.ev, { method: "RANDOM", rngSeed: "x" }, org, null, { canApprove: false });
  const om = (await prisma.match.findMany({ where: { eventId: other.ev, bye: false } })).find((m) => m.homeStudentId === s1.homeStudentId || m.awayStudentId === s1.homeStudentId);
  if (om) {
    await rejects(scheduleMatch(om.id, { scheduledAt: new Date(s1.scheduledAt!.getTime() + 55 * 60_000), courtId: null, durationMin: 30 }, coord, null), 409, /rest/);
  }
  // A failure is explained, not hidden.
  const tight = await individualEvent(S.T, S.ind, "Tight", "LEAGUE", [["M1", "U1"], ["M2", "U2"], ["M3", "U3"], ["M4", "U4"]]);
  await createDraw(tight.ev, { method: "RANDOM", rngSeed: "t" }, org, null, { canApprove: false });
  const r2 = await autoSchedule(tight.ev, { courtIds: [c1.id], from: new Date("2027-02-03T03:30:00Z"), to: new Date("2027-02-03T05:00:00Z"), dayStart: "09:00", dayEnd: "18:00", gapMinutes: 0 }, coord, null);
  assert.ok(r2.failed.length > 0 && r2.failed[0].reason.startsWith("No free slot"));
  assert.equal(r2.scheduled.length + r2.failed.length, 6);
  assert.equal((await scheduleConflicts(S.T)).length, 0, "nothing double-booked");
  void d;
});

test("published changes notify only the affected people, with history; tournament postponement keeps fixtures", async () => {
  const T = await mkTournament("P8 Postpone");
  const { ev, people } = await individualEvent(T, S.ind, "Notify", "KNOCKOUT", [["N1", "U1"], ["N2", "U2"], ["N3", "U3"], ["N4", "U4"]]);
  const outsiderStudent = await mkStudent("Bystander", "U9");
  const d = await createDraw(ev, { method: "RANDOM", rngSeed: "n" }, org, null, { canApprove: false });
  const semi = (await prisma.match.findMany({ where: { eventId: ev, round: 1 } }))[0];
  await scheduleMatch(semi.id, { scheduledAt: new Date("2027-02-02T04:00:00Z"), courtId: null, durationMin: 30 }, coord, null);
  await setMatchStatus(semi.id, "POSTPONED", "Rain", coord, null);
  assert.equal(await prisma.notification.count({ where: { matchId: semi.id } }), 0, "unpublished fixtures don't notify anyone");
  await setMatchStatus(semi.id, "SCHEDULED", "", coord, null);
  await approveDraw(d.draw.id, tadmin, null);
  await publishDraw(d.draw.id, tadmin, null);
  await scheduleMatch(semi.id, { scheduledAt: new Date("2027-02-02T06:00:00Z"), courtId: null, durationMin: 30, reason: "Hall booked earlier" }, coord, null);
  const told = await prisma.notification.findMany({ where: { matchId: semi.id } });
  assert.equal(told.length, 2, "both athletes of that match, nobody else");
  assert.ok(!told.some((t) => t.studentId === outsiderStudent));
  const rows = await fixtureRows(T, { eventId: ev }, { kind: "STAFF_ALL" });
  assert.equal(rows.find((r) => r.id === semi.id)!.fixtureStatus, "RESCHEDULED");
  // Replace an entrant (withdrawal): reason, history, notice.
  await rejects(replaceEntrant(semi.id, "HOME", `s:${people[3]}`, "short", org, null), 400);
  const fresh = await prisma.match.findUniqueOrThrow({ where: { id: semi.id } });
  const newcomer = people.find((p) => p !== fresh.homeStudentId && p !== fresh.awayStudentId)!;
  await replaceEntrant(semi.id, "HOME", `s:${newcomer}`, "Original athlete withdrew injured", org, null);
  assert.equal(await prisma.scheduleChange.count({ where: { matchId: semi.id, kind: "ENTRANT_CHANGED" } }), 1);
  // Tournament postponement: fixtures stay exactly as they are.
  const before = await prisma.match.findMany({ where: { eventId: ev }, orderBy: { id: "asc" }, select: { id: true, scheduledAt: true, homeStudentId: true, publishedAt: true } });
  await postponeTournament(T, { reason: "Heavy rain warning for the region" }, tadmin, null);
  const after = await prisma.match.findMany({ where: { eventId: ev }, orderBy: { id: "asc" }, select: { id: true, scheduledAt: true, homeStudentId: true, publishedAt: true } });
  assert.deepEqual(after, before);
});

// ---------------------------------------------------------------- permissions, audiences, exports, upgrade
test("permissions: organisers manage and publish, tournament admins approve and override, coordinators view, scorers don't", async () => {
  const s = { tournamentId: S.T };
  assert.equal(await can(org, "fixtures.manage", s), true);
  assert.equal(await can(org, "fixtures.publish", s), true);
  assert.equal(await can(org, "fixtures.approve", s), false);
  assert.equal(await can(org, "fixtures.override", s), false);
  assert.equal(await can(tadmin, "fixtures.approve", s), true);
  assert.equal(await can(tadmin, "fixtures.override", s), true);
  assert.equal(await can(coord, "fixtures.view", s), true);
  assert.equal(await can(coord, "fixtures.manage", s), false);
  assert.equal(await can(scorer, "fixtures.view", s), false);
  assert.equal(await can(outsider, "fixtures.view", s), false);
});

test("audiences: athletes see only their own published fixtures; officials only their assignments; CSV is formula-safe", async () => {
  const { ev, people } = await individualEvent(S.T, S.ind, "Audience", "LEAGUE", [["=HYPERLINK(1)", "U1"], ["Q2", "U2"], ["Q3", "U3"]]);
  const d = await createDraw(ev, { method: "RANDOM", rngSeed: "aud" }, org, null, { canApprove: false });
  const mine = { kind: "ENTRANT" as const, teamIds: [], studentIds: [people[1]] };
  assert.equal((await fixtureRows(S.T, { eventId: ev }, mine)).length, 0, "nothing before publication");
  await approveDraw(d.draw.id, tadmin, null);
  await publishDraw(d.draw.id, tadmin, null);
  const own = await fixtureRows(S.T, { eventId: ev }, mine);
  assert.equal(own.length, 2, "3-athlete league: each plays twice");
  const m = (await prisma.match.findMany({ where: { eventId: ev } }))[0];
  await prisma.matchOfficial.create({ data: { matchId: m.id, staffId: scorer.id, duty: "SCOREKEEPER", assignedById: admin.id } });
  const off = await fixtureRows(S.T, {}, { kind: "OFFICIAL", staffId: scorer.id });
  assert.deepEqual(off.map((r) => r.id), [m.id]);
  const csv = fixturesCsv(await fixtureRows(S.T, { eventId: ev }, { kind: "STAFF_ALL" }), true);
  assert.ok(!/(^|,)=HYPERLINK/m.test(csv), "formula neutralised");
  assert.ok(csv.includes("'=HYPERLINK"));
});

test("fixture status derivation covers every state", () => {
  const b = { bye: false, status: "SCHEDULED", publishedAt: null as Date | null, scheduledAt: null as Date | null, courtId: null as string | null, hasHome: true, hasAway: true, rescheduled: false, drawStatus: "DRAFT" };
  const now = new Date();
  assert.equal(fixtureStatus(b), "DRAFT");
  assert.equal(fixtureStatus({ ...b, scheduledAt: now }), "SCHEDULED");
  assert.equal(fixtureStatus({ ...b, drawStatus: "APPROVED" }), "PENDING_CONFIRMATION");
  assert.equal(fixtureStatus({ ...b, publishedAt: now }), "PUBLISHED");
  assert.equal(fixtureStatus({ ...b, publishedAt: now, scheduledAt: now, courtId: "c" }), "READY");
  assert.equal(fixtureStatus({ ...b, publishedAt: now, rescheduled: true }), "RESCHEDULED");
  assert.equal(fixtureStatus({ ...b, hasAway: false }), "AWAITING_PARTICIPANTS");
  assert.equal(fixtureStatus({ ...b, bye: true }), "BYE");
  for (const [s, f] of [["LIVE", "IN_PROGRESS"], ["COMPLETED", "COMPLETED"], ["WALKOVER", "WALKOVER"], ["POSTPONED", "POSTPONED"], ["CANCELLED", "CANCELLED"]]) assert.equal(fixtureStatus({ ...b, status: s }), f);
});

test("upgrade: existing fixtures get a LEGACY published draw (no invented seed); safe to run twice", async () => {
  const ev = (await prisma.event.create({ data: { sportId: S.ind, tournamentId: S.T, name: "Legacy", gender: "MALE", format: "KNOCKOUT" } })).id;
  const a = await mkStudent("Old1", "U1"), b = await mkStudent("Old2", "U2");
  await prisma.match.create({ data: { eventId: ev, round: 1, roundLabel: "Final", slot: 1, homeStudentId: a, awayStudentId: b } });
  await upgradeFixtures();
  await upgradeFixtures();
  const ds = await drawsOf(ev);
  assert.equal(ds.length, 1);
  assert.equal(ds[0].method, "LEGACY");
  assert.equal(ds[0].rngSeed, null);
  assert.equal(ds[0].status, "PUBLISHED");
  const m = await prisma.match.findFirstOrThrow({ where: { eventId: ev } });
  assert.equal(m.drawId, ds[0].id);
  assert.ok(m.publishedAt);
});

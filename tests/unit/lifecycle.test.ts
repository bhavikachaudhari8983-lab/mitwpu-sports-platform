// Tournament lifecycle + schedule history tests. The rules are tested as pure functions, then end to end against a
// real database (the e2e SQLite file). Run: npm run test:unit
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkTransition, fromLegacyStatus, transitionTournament, tournamentHistory, availableMoves } from "../../src/lib/tournament-lifecycle";
import { registrationWindowProblem } from "../../src/lib/tournaments";
import { setMatchStatus, scheduleHistory } from "../../src/lib/match-management";
import { prisma } from "../../src/lib/prisma";
import { ApiError } from "../../src/lib/api";
import type { Actor } from "../../src/lib/audit";

const admin: Actor = { type: "STAFF", id: "test-admin", name: "Test Admin", role: "ADMIN" };
const official: Actor = { type: "STAFF", id: "test-official", name: "Test Official", role: "OFFICIAL" };

async function rejects(p: Promise<unknown>, status: number) {
  await assert.rejects(p, (e: unknown) => e instanceof ApiError && e.status === status);
}

// ---------- pure rules ----------
test("one stage forward needs no reason; jumping ahead is admin-only with a reason", () => {
  const next = checkTransition("DRAFT", "PUBLISHED");
  assert.ok(next.ok && next.kind === "NEXT" && !next.needsReason && !next.adminOnly);
  const skip = checkTransition("DRAFT", "REGISTRATION_OPEN");
  assert.ok(skip.ok && skip.kind === "SKIP" && skip.needsReason && skip.adminOnly && skip.skipped);
});

test("going back needs a reason; suspend/postpone remember where to resume", () => {
  const back = checkTransition("REGISTRATION_CLOSED", "REGISTRATION_OPEN");
  assert.ok(back.ok && back.kind === "BACK" && back.needsReason);
  const susp = checkTransition("TOURNAMENT_IN_PROGRESS", "SUSPENDED");
  assert.ok(susp.ok && susp.resumeTo === "TOURNAMENT_IN_PROGRESS");
  assert.equal(checkTransition("SUSPENDED", "COMPLETED", "TOURNAMENT_IN_PROGRESS").ok, false, "must resume before moving on");
  const resume = checkTransition("SUSPENDED", "TOURNAMENT_IN_PROGRESS", "TOURNAMENT_IN_PROGRESS");
  assert.ok(resume.ok && resume.kind === "RESUME");
});

test("finished tournaments can't be cancelled or suspended; drafts can't be suspended", () => {
  assert.equal(checkTransition("COMPLETED", "CANCELLED").ok, false);
  assert.equal(checkTransition("ARCHIVED", "SUSPENDED").ok, false);
  assert.equal(checkTransition("DRAFT", "POSTPONED").ok, false);
  assert.equal(checkTransition("DRAFT", "DRAFT").ok, false);
});

test("a cancelled tournament can only be restored by an admin to the stage it left", () => {
  assert.equal(checkTransition("CANCELLED", "PUBLISHED", "REGISTRATION_OPEN").ok, false);
  assert.ok((checkTransition("CANCELLED", "ARCHIVED", "REGISTRATION_OPEN") as { kind?: string }).kind === "ARCHIVE", "cancelled tournaments can be archived (Part 3)");
  const un = checkTransition("CANCELLED", "REGISTRATION_OPEN", "REGISTRATION_OPEN");
  assert.ok(un.ok && un.adminOnly && un.needsReason);
});

test("legacy statuses map onto the lifecycle; registration opens only at REGISTRATION_OPEN", () => {
  const past = new Date(Date.now() - 86_400_000);
  assert.equal(fromLegacyStatus("ACTIVE", null), "REGISTRATION_OPEN");
  assert.equal(fromLegacyStatus("ACTIVE", past), "TOURNAMENT_IN_PROGRESS");
  assert.equal(fromLegacyStatus("DRAFT", null), "DRAFT");
  const base = { name: "T", registrationOpensAt: null, registrationClosesAt: null };
  assert.equal(registrationWindowProblem({ ...base, status: "REGISTRATION_OPEN" }), null);
  assert.match(registrationWindowProblem({ ...base, status: "PUBLISHED" }) ?? "", /isn't open yet/);
  assert.match(registrationWindowProblem({ ...base, status: "SUSPENDED" }) ?? "", /paused/);
  assert.match(registrationWindowProblem({ ...base, status: "CANCELLED" }) ?? "", /cancelled/);
});

test("available moves for a non-admin exclude skips and deep rollbacks", () => {
  const moves = availableMoves("REGISTRATION_OPEN", null, false).map((m) => m.to);
  assert.ok(moves.includes("REGISTRATION_CLOSED"));
  assert.ok(moves.includes("POSTPONED") && moves.includes("CANCELLED"));
  assert.ok(!moves.includes("SUSPENDED"), "pausing is only for tournaments in progress (Part 3)");
  assert.ok(!moves.includes("FIXTURES_GENERATED"));
});

// ---------- against the database ----------
test("transitions are enforced and recorded permanently in the database", async () => {
  const t = await prisma.tournament.create({ data: { name: `Lifecycle test ${Date.now()}`, slug: `lifecycle-test-${Date.now()}`, season: "2026-27", status: "DRAFT", category: "CUP", registrationOpensAt: new Date(Date.now() - 86_400_000), registrationClosesAt: new Date(Date.now() + 5 * 86_400_000) } });
  const sport = await prisma.sport.create({ data: { name: `Lifecycle sport ${Date.now()}`, slug: `lifecycle-sport-${Date.now()}` } });
  const offUser = await prisma.staffUser.create({ data: { email: `lc-official-${Date.now()}@t.example`, name: "Test Official", role: "OFFICIAL", passwordHash: "x" } });
  const official: Actor = { type: "STAFF", id: offUser.id, name: "Test Official", role: "OFFICIAL" };
  await prisma.roleAssignment.create({ data: { staffId: offUser.id, role: "ORGANIZER", scopeType: "TOURNAMENT", scopeId: t.id, tournamentId: t.id, assignedById: "test-admin" } });
  try {
    await rejects(transitionTournament(t.id, "PUBLISHED", { actor: official }), 409); // no events or dates yet
    await prisma.event.create({ data: { sportId: sport.id, tournamentId: t.id, name: "Open", gender: "MIXED" } });
    await prisma.tournament.update({ where: { id: t.id }, data: { startDate: "2027-01-10", endDate: "2027-01-12" } });
    await transitionTournament(t.id, "PUBLISHED", { actor: official });
    await rejects(transitionTournament(t.id, "TOURNAMENT_IN_PROGRESS", { actor: official, reason: "testing a skip" }), 403); // skip: admin only
    await rejects(transitionTournament(t.id, "TOURNAMENT_IN_PROGRESS", { actor: admin }), 400); // skip: reason required
    await rejects(transitionTournament(t.id, "REGISTRATION_OPEN", { actor: admin, expectedFrom: "DRAFT" }), 409); // stale page
    await transitionTournament(t.id, "REGISTRATION_OPEN", { actor: admin, expectedFrom: "PUBLISHED" });
    await rejects(transitionTournament(t.id, "POSTPONED", { actor: official, reason: "rain" }), 400); // reason too short
    await transitionTournament(t.id, "POSTPONED", { actor: official, reason: "Heavy rain forecast" });
    let row = await prisma.tournament.findUniqueOrThrow({ where: { id: t.id } });
    assert.equal(row.status, "POSTPONED");
    assert.equal(row.resumeStatus, "REGISTRATION_OPEN");
    await rejects(transitionTournament(t.id, "REGISTRATION_CLOSED", { actor: admin }), 409); // must resume first
    await transitionTournament(t.id, "REGISTRATION_OPEN", { actor: official });
    row = await prisma.tournament.findUniqueOrThrow({ where: { id: t.id } });
    assert.equal(row.status, "REGISTRATION_OPEN");
    assert.equal(row.resumeStatus, null);
    await transitionTournament(t.id, "TOURNAMENT_IN_PROGRESS", { actor: admin, reason: "Entries verified offline by the host" });

    const history = await tournamentHistory(t.id);
    assert.deepEqual(history.map((h) => `${h.fromStatus}>${h.toStatus}`), [
      "DRAFT>PUBLISHED", "PUBLISHED>REGISTRATION_OPEN", "REGISTRATION_OPEN>POSTPONED", "POSTPONED>REGISTRATION_OPEN", "REGISTRATION_OPEN>TOURNAMENT_IN_PROGRESS",
    ]);
    assert.equal(history.at(-1)?.skipped, true);
    assert.equal(history[2].reason, "Heavy rain forecast");
    assert.equal(history[0].actorName, "Test Official");
    const audits = await prisma.auditLog.count({ where: { entityType: "Tournament", entityId: t.id } });
    assert.equal(audits, 5, "every move is also in the audit log");
  } finally {
    await prisma.tournamentStatusChange.deleteMany({ where: { tournamentId: t.id } });
    await prisma.roleAssignment.deleteMany({ where: { tournamentId: t.id } });
    await prisma.auditLog.deleteMany({ where: { actorId: offUser.id } });
    await prisma.staffUser.delete({ where: { id: offUser.id } });
    await prisma.auditLog.deleteMany({ where: { entityType: "Tournament", entityId: t.id } });
    await prisma.event.deleteMany({ where: { tournamentId: t.id } });
    await prisma.tournament.delete({ where: { id: t.id } });
    await prisma.sport.delete({ where: { id: sport.id } });
  }
});

test("postponing and reinstating a match keeps the old schedule in its history", async (ctx) => {
  const m = await prisma.match.findFirst({ where: { status: "SCHEDULED", event: { resultsFinal: false }, homeScore: null } });
  if (!m) return ctx.skip("no scheduled match in this database (run npm run test:e2e:db first)");
  const before = await prisma.scheduleChange.count({ where: { matchId: m.id } });
  try {
    await setMatchStatus(m.id, "POSTPONED", "Floodlight failure", admin, null);
    await setMatchStatus(m.id, "SCHEDULED", "", admin, null);
    const h = await scheduleHistory(m.id);
    assert.equal(h.length, before + 2);
    assert.equal(h[1].kind, "POSTPONED");
    assert.equal(h[1].reason, "Floodlight failure");
    assert.equal(h[1].before.status, "SCHEDULED");
    assert.equal(h[1].after.status, "POSTPONED");
    assert.equal(h[0].kind, "REINSTATED");
  } finally {
    await prisma.match.update({ where: { id: m.id }, data: { status: m.status, statusReason: m.statusReason } });
  }
});

test.after(() => prisma.$disconnect());

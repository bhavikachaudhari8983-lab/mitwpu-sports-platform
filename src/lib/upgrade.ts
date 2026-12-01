// One-time upgrade of data created before the tournament system (safe to re-run; only touches old-format rows).
// Used by scripts/upgrade-tms.ts on existing databases and at the end of the demo seed.
// (Relative imports only.)
import { prisma } from "./prisma";
import { fromLegacyStatus, isLifecycleStatus } from "./tournament-lifecycle";
import { newRegNumber } from "./entries";

export async function upgradeToTms(log: (s: string) => void = () => {}) {
  // 1. Tournament statuses → lifecycle (+ first history entry).
  for (const t of await prisma.tournament.findMany()) {
    if (isLifecycleStatus(t.status)) continue;
    const to = fromLegacyStatus(t.status, t.registrationClosesAt);
    await prisma.$transaction([
      prisma.tournament.update({ where: { id: t.id }, data: { status: to } }),
      prisma.tournamentStatusChange.create({ data: { tournamentId: t.id, fromStatus: t.status, toStatus: to, reason: "Upgraded to the tournament lifecycle (old status mapped automatically)", actorName: "System", actorRole: "SYSTEM" } }),
    ]);
    log(`Tournament ${t.name}: ${t.status} → ${to}`);
  }
  // 2. Entries made before entry statuses: approved athletes' entries are APPROVED; submitted ones wait for verification.
  const old = await prisma.registration.findMany({ where: { status: "SUBMITTED" }, include: { student: { select: { status: true } } } });
  let n = 0;
  for (const r of old) {
    const to = r.student.status === "APPROVED" ? "APPROVED" : r.student.status === "REJECTED" ? "REJECTED" : r.student.status === "DRAFT" ? null : "PENDING_REVIEW";
    if (!to) continue;
    await prisma.$transaction([
      prisma.registration.update({ where: { id: r.id }, data: { status: to, regNumber: r.regNumber ?? (await newRegNumber()) } }),
      prisma.registrationHistory.create({ data: { registrationId: r.id, fromStatus: "SUBMITTED", toStatus: to, reason: "Upgraded: status taken from the athlete's profile", actorName: "System" } }),
    ]);
    n++;
  }
  log(`${n} entr${n === 1 ? "y" : "ies"} given a status and registration number`);
  // 3. Results entered before confirmation existed count as confirmed (they were entered by organisers).
  const confirmed = await prisma.match.updateMany({ where: { status: { in: ["COMPLETED", "WALKOVER"] }, resultStatus: "NONE" }, data: { resultStatus: "CONFIRMED" } });
  const live = await prisma.match.updateMany({ where: { status: "LIVE", resultStatus: "NONE" }, data: { resultStatus: "LIVE" } });
  log(`${confirmed.count} past result(s) marked confirmed, ${live.count} live match(es) marked live`);
  await upgradeAccessControl(log);
  await upgradeLifecycle(log);
  await (await import("./tournament-config-versions")).upgradeSettings(log);
  await upgradeRegistrations(log);
  await upgradeSquads(log);
  await upgradeFixtures(log);
  await upgradeMatchOps(log);
  // Part 2: collect institution names typed in older records into the review list (links nothing by itself).
  const { scanLegacyNames } = await import("./institution-mapping");
  const scan = await scanLegacyNames({ type: "SYSTEM" });
  log(`Institution names in older records: ${scan.names} distinct names in ${scan.records} records (${scan.alreadyLinked} already linked; ${scan.suggested} with suggestions, ${scan.unresolved} need a new registry entry or a decision) — review them in Admin → Institutions → Names in older records`);
}

/**
 * Accounts & access (Part 1). Additive and safe to re-run:
 *  - staff accounts get a status from the old `active` flag (true → ACTIVE, false → DEACTIVATED, with a history row);
 *  - every TournamentStaff row is copied once into RoleAssignment (legacyId = old row id), REGISTRATION_MANAGER
 *    becoming REGISTRATION_OFFICER and a court limit becoming a COURT scope. The old rows are kept, not deleted.
 */
export async function upgradeAccessControl(log: (s: string) => void = () => {}) {
  const inactive = await prisma.staffUser.findMany({ where: { active: false, status: "ACTIVE" } });
  for (const u of inactive) {
    await prisma.$transaction([
      prisma.staffUser.update({ where: { id: u.id }, data: { status: "DEACTIVATED", statusReason: "Upgraded: account was switched off before account statuses existed", statusChangedAt: new Date() } }),
      prisma.accountStatusChange.create({ data: { accountType: "STAFF", accountId: u.id, fromStatus: "ACTIVE", toStatus: "DEACTIVATED", reason: "Upgraded: account was switched off before account statuses existed", actorName: "System" } }),
    ]);
  }
  if (inactive.length) log(`${inactive.length} switched-off staff account(s) marked deactivated`);
  const old = await prisma.tournamentStaff.findMany();
  const done = new Set((await prisma.roleAssignment.findMany({ where: { legacyId: { not: null } }, select: { legacyId: true } })).map((r) => r.legacyId));
  let copied = 0;
  for (const r of old) {
    if (done.has(r.id)) continue;
    const role = r.role === "REGISTRATION_MANAGER" ? "REGISTRATION_OFFICER" : r.role;
    await prisma.roleAssignment.create({
      data: { staffId: r.staffId, role, scopeType: r.courtId ? "COURT" : "TOURNAMENT", scopeId: r.courtId ?? r.tournamentId, tournamentId: r.tournamentId, assignedById: r.assignedById, assignedAt: r.createdAt, legacyId: r.id, note: "Copied from the earlier tournament staff list" },
    });
    copied++;
  }
  log(`${copied} tournament staff role(s) copied to role assignments (${old.length - copied} already copied)`);
}

/**
 * Tournament lifecycle (Part 3). Additive and safe to re-run: gives every tournament a unique code, records the sports
 * its events already use, and lists venues already used by its fixtures (not as the main venue: nobody chose one).
 * Existing statuses, dates and visibility (public, as before) are left as they are.
 */
export async function upgradeLifecycle(log: (s: string) => void = () => {}) {
  const { suggestCode } = await import("./tournament-workflows");
  let codes = 0, sports = 0, venues = 0;
  for (const t of await prisma.tournament.findMany({ where: { code: null } })) {
    const base = suggestCode(t.name, t.season);
    let code = base;
    for (let i = 2; await prisma.tournament.findUnique({ where: { code } }); i++) code = `${base}-${i}`;
    await prisma.tournament.update({ where: { id: t.id }, data: { code } });
    codes++;
  }
  const evs = await prisma.event.findMany({ where: { tournamentId: { not: null } }, select: { tournamentId: true, sportId: true } });
  for (const key of new Set(evs.map((e) => `${e.tournamentId}|${e.sportId}`))) {
    const [tournamentId, sportId] = key.split("|");
    if (await prisma.tournamentSport.findUnique({ where: { tournamentId_sportId: { tournamentId, sportId } } })) continue;
    await prisma.tournamentSport.create({ data: { tournamentId, sportId } });
    sports++;
  }
  const used = await prisma.match.findMany({ where: { courtId: { not: null }, event: { tournamentId: { not: null } } }, select: { event: { select: { tournamentId: true } }, court: { select: { venueId: true } } }, distinct: ["courtId"] });
  for (const u of used) {
    if (!u.court || !u.event.tournamentId) continue;
    const exists = await prisma.tournamentVenue.findUnique({ where: { tournamentId_venueId: { tournamentId: u.event.tournamentId, venueId: u.court.venueId } } });
    if (exists) continue;
    await prisma.tournamentVenue.create({ data: { tournamentId: u.event.tournamentId, venueId: u.court.venueId, isPrimary: false, details: "Found in the existing fixtures" } });
    venues++;
  }
  log(`Tournament lifecycle: ${codes} code(s) assigned, ${sports} sport link(s) and ${venues} venue link(s) recorded from existing events and fixtures`);
}

/**
 * Registration management (Part 5). Additive and safe to re-run; nothing is deleted:
 *  - entries and teams are linked to their tournament (from the event) and entries to the athlete's institution record;
 *  - older status names become the current ones (PENDING_VERIFICATION → PENDING_REVIEW; an entry's INCOMPLETE →
 *    PENDING_DOCUMENTS; a team's INCOMPLETE → DRAFT, i.e. not yet submitted by its manager), each with a history row;
 *  - submission dates are filled from the athlete's profile submission (entries) or the squad lock (teams).
 */
export async function upgradeRegistrations(log: (s: string) => void = () => {}) {
  let linked = 0, renamed = 0, dated = 0;
  const entries = await prisma.registration.findMany({ where: { OR: [{ tournamentId: null }, { institutionId: null }, { status: { in: ["PENDING_VERIFICATION", "INCOMPLETE", "SUBMITTED"] } }, { submittedAt: null }] }, include: { event: { select: { tournamentId: true } }, student: { select: { status: true, institutionId: true, submittedAt: true } } } });
  for (const r of entries) {
    const data: Record<string, unknown> = {};
    if (!r.tournamentId && r.event.tournamentId) data.tournamentId = r.event.tournamentId;
    if (!r.institutionId && r.student.institutionId) data.institutionId = r.student.institutionId;
    let to: string | null = null;
    if (r.status === "PENDING_VERIFICATION") to = "PENDING_REVIEW";
    else if (r.status === "INCOMPLETE") to = "PENDING_DOCUMENTS";
    else if (r.status === "SUBMITTED") to = r.student.status === "DRAFT" ? "DRAFT" : "PENDING_REVIEW";
    if (to) data.status = to;
    const submitted = r.student.status !== "DRAFT" && !["DRAFT", "STARTED"].includes(to ?? r.status);
    if (!r.submittedAt && submitted) data.submittedAt = r.student.submittedAt ?? r.createdAt;
    if (!Object.keys(data).length) continue;
    await prisma.$transaction([
      prisma.registration.update({ where: { id: r.id }, data }),
      ...(to ? [prisma.registrationHistory.create({ data: { registrationId: r.id, fromStatus: r.status, toStatus: to, reason: "Upgraded to registration management (status name updated)", actorName: "System", actorType: "SYSTEM" } })] : []),
    ]);
    if (data.tournamentId || data.institutionId) linked++;
    if (to) renamed++;
    if (data.submittedAt) dated++;
  }
  const teams = await prisma.team.findMany({ where: { OR: [{ tournamentId: null }, { status: { in: ["PENDING_VERIFICATION", "INCOMPLETE"] } }, { submittedAt: null, lockedAt: { not: null } }] }, include: { event: { select: { tournamentId: true } } } });
  for (const t of teams) {
    const data: Record<string, unknown> = {};
    if (!t.tournamentId && t.event.tournamentId) data.tournamentId = t.event.tournamentId;
    const to = t.status === "PENDING_VERIFICATION" ? "PENDING_REVIEW" : t.status === "INCOMPLETE" ? "DRAFT" : null;
    if (to) data.status = to;
    if (!t.submittedAt && t.lockedAt && to !== "DRAFT") data.submittedAt = t.lockedAt;
    if (!Object.keys(data).length) continue;
    await prisma.$transaction([
      prisma.team.update({ where: { id: t.id }, data }),
      ...(to ? [prisma.registrationHistory.create({ data: { teamId: t.id, fromStatus: t.status, toStatus: to, reason: "Upgraded to registration management (status name updated)", actorName: "System", actorType: "SYSTEM" } })] : []),
    ]);
    if (data.tournamentId) linked++;
    if (to) renamed++;
    if (data.submittedAt) dated++;
  }
  log(`Registrations: ${linked} linked to their tournament/institution, ${renamed} status name(s) updated, ${dated} submission date(s) filled`);
}

/**
 * Team & squad management (Part 7). Additive and safe to re-run: teams that predate squad statuses get one matching
 * where they stand (approved teams → approved, or locked when their roster was locked; in review → pending review;
 * withdrawn / rejected / cancelled → withdrawn), with a first squad version for approved ones; older pending
 * replacement requests are named "pending review". Nothing is removed.
 */
export async function upgradeSquads(log: (s: string) => void = () => {}) {
  const teams = await prisma.team.findMany({ where: { squadStatus: "NOT_STARTED", squadVersion: 0 }, include: { members: { include: { student: { select: { fullName: true, sportsId: true } } } } } });
  let n = 0;
  for (const t of teams) {
    const st = t.status;
    const to = ["APPROVED", "DISQUALIFIED"].includes(st) ? (t.lockedAt ? "LOCKED" : "APPROVED")
      : ["SUBMITTED", "PENDING_REVIEW", "PENDING_VERIFICATION", "RESUBMITTED", "PENDING_DOCUMENTS", "WAITLISTED"].includes(st) ? "PENDING_REVIEW"
        : st === "CORRECTION_REQUESTED" ? "CORRECTION_REQUESTED"
          : ["WITHDRAWN", "REJECTED", "CANCELLED"].includes(st) ? "WITHDRAWN"
            : t.members.length ? "DRAFT" : null;
    if (!to) continue;
    const approved = to === "APPROVED" || to === "LOCKED";
    await prisma.$transaction([
      prisma.team.update({ where: { id: t.id }, data: { squadStatus: to, ...(approved ? { squadVersion: 1, squadApprovedAt: t.updatedAt } : {}) } }),
      prisma.squadEvent.create({ data: { teamId: t.id, action: "STATUS", fromValue: "NOT_STARTED", toValue: to, reason: "Upgraded to squad management (status taken from the team registration)", actorName: "System", actorType: "SYSTEM" } }),
      ...(approved ? [prisma.squadVersion.create({ data: { teamId: t.id, version: 1, kind: to, snapshot: JSON.stringify({ captainId: t.captainId, viceCaptainId: null, players: t.members.map((m) => ({ studentId: m.studentId, name: m.student.fullName, sportsId: m.student.sportsId, squadRole: m.squadRole, position: m.position, shirt: m.shirt })) }), note: "Squad as it stood before squad management", createdByName: "System" } })] : []),
    ]);
    n++;
  }
  const r = await prisma.replacementRequest.updateMany({ where: { status: "PENDING" }, data: { status: "PENDING_REVIEW" } });
  log(`Squads: ${n} team(s) given a squad status, ${r.count} pending replacement request(s) renamed`);
}

/**
 * Part 8: events that already have fixtures get a LEGACY draw (version 1, published) built from those fixtures, so
 * history starts from what exists. No random seed is invented (it wasn't recorded). Fixtures are linked to it and keep
 * their publication (set by migration 8). Nothing is removed or regenerated. Safe to run again.
 */
export async function upgradeFixtures(log: (s: string) => void = () => {}) {
  const events = await prisma.event.findMany({ where: { matches: { some: {} }, draws: { none: {} } }, include: { matches: { include: { homeTeam: { select: { name: true } }, awayTeam: { select: { name: true } }, homeStudent: { select: { fullName: true } }, awayStudent: { select: { fullName: true } } } } } });
  for (const ev of events) {
    const seen = new Map<string, { key: string; name: string; institution: string; division: string | null; seed: number | null; group: string | null; position: number }>();
    for (const m of ev.matches) for (const [k, n] of [[m.homeTeamId ? `t:${m.homeTeamId}` : m.homeStudentId ? `s:${m.homeStudentId}` : null, m.homeTeam?.name ?? m.homeStudent?.fullName], [m.awayTeamId ? `t:${m.awayTeamId}` : m.awayStudentId ? `s:${m.awayStudentId}` : null, m.awayTeam?.name ?? m.awayStudent?.fullName]] as const) {
      if (k && !seen.has(k)) seen.set(k, { key: k, name: n ?? "—", institution: "", division: m.division, seed: null, group: m.group, position: seen.size + 1 });
    }
    const first = ev.matches.reduce((t, m) => (m.createdAt < t ? m.createdAt : t), new Date());
    const d = await prisma.draw.create({ data: { eventId: ev.id, version: 1, status: "PUBLISHED", method: "LEGACY", rngSeed: null, format: ev.format ?? "UNKNOWN", config: JSON.stringify({ format: ev.format, seeding: ev.seeding, note: "Recorded from fixtures that existed before draws were tracked" }), entrants: JSON.stringify([...seen.values()]), notes: JSON.stringify(["Fixtures existed before draws were recorded; the random seed and readiness at the time weren't recorded."]), createdByName: "System (upgrade)", createdAt: first, publishedAt: first, lockedAt: first } });
    await prisma.match.updateMany({ where: { eventId: ev.id, drawId: null }, data: { drawId: d.id } });
    await prisma.match.updateMany({ where: { eventId: ev.id, publishedAt: null }, data: { publishedAt: first } });
    log(`Legacy draw recorded for event ${ev.name} (${ev.matches.length} fixtures)`);
  }
}

/**
 * Part 9: gives matches created before match operations their operation status (from the old status and result
 * status), and renames older protest statuses (OPEN → SUBMITTED, UPHELD → ACCEPTED, with a history entry). Matches
 * already moved on by Part 9 are left alone. Safe to run again.
 */
export async function upgradeMatchOps(log: (s: string) => void = () => {}) {
  const { opStatusFromLegacy } = await import("./match-ops");
  const ms = await prisma.match.findMany({ where: { opStatus: "SCHEDULED", status: { not: "SCHEDULED" } }, select: { id: true, status: true, resultStatus: true, bye: true } });
  for (const m of ms) {
    const to = opStatusFromLegacy(m);
    if (to === "SCHEDULED") continue;
    await prisma.match.update({ where: { id: m.id }, data: { opStatus: to } });
    await prisma.matchStatusChange.create({ data: { matchId: m.id, fromStatus: "SCHEDULED", toStatus: to, reason: "Set from the match's existing status (upgrade to match operations)", source: "SYSTEM", actorName: "System (upgrade)" } });
  }
  if (ms.length) log(`Operation status set for ${ms.length} existing match(es)`);
  for (const [from, to] of [["OPEN", "SUBMITTED"], ["UPHELD", "ACCEPTED"]] as const) {
    const ds = await prisma.dispute.findMany({ where: { status: from } });
    for (const d of ds) await prisma.dispute.update({ where: { id: d.id }, data: { status: to, history: JSON.stringify([...(JSON.parse(d.history || "[]") as unknown[]), { status: to, at: new Date().toISOString(), by: "System (upgrade)", note: `Renamed from ${from}` }]) } });
    if (ds.length) log(`${ds.length} protest(s) renamed ${from} → ${to}`);
  }
}

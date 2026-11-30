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
    const to = r.student.status === "APPROVED" ? "APPROVED" : r.student.status === "REJECTED" ? "REJECTED" : r.student.status === "DRAFT" ? null : "PENDING_VERIFICATION";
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

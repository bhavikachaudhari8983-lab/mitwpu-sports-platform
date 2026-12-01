// Offline venue mode. Phones at a venue without internet can't reach the main server, and phones can't talk to each
// other directly. So a laptop at the venue runs this same app on the venue Wi-Fi with a copy of ONE tournament:
//   1. exportVenuePack (main server, admin): the tournament's data + a one-tournament upload key.
//   2. importVenuePack (venue laptop, empty local database): loads it. Officials sign in with their usual accounts.
//   3. Phones score against the laptop (http://<laptop-ip>:3000): every device sees the same live scores.
//   4. collectVenueUpload (laptop) → applyVenueUpload (main server, via /api/venue/push with the key): idempotent,
//      so running it again (or after a partial upload) never duplicates anything.
// (Relative imports only.)
import { createHash, randomBytes } from "node:crypto";
import { prisma } from "./prisma";
import { ApiError } from "./api";
import { audit, type Actor } from "./audit";
import { recordResult } from "./competition";
import { confirmResult, recomputeAfterImport, stateOf, submitResult } from "./live-scoring";

export const VENUE_PACK_VERSION = 1;
const hash = (k: string) => createHash("sha256").update(k).digest("hex");

// ---------------------------------------------------------------- export (main server)
export async function exportVenuePack(tournamentId: string, actor: Actor & { type: "STAFF" }, ip: string | null) {
  const t = await prisma.tournament.findUnique({ where: { id: tournamentId } });
  if (!t) throw new ApiError(404, "Tournament not found");
const events = await prisma.event.findMany({ where: { tournamentId } });
  const eventIds = events.map((e) => e.id);
  const sportIds = [...new Set(events.map((e) => e.sportId))];
  const [sports, weightCategories, ageCategories, teams, registrations, matches] = await Promise.all([
    prisma.sport.findMany({ where: { id: { in: sportIds } } }),
    prisma.weightCategory.findMany({ where: { sportId: { in: sportIds } } }),
    prisma.ageCategory.findMany(),
    prisma.team.findMany({ where: { eventId: { in: eventIds } }, include: { members: true } }),
    prisma.registration.findMany({ where: { eventId: { in: eventIds } } }),
    prisma.match.findMany({ where: { eventId: { in: eventIds } }, include: { officials: true, scoreEvents: true } }),
  ]);
  // Part 9: the latest submitted / approved team sheet per team and match, so venue readiness and substitutions work.
  const teamSheets = await prisma.matchTeamSheet.findMany({ where: { matchId: { in: matches.map((m) => m.id) }, status: { in: ["SUBMITTED", "APPROVED"] } }, include: { players: true } });
  const studentIds = [...new Set([...registrations.map((r) => r.studentId), ...teams.flatMap((x) => x.members.map((m) => m.studentId))])];
  // Only what match-day work needs: names, institution, Sports ID, statuses. No documents, contacts, DOB or Aadhaar.
  const students = await prisma.student.findMany({ where: { id: { in: studentIds } }, select: { id: true, studentType: true, status: true, fullName: true, gender: true, universityName: true, sportsId: true, schoolId: true, isOurUniversity: true } });
  const schoolIds = [...new Set([...students.map((s) => s.schoolId), ...teams.map((x) => x.schoolId)].filter((x): x is string => !!x))];
  const schools = await prisma.school.findMany({ where: { id: { in: schoolIds } } });
  const campuses = await prisma.campus.findMany({ where: { id: { in: [...new Set(schools.map((s) => s.campusId))] } } });
  const courtIds = [...new Set(matches.map((m) => m.courtId).filter((x): x is string => !!x))];
  const courts = await prisma.court.findMany({ where: { id: { in: courtIds } } });
  const venues = await prisma.venue.findMany({ where: { id: { in: [...new Set(courts.map((c) => c.venueId))] } } });
  const tStaff = await prisma.roleAssignment.findMany({ where: { tournamentId, status: "ACTIVE" } });
  const staffIds = [...new Set([...tStaff.map((s) => s.staffId), ...matches.flatMap((m) => m.officials.map((o) => o.staffId)), actor.id])];
  // Officials sign in at the venue with their usual passwords (bcrypt hashes travel in the pack; admins only).
  const staff = await prisma.staffUser.findMany({ where: { OR: [{ id: { in: staffIds } }, { role: { in: ["ADMIN", "SUPER_ADMIN"] }, active: true, status: "ACTIVE" }] }, select: { id: true, email: true, name: true, passwordHash: true, role: true, active: true, status: true, sessionVersion: true, institution: true } });

  const key = `vk_${randomBytes(24).toString("base64url")}`;
  await prisma.venueKey.create({ data: { tournamentId, keyHash: hash(key), staffId: actor.id, createdById: actor.id, expiresAt: new Date(Date.now() + 30 * 86_400_000) } });
  await audit({ actor, action: "DATA_EXPORTED", entityType: "Tournament", entityId: tournamentId, summary: `${t.name}: venue pack exported for offline venue mode (${matches.length} matches, ${students.length} athletes; upload key valid 30 days)`, ip });
  return {
    version: VENUE_PACK_VERSION, exportedAt: new Date().toISOString(), uploadKey: key,
    tournament: t, sports, weightCategories, ageCategories, events, teams, registrations, matches, students, schools, campuses, courts, venues, staff, roleAssignments: tStaff, teamSheets,
  };
}
export type VenuePack = Awaited<ReturnType<typeof exportVenuePack>>;

// ---------------------------------------------------------------- import (venue laptop)
/** Loads a pack into an EMPTY local database (refuses if the tournament already exists there). */
export async function importVenuePack(pack: VenuePack) {
  if (pack.version !== VENUE_PACK_VERSION) throw new Error(`Unsupported venue pack version ${pack.version}`);
  if (await prisma.tournament.findUnique({ where: { id: pack.tournament.id } })) throw new Error("This tournament is already on this laptop. Use a fresh database for each venue pack.");
  const dates = <T extends Record<string, unknown>>(o: T) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(v) && /(At|Date|lockedAt|at)$/.test(k) ? new Date(v) : v])) as T;

  for (const c of pack.campuses) await prisma.campus.upsert({ where: { id: c.id }, create: dates(c), update: {} });
  for (const s of pack.schools) await prisma.school.upsert({ where: { id: s.id }, create: dates(s), update: {} });
  for (const s of pack.staff) await prisma.staffUser.upsert({ where: { id: s.id }, create: s, update: {} });
  for (const a of pack.ageCategories) await prisma.ageCategory.upsert({ where: { id: a.id }, create: a, update: {} });
  for (const s of pack.sports) await prisma.sport.upsert({ where: { id: s.id }, create: dates(s), update: {} });
  for (const w of pack.weightCategories) await prisma.weightCategory.upsert({ where: { id: w.id }, create: w, update: {} });
  for (const v of pack.venues) await prisma.venue.upsert({ where: { id: v.id }, create: dates(v), update: {} });
  for (const c of pack.courts) await prisma.court.upsert({ where: { id: c.id }, create: dates(c), update: {} });
  await prisma.tournament.create({ data: dates(pack.tournament) });
  for (const s of pack.roleAssignments ?? []) await prisma.roleAssignment.create({ data: dates(s) });
  for (const e of pack.events) await prisma.event.create({ data: dates(e) });
  for (const s of pack.students) await prisma.student.create({ data: s });
  for (const r of pack.registrations) await prisma.registration.create({ data: dates(r) });
  for (const { members, ...team } of pack.teams) {
    await prisma.team.create({ data: dates(team) });
    for (const m of members) await prisma.teamMember.create({ data: dates(m) });
  }
  // Matches: create without links first, then set next-match links (they point at each other).
  // Draws (Part 8) stay on the main server: the venue copy has no draw link.
  for (const { officials: _o, scoreEvents: _e, nextMatchId: _n, loserNextMatchId: _l, drawId: _d, ...m } of pack.matches) await prisma.match.create({ data: dates(m) });
  for (const m of pack.matches) {
    if (m.nextMatchId || m.loserNextMatchId) await prisma.match.update({ where: { id: m.id }, data: { nextMatchId: m.nextMatchId, loserNextMatchId: m.loserNextMatchId } });
    for (const o of m.officials) await prisma.matchOfficial.create({ data: dates(o) });
    for (const e of m.scoreEvents) await prisma.scoreEvent.create({ data: dates(e) });
  }
  for (const { players, ...sh } of pack.teamSheets ?? []) {
    await prisma.matchTeamSheet.create({ data: dates(sh) });
    for (const p of players) await prisma.matchTeamSheetPlayer.create({ data: p });
  }
  await prisma.setting.upsert({ where: { key: "venueMode" }, create: { key: "venueMode", value: JSON.stringify({ tournamentId: pack.tournament.id, importedAt: new Date().toISOString() }) }, update: { value: JSON.stringify({ tournamentId: pack.tournament.id, importedAt: new Date().toISOString() }) } });
  return { tournament: pack.tournament.name, matches: pack.matches.length, students: pack.students.length };
}

// ---------------------------------------------------------------- upload (laptop → main server)
export type VenueUpload = {
  tournamentId: string;
  matches: Array<{
    id: string; status: string; resultStatus: string; homeScore: number | null; awayScore: number | null; homeTiebreak: number | null; awayTiebreak: number | null; winner: string | null; refereeNotes: string | null;
    events: Array<{ clientId: string; kind: string; side: string; delta: number; note: string | null; period: string | null; deviceId: string | null; seq: number | null; reversesId: string | null; byId: string; byName: string; at: string; studentId?: string | null; clockMs?: number | null; reason?: string | null; source?: string }>;
    /** Part 9 records that live beside the events (matched by the event's client id, so re-uploads add nothing). */
    substitutions?: Array<{ clientEventId: string; teamId: string; outStudentId: string; inStudentId: string; period: string | null; clockMs: number | null; kind: string; reason: string | null; recordedByName: string; reversedAt: string | null }>;
    incidents?: Array<{ id: string; clientEventId: string | null; type: string; side: string | null; teamId: string | null; studentId: string | null; period: string | null; clockMs: number | null; description: string; sensitive: boolean; recordedByName: string; reviewStatus: string; resolution: string | null; createdAt: string }>;
    disputes: Array<{ id: string; raisedBy: string; reason: string; status: string; resolution: string | null; createdAt: string }>;
    attendance: Array<{ id: string; subjectType: string; subjectId: string; status: string; method: string; notes: string | null; eligibilityRechecked: boolean; equipmentOk: boolean | null; checkedByName: string; createdAt: string }>;
  }>;
};

/** On the venue laptop: everything recorded locally for the tournament. */
export async function collectVenueUpload(tournamentId: string): Promise<VenueUpload> {
  const matches = await prisma.match.findMany({ where: { event: { tournamentId } }, include: { scoreEvents: true, disputes: true, attendance: true, substitutions: true, incidents: true } });
  return {
    tournamentId,
    matches: matches
      .filter((m) => m.scoreEvents.length || m.disputes.length || m.attendance.length || m.incidents.length || m.status === "COMPLETED" || m.status === "WALKOVER")
      .map((m) => ({
        id: m.id, status: m.status, resultStatus: m.resultStatus, homeScore: m.homeScore, awayScore: m.awayScore, homeTiebreak: m.homeTiebreak, awayTiebreak: m.awayTiebreak, winner: m.winner, refereeNotes: m.refereeNotes,
        events: m.scoreEvents.map((e) => ({ clientId: e.clientId, kind: e.kind, side: e.side, delta: e.delta, note: e.note, period: e.period, deviceId: e.deviceId, seq: e.seq, reversesId: e.reversesId, byId: e.byId, byName: e.byName, at: e.at.toISOString(), studentId: e.studentId, clockMs: e.clockMs, reason: e.reason, source: e.source })),
        substitutions: m.substitutions.map((x) => ({ clientEventId: x.clientEventId, teamId: x.teamId, outStudentId: x.outStudentId, inStudentId: x.inStudentId, period: x.period, clockMs: x.clockMs, kind: x.kind, reason: x.reason, recordedByName: x.recordedByName, reversedAt: x.reversedAt?.toISOString() ?? null })),
        incidents: m.incidents.map((x) => ({ id: x.id, clientEventId: x.clientEventId, type: x.type, side: x.side, teamId: x.teamId, studentId: x.studentId, period: x.period, clockMs: x.clockMs, description: x.description, sensitive: x.sensitive, recordedByName: x.recordedByName, reviewStatus: x.reviewStatus, resolution: x.resolution, createdAt: x.createdAt.toISOString() })),
        disputes: m.disputes.map((d) => ({ id: d.id, raisedBy: d.raisedBy, reason: d.reason, status: d.status, resolution: d.resolution, createdAt: d.createdAt.toISOString() })),
        attendance: m.attendance.map((a) => ({ id: a.id, subjectType: a.subjectType, subjectId: a.subjectId, status: a.status, method: a.method, notes: a.notes, eligibilityRechecked: a.eligibilityRechecked, equipmentOk: a.equipmentOk, checkedByName: a.checkedByName, createdAt: a.createdAt.toISOString() })),
      })),
  };
}

/** Main server: checks the key (one tournament, not expired or revoked). */
export async function venueKeyActor(key: string | null, tournamentId: string): Promise<Actor & { type: "STAFF" }> {
  if (!key) throw new ApiError(401, "Missing venue key.");
  const vk = await prisma.venueKey.findUnique({ where: { keyHash: hash(key) } });
  if (!vk || vk.revokedAt || vk.expiresAt < new Date() || vk.tournamentId !== tournamentId) throw new ApiError(403, "This venue key isn't valid for this tournament.");
  const staff = await prisma.staffUser.findUnique({ where: { id: vk.staffId } });
  if (!staff || !staff.active) throw new ApiError(403, "The staff account behind this venue key is no longer active.");
  await prisma.venueKey.update({ where: { id: vk.id }, data: { lastUsedAt: new Date() } });
  return { type: "STAFF", id: staff.id, name: `${staff.name} (venue upload)`, role: staff.role as "ADMIN" };
}

/**
 * Main server: applies a venue upload. Idempotent: events by client id, disputes and attendance by id, results only
 * if the main server doesn't already have them. Returns a per-match report; nothing is silently dropped.
 */
const OPEN_D = ["OPEN", "SUBMITTED", "PENDING_REVIEW", "UNDER_REVIEW", "INFO_REQUIRED"];
export async function applyVenueUpload(u: VenueUpload, actor: Actor & { type: "STAFF" }, ip: string | null) {
  const report: Array<{ matchId: string; events: number; duplicates: number; result: string; notes: string[] }> = [];
  for (const m of u.matches) {
    const central = await prisma.match.findUnique({ where: { id: m.id }, include: { event: true } });
    const notes: string[] = [];
    if (!central || central.event.tournamentId !== u.tournamentId) { report.push({ matchId: m.id, events: 0, duplicates: 0, result: "skipped: not in this tournament", notes }); continue; }
    // 1. Events (venue already enforced one scoring device per match).
    let added = 0, dup = 0;
    for (const e of [...m.events].sort((a, b) => (a.at === b.at ? (a.seq ?? 0) - (b.seq ?? 0) : a.at < b.at ? -1 : 1))) {
      const existing = await prisma.scoreEvent.findUnique({ where: { clientId: e.clientId } });
      if (existing) { if (existing.matchId !== m.id || existing.kind !== e.kind || existing.note !== e.note) notes.push(`event ${e.clientId} differs from the main server's copy (kept main copy)`); dup++; continue; }
      await prisma.scoreEvent.create({ data: { ...e, matchId: m.id, at: new Date(e.at) } });
      added++;
    }
    for (const x of m.substitutions ?? []) {
      if (await prisma.matchSubstitution.findUnique({ where: { clientEventId: x.clientEventId } })) continue;
      await prisma.matchSubstitution.create({ data: { ...x, matchId: m.id, recordedById: actor.id, recordedByName: `${x.recordedByName} (venue)`, reversedAt: x.reversedAt ? new Date(x.reversedAt) : null } });
    }
    for (const x of m.incidents ?? []) {
      if (await prisma.matchIncident.findUnique({ where: { id: x.id } }) || (x.clientEventId && (await prisma.matchIncident.findUnique({ where: { clientEventId: x.clientEventId } })))) continue;
      await prisma.matchIncident.create({ data: { ...x, matchId: m.id, recordedById: actor.id, recordedByName: `${x.recordedByName} (venue)`, createdAt: new Date(x.createdAt) } });
    }
    if (added) await recomputeAfterImport(m.id, actor);
    // 2. Result.
    let result = "unchanged";
    const fresh = await prisma.match.findUniqueOrThrow({ where: { id: m.id } });
    const venueDone = m.status === "COMPLETED" || m.status === "WALKOVER";
    if (venueDone && fresh.status !== "COMPLETED" && fresh.status !== "WALKOVER") {
      const { state } = await stateOf(m.id);
      if (state.finished) { await submitResult(m.id, m.refereeNotes, actor, ip); result = "submitted"; }
      else if (m.homeScore != null && m.awayScore != null) {
        // Entered by hand at the venue (paper scoresheet): authoritative, like an organiser's entry.
        await recordResult(m.id, { homeScore: m.homeScore, awayScore: m.awayScore, homeTiebreak: m.homeTiebreak, awayTiebreak: m.awayTiebreak, walkover: m.status === "WALKOVER" ? (m.winner as "HOME" | "AWAY") : null }, actor, ip);
        result = "recorded from scoresheet";
      }
    }
    const after = await prisma.match.findUniqueOrThrow({ where: { id: m.id } });
    if (["CONFIRMED", "CORRECTED"].includes(m.resultStatus) && after.resultStatus === "PENDING_CONFIRMATION" && !m.disputes.some((d) => ["OPEN", "SUBMITTED", "PENDING_REVIEW", "UNDER_REVIEW", "INFO_REQUIRED"].includes(d.status))) {
      await confirmResult(m.id, actor, ip, { imported: true });
      result = result === "unchanged" ? "confirmed" : `${result} + confirmed`;
    }
    // 3. Disputes and attendance (by id; venue records are kept exactly).
    for (const d of m.disputes) {
      if (await prisma.dispute.findUnique({ where: { id: d.id } })) continue;
      await prisma.dispute.create({ data: { id: d.id, matchId: m.id, raisedBy: d.raisedBy, reason: d.reason, status: d.status, resolution: d.resolution, createdById: actor.id, createdAt: new Date(d.createdAt), resolvedAt: OPEN_D.includes(d.status) ? null : new Date(), resolvedById: OPEN_D.includes(d.status) ? null : actor.id, history: JSON.stringify([{ status: d.status, at: d.createdAt, by: "venue upload" }]) } });
      if (OPEN_D.includes(d.status)) await prisma.match.update({ where: { id: m.id }, data: { resultStatus: "DISPUTED", opStatus: "DISPUTED" } });
    }
    for (const a of m.attendance) {
      if (await prisma.attendance.findUnique({ where: { id: a.id } })) continue;
      await prisma.attendance.create({ data: { ...a, matchId: m.id, tournamentId: u.tournamentId, checkedById: actor.id, createdAt: new Date(a.createdAt) } });
    }
    report.push({ matchId: m.id, events: added, duplicates: dup, result, notes });
  }
  await audit({ actor, action: "MATCH_SCORED", entityType: "Tournament", entityId: u.tournamentId, summary: `Venue upload applied: ${report.length} match(es), ${report.reduce((a, r) => a + r.events, 0)} new event(s), ${report.reduce((a, r) => a + r.duplicates, 0)} already present`, details: { report: report.slice(0, 100) }, ip });
  return report;
}

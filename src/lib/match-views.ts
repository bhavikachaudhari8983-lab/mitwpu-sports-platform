// Part 9: read models for the match page, the match-day dashboard and the team manager's match page.
import { z } from "zod";
import { prisma } from "./prisma";
import { ApiError } from "./api";
import { sideOf } from "./competition";
import { can, myTournamentIds, type PermissionSubject } from "./permissions";
import { ACTIVE_OFFICIAL, DUTY_LABELS, configForTournament } from "./match-config";
import { CHECKIN_LABEL, INCIDENT_LABEL, OP_LABEL, dutiesForMatch, latestCheckins, loadOpMatch, matchReadiness, onField, rulesOf, sheetsOf, eligibilityFlag, OP_MOVES, type OpStatus } from "./match-ops";
import { DISPUTE_LABEL, RESULT_STATUS_LABEL, RESULT_TYPE_LABEL } from "./match-results";
import { orderedEvents, stateOf, toEngineEvent } from "./live-scoring";
import { clockOf, controlsFor } from "./sport-rules";

const id = z.string().min(1).max(64);
const sheetPlayer = z.object({ studentId: id, role: z.enum(["STARTER", "SUBSTITUTE"]), shirt: z.number().int().min(0).max(999).nullish(), position: z.string().trim().max(40).nullish() });
export const sheetSchema = z.object({ players: z.array(sheetPlayer).min(1).max(60), captainId: id.nullish(), viceCaptainId: id.nullish(), managerName: z.string().trim().max(120).nullish(), teamOfficial: z.string().trim().max(120).nullish(), notes: z.string().trim().max(2000).nullish() });

/** The full match page for staff. Sensitive incidents and officials' notes only for those who run the match. */
export async function matchDetail(matchId: string, staff: PermissionSubject & { name: string }) {
  const m = await loadOpMatch(matchId);
  const scope = { matchId };
  const perms = {
    operate: await can(staff, "matches.operate", scope), score: await can(staff, "matches.score", scope), approve: await can(staff, "results.approve", scope),
    manage: await can(staff, "fixtures.manage", scope), schedule: await can(staff, "schedule.manage", scope), override: await can(staff, "fixtures.override", scope),
    finalize: await can(staff, "results.finalize", scope), correct: await can(staff, "results.correct", scope), disputes: await can(staff, "disputes.manage", scope),
    conflicts: await can(staff, "matches.resolve_conflicts", scope), checkin: await can(staff, "checkin.record", scope),
  };
  const insider = perms.operate || perms.score || perms.approve || perms.manage;
  const rules = rulesOf(m);
  const cfg = await configForTournament(m.event.tournamentId);
  const [readiness, checkins, rows, subs, incidents, results, corrections, disputes, conflicts, history, batches, duties] = await Promise.all([
    matchReadiness(matchId), latestCheckins(matchId), orderedEvents(matchId),
    prisma.matchSubstitution.findMany({ where: { matchId }, orderBy: { createdAt: "asc" } }),
    prisma.matchIncident.findMany({ where: { matchId }, orderBy: { createdAt: "asc" } }),
    prisma.matchResult.findMany({ where: { matchId }, orderBy: { version: "desc" } }),
    prisma.resultCorrection.findMany({ where: { matchId }, orderBy: { createdAt: "desc" } }),
    prisma.dispute.findMany({ where: { matchId }, orderBy: { createdAt: "desc" } }),
    prisma.syncConflict.findMany({ where: { matchId }, orderBy: { createdAt: "desc" } }),
    prisma.matchStatusChange.findMany({ where: { matchId }, orderBy: { createdAt: "asc" } }),
    prisma.syncBatch.findMany({ where: { matchId }, orderBy: { createdAt: "desc" }, take: 20 }),
    dutiesForMatch(m),
  ]);
  const { state } = await stateOf(matchId);
  const clock = clockOf(rows.map((r) => ({ ...toEngineEvent(r), at: r.at.toISOString() })));
  const names = new Map<string, string>();
  for (const t of [m.homeTeam, m.awayTeam]) for (const x of t?.members ?? []) names.set(x.studentId, x.student.fullName ?? "—");
  if (m.homeStudent) names.set(m.homeStudent.id, m.homeStudent.fullName ?? "—");
  if (m.awayStudent) names.set(m.awayStudent.id, m.awayStudent.fullName ?? "—");
  const reversed = new Set(rows.filter((r) => r.reversesId).map((r) => r.reversesId));
  const teamSide = async (side: "HOME" | "AWAY") => {
    const team = side === "HOME" ? m.homeTeam : m.awayTeam;
    if (!team) return null;
    const sheets = await sheetsOf(matchId, team.id);
    const field = await onField(matchId, team.id);
    const roster = [];
    for (const x of team.members) {
      const c = checkins.get(`STUDENT:${x.studentId}`);
      roster.push({ studentId: x.studentId, name: x.student.fullName ?? "—", sportsId: x.student.sportsId, squadRole: x.squadRole, shirt: x.shirt, eligibility: await eligibilityFlag(m, x.studentId, x.student.status), checkin: c ? { status: c.status, label: CHECKIN_LABEL[c.status] ?? c.status, by: c.checkedByName, at: c.createdAt, notes: c.notes } : null });
    }
    return {
      side, teamId: team.id, name: team.name, squadStatus: team.squadStatus, managerId: team.managerId,
      arrival: checkins.get(`TEAM:${team.id}`) ?? null, manager: checkins.get(`MANAGER:${team.id}`) ?? null,
      roster, onField: [...field.field].map((s) => ({ studentId: s, name: names.get(s) ?? "—" })),
      sheets: sheets.all.map((s) => ({ id: s.id, version: s.version, status: s.status, submittedByName: s.submittedByName, submittedAt: s.submittedAt, reviewNote: s.reviewNote, captainId: s.captainId, viceCaptainId: s.viceCaptainId, managerName: s.managerName, teamOfficial: s.teamOfficial, players: s.players.map((p) => ({ ...p, name: names.get(p.studentId) ?? "—" })) })),
    };
  };
  const individual = (side: "HOME" | "AWAY") => {
    const st = side === "HOME" ? m.homeStudent : m.awayStudent;
    if (!st) return null;
    const c = checkins.get(`STUDENT:${st.id}`);
    return { side, studentId: st.id, name: st.fullName ?? "—", checkin: c ? { status: c.status, label: CHECKIN_LABEL[c.status] ?? c.status, by: c.checkedByName, at: c.createdAt } : null };
  };
  const tourStaff = m.event.tournamentId && (perms.manage || perms.schedule) ? (await prisma.roleAssignment.findMany({ where: { tournamentId: m.event.tournamentId, role: { in: ["REFEREE", "SCORER"] }, status: "ACTIVE" }, select: { staffId: true } })).map((r) => r.staffId) : [];
  const officialsAvailable = perms.manage || perms.schedule ? await prisma.staffUser.findMany({ where: { active: true, OR: [{ role: { in: ["OFFICIAL", "ADMIN", "SUPER_ADMIN"] } }, { id: { in: tourStaff } }] }, select: { id: true, name: true }, orderBy: { name: "asc" } }) : [];
  return {
    m: {
      id: m.id, eventId: m.eventId, tournamentId: m.event.tournamentId, tournament: m.event.tournament?.name ?? null, sport: m.event.sport.name, event: m.event.name, isTeam: m.event.sport.isTeam,
      number: m.matchNumber, stage: m.stage, round: m.roundLabel, group: m.group, division: m.division, scheduledAt: m.scheduledAt, startedAt: m.startedAt, endedAt: m.endedAt,
      venue: m.court ? `${m.court.venue.name} · ${m.court.name}` : m.venue, opStatus: m.opStatus as OpStatus, opLabel: OP_LABEL[m.opStatus as OpStatus] ?? m.opStatus, opReason: m.opStatusReason,
      status: m.status, resultStatus: m.resultStatus, published: !!m.publishedAt, primaryDeviceId: m.primaryDeviceId,
      home: sideOf(m, "HOME")?.name ?? "To be decided", away: sideOf(m, "AWAY")?.name ?? "To be decided", homeScore: m.homeScore, awayScore: m.awayScore, winner: m.winner,
      refereeNotes: insider ? m.refereeNotes : null, nextStatuses: OP_MOVES[m.opStatus as OpStatus] ?? [],
    },
    rules: { label: rules.label, model: rules.model, supported: rules.supported !== false, substitutions: !!rules.substitutionsAllowed, rolling: !!rules.rollingSubstitutions, maxSubs: rules.substitutes ?? null, playersOnField: rules.playersOnField ?? null, controls: controlsFor(rules) },
    cfg: { independentApproval: cfg.independentApproval, scoringMode: cfg.scoringMode, requireTeamSheets: cfg.requireTeamSheets, disputesEnabled: cfg.disputesEnabled, provisional: cfg.provisionalProgression },
    perms, readiness, state, clock,
    sides: m.event.sport.isTeam ? [await teamSide("HOME"), await teamSide("AWAY")] : [],
    individuals: m.event.sport.isTeam ? [] : [individual("HOME"), individual("AWAY")],
    officials: m.officials.map((o) => ({ id: o.id, staffId: o.staffId, name: o.staff.name, duty: o.duty, dutyLabel: DUTY_LABELS[o.duty] ?? o.duty, status: o.status, active: ACTIVE_OFFICIAL.includes(o.status), notes: o.notes, respondedAt: o.respondedAt, endReason: o.endReason, assignedAt: o.createdAt, mine: o.staffId === staff.id })),
    duties: duties.map((d) => ({ value: d, label: DUTY_LABELS[d] })), officialsAvailable,
    events: rows.map((r) => ({ id: r.clientId, kind: r.kind, side: r.side, value: toEngineEvent(r).value, detail: toEngineEvent(r).detail, period: r.period, clockMs: r.clockMs, at: r.at, by: r.byName, device: r.deviceId, seq: r.seq, source: r.source, reason: r.reason, reversesId: r.reversesId, undone: reversed.has(r.clientId), player: r.studentId ? names.get(r.studentId) ?? null : null })),
    substitutions: subs.map((s) => ({ ...s, out: names.get(s.outStudentId) ?? "—", in: names.get(s.inStudentId) ?? "—", side: s.teamId === m.homeTeamId ? "HOME" : "AWAY" })),
    incidents: incidents.filter((i) => insider || !i.sensitive).map((i) => ({ ...i, label: INCIDENT_LABEL[i.type] ?? i.type, player: i.studentId ? names.get(i.studentId) ?? null : null })),
    hiddenIncidents: insider ? 0 : incidents.filter((i) => i.sensitive).length,
    results: results.map((r) => ({ ...r, typeLabel: RESULT_TYPE_LABEL[r.resultType] ?? r.resultType, statusLabel: RESULT_STATUS_LABEL[r.status] ?? r.status, mine: r.submittedById === staff.id })),
    corrections: corrections.map((c) => ({ ...c, proposal: JSON.parse(c.proposal) as { reverseEventIds: string[]; addEvents: unknown[] } })),
    disputes: disputes.map((d) => ({ ...d, label: DISPUTE_LABEL[d.status] ?? d.status, history: JSON.parse(d.history || "[]") as Array<{ status: string; at: string; by: string; note: string | null }> })),
    conflicts: conflicts.map((c) => ({ ...c, payload: JSON.parse(c.payload) as Record<string, unknown>, serverState: c.serverState ? (JSON.parse(c.serverState) as Record<string, unknown>) : null })),
    history, batches,
  };
}
export type MatchDetail = Awaited<ReturnType<typeof matchDetail>>;

// ---------------------------------------------------------------- match-day dashboard
export type DayFilters = { tournamentId?: string; sportId?: string; eventId?: string; venueId?: string; courtId?: string; status?: string; officialId?: string; date?: string };

/** Matches staff can run across their tournaments, with the counts the dashboard shows. */
export async function matchDay(staff: PermissionSubject, f: DayFilters) {
  const mine = await myTournamentIds(staff);
  const where: Record<string, unknown> = { bye: false };
  const ev: Record<string, unknown> = {};
  if (mine !== "ALL") ev.tournamentId = { in: mine };
  if (f.tournamentId) { if (mine !== "ALL" && !mine.includes(f.tournamentId)) throw new ApiError(404, "Tournament not found"); ev.tournamentId = f.tournamentId; }
  if (f.sportId) ev.sportId = f.sportId;
  if (Object.keys(ev).length) where.event = ev;
  if (f.eventId) where.eventId = f.eventId;
  if (f.courtId) where.courtId = f.courtId;
  if (f.venueId) where.court = { venueId: f.venueId };
  if (f.status) where.opStatus = f.status;
  if (f.officialId) where.officials = { some: { staffId: f.officialId, status: { in: [...ACTIVE_OFFICIAL] } } };
  const date = f.date && /^\d{4}-\d{2}-\d{2}$/.test(f.date) ? f.date : null;
  if (date) { const s = new Date(`${date}T00:00:00+05:30`); where.OR = [{ scheduledAt: { gte: s, lt: new Date(s.getTime() + 86_400_000) } }, { opStatus: { in: ["IN_PROGRESS", "PERIOD_BREAK", "PAUSED", "SUSPENDED"] } }]; }
  else where.OR = [{ scheduledAt: { gte: new Date(Date.now() - 2 * 86_400_000), lt: new Date(Date.now() + 7 * 86_400_000) } }, { opStatus: { in: ["IN_PROGRESS", "PERIOD_BREAK", "PAUSED", "SUSPENDED", "COMPLETED", "RESULT_PENDING_REVIEW", "DISPUTED", "POSTPONED"] } }];
  const ms = await prisma.match.findMany({
    where, take: 300, orderBy: [{ scheduledAt: "asc" }],
    include: { event: { include: { sport: true, tournament: { select: { name: true } } } }, court: { include: { venue: true } }, officials: { where: { status: { in: [...ACTIVE_OFFICIAL] } }, include: { staff: { select: { name: true } } } }, homeTeam: { include: { school: true } }, awayTeam: { include: { school: true } }, homeStudent: { select: { id: true, fullName: true, universityName: true, school: { select: { name: true } } } }, awayStudent: { select: { id: true, fullName: true, universityName: true, school: { select: { name: true } } } }, _count: { select: { syncConflicts: { where: { status: "OPEN" } } } } },
  });
  const today0 = new Date(new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10) + "T00:00:00+05:30").getTime();
  const rows = ms.map((m) => ({
    id: m.id, tournament: m.event.tournament?.name ?? "", event: `${m.event.sport.name} · ${m.event.name}`, round: m.roundLabel, number: m.matchNumber,
    home: sideOf(m, "HOME")?.name ?? "To be decided", away: sideOf(m, "AWAY")?.name ?? "To be decided", scheduledAt: m.scheduledAt,
    venue: m.court ? `${m.court.venue.name} · ${m.court.name}` : m.venue, opStatus: m.opStatus, opLabel: OP_LABEL[m.opStatus as OpStatus] ?? m.opStatus,
    score: m.homeScore != null ? `${m.homeScore}–${m.awayScore}` : null, officials: m.officials.map((o) => `${o.staff.name} (${DUTY_LABELS[o.duty] ?? o.duty})`), conflicts: m._count.syncConflicts,
    today: !!m.scheduledAt && m.scheduledAt.getTime() >= today0 && m.scheduledAt.getTime() < today0 + 86_400_000,
  }));
  const count = (pred: (r: (typeof rows)[number]) => boolean) => rows.filter(pred).length;
  const conflictsOpen = await prisma.syncConflict.count({ where: { status: "OPEN", ...(mine !== "ALL" ? { match: { event: { tournamentId: { in: mine } } } } : {}) } });
  const devices = await prisma.scoringDevice.findMany({ where: { lastSyncAt: { not: null } }, orderBy: { lastSyncAt: "desc" }, take: 50 });
  const failedBatches = await prisma.syncBatch.findMany({ where: { conflicts: { gt: 0 }, createdAt: { gte: new Date(Date.now() - 86_400_000) }, ...(mine !== "ALL" ? { matchId: { in: ms.map((m) => m.id) } } : {}) }, orderBy: { createdAt: "desc" }, take: 20 });
  const liveIds = new Set(rows.filter((r) => ["IN_PROGRESS", "PERIOD_BREAK", "PAUSED"].includes(r.opStatus)).map((r) => r.id));
  const liveDevices = await prisma.syncBatch.groupBy({ by: ["deviceId", "matchId"], where: { matchId: { in: [...liveIds] } }, _max: { createdAt: true } });
  const quietDevices = liveDevices.filter((d) => d._max.createdAt && Date.now() - d._max.createdAt.getTime() > 5 * 60_000);
  return {
    rows,
    counts: {
      today: count((r) => r.today), upcoming: count((r) => ["SCHEDULED", "CHECK_IN_OPEN", "READY"].includes(r.opStatus)), live: liveIds.size,
      awaitingCheckIn: count((r) => r.opStatus === "CHECK_IN_OPEN"), awaitingSheets: count((r) => r.opStatus === "AWAITING_TEAM_SHEETS"), awaitingOfficials: count((r) => r.opStatus === "AWAITING_OFFICIALS"),
      awaitingResult: count((r) => r.opStatus === "COMPLETED"), pendingApproval: count((r) => r.opStatus === "RESULT_PENDING_REVIEW"), postponed: count((r) => r.opStatus === "POSTPONED" || r.opStatus === "SUSPENDED"),
      disputed: count((r) => r.opStatus === "DISPUTED"), conflicts: conflictsOpen, quietDevices: quietDevices.length, syncFailures: failedBatches.length,
    },
    devices: devices.map((d) => ({ id: d.id, lastSyncAt: d.lastSyncAt })), quietDevices: quietDevices.map((d) => ({ deviceId: d.deviceId, matchId: d.matchId, lastSync: d._max.createdAt })), failedBatches,
  };
}

// ---------------------------------------------------------------- applicant side (team managers, athletes)
/** What a team manager / representative (their own teams only) or an athlete in the match may see. */
export async function participantMatch(matchId: string, v: { type: "STAFF" | "STUDENT"; id: string }, teamIds: string[]) {
  const m = await loadOpMatch(matchId);
  const { isPublishable } = await import("./result-status");
  const cfg = await configForTournament(m.event.tournamentId);
  const ci = await latestCheckins(matchId);
  const rules = rulesOf(m);
  const teams = [];
  for (const t of [m.homeTeam, m.awayTeam]) {
    if (!t || !teamIds.includes(t.id)) continue;
    const s = await sheetsOf(matchId, t.id);
    const squad = [];
    for (const x of t.members) squad.push({ studentId: x.studentId, name: x.student.fullName ?? "—", shirt: x.shirt, squadRole: x.squadRole, position: x.position, eligibility: await eligibilityFlag(m, x.studentId, x.student.status), checkin: CHECKIN_LABEL[ci.get(`STUDENT:${x.studentId}`)?.status ?? "NOT_CHECKED_IN"] });
    teams.push({ teamId: t.id, name: t.name, squadStatus: t.squadStatus, arrival: CHECKIN_LABEL[ci.get(`TEAM:${t.id}`)?.status ?? "NOT_CHECKED_IN"], squad, sheets: s.all.map((x) => ({ id: x.id, version: x.version, status: x.status, reviewNote: x.reviewNote, submittedAt: x.submittedAt, players: x.players })) });
  }
  const disputes = await prisma.dispute.findMany({ where: { matchId, OR: [{ requesterStudentId: v.id }, { requesterStaffId: v.id }, ...(teamIds.length ? [{ requesterTeamId: { in: teamIds } }] : [])] }, orderBy: { createdAt: "desc" } });
  const latestResult = await prisma.matchResult.findFirst({ where: { matchId }, orderBy: { version: "desc" } });
  return {
    m: { id: m.id, sport: m.event.sport.name, event: m.event.name, round: m.roundLabel, scheduledAt: m.scheduledAt, venue: m.court ? `${m.court.venue.name} · ${m.court.name}` : m.venue, opStatus: m.opStatus, opLabel: OP_LABEL[m.opStatus as OpStatus], home: sideOf(m, "HOME")?.name ?? "To be decided", away: sideOf(m, "AWAY")?.name ?? "To be decided", score: isPublishable(m.resultStatus) && m.homeScore != null ? `${m.homeScore}–${m.awayScore}` : null, resultStatus: m.resultStatus },
    rules: { label: rules.label, playersOnField: rules.playersOnField ?? null, maxSubs: rules.squadMax && rules.playersOnField ? rules.squadMax - rules.playersOnField : null, substitutions: !!rules.substitutionsAllowed },
    sheetsOpen: ["SCHEDULED", "CHECK_IN_OPEN", "AWAITING_TEAM_SHEETS", "AWAITING_OFFICIALS", "READY"].includes(m.opStatus),
    disputeOpen: cfg.disputesEnabled && ["RESULT_PENDING_REVIEW", "RESULT_APPROVED", "COMPLETED"].includes(m.opStatus) && (!latestResult || Date.now() - latestResult.submittedAt.getTime() <= cfg.disputeWindowMinutes * 60_000),
    disputeWindowMinutes: cfg.disputeWindowMinutes,
    teams,
    disputes: disputes.map((d) => ({ id: d.id, status: d.status, label: DISPUTE_LABEL[d.status] ?? d.status, reason: d.reason, infoRequest: d.status === "INFO_REQUIRED" ? d.infoRequest : null, decision: d.decisionReason, createdAt: d.createdAt })),
  };
}

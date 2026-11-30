// Operational numbers for one tournament, all counted from real records (nothing estimated or hard-coded).
// (Relative imports only.)
import { prisma } from "./prisma";
import { MAIN_PATH, STATUS_LABEL, fromLegacyStatus, stageBlocker, type LifecycleStatus } from "./tournament-lifecycle";

export async function tournamentDashboard(tournamentId: string) {
  const t = await prisma.tournament.findUnique({ where: { id: tournamentId } });
  if (!t) return null;
  const inT = { event: { tournamentId } };
  const stage = fromLegacyStatus(t.status, t.registrationClosesAt);
  const idx = MAIN_PATH.indexOf(stage as (typeof MAIN_PATH)[number]);
  const nextStage = idx >= 0 && idx < MAIN_PATH.length - 1 ? MAIN_PATH[idx + 1] : null;
  const [entries, teams, matches, results, disputes, syncConflicts, certs, revoked, notifications, changes, attendance, events] = await Promise.all([
    prisma.registration.groupBy({ by: ["status"], where: inT, _count: true }),
    prisma.team.groupBy({ by: ["status"], where: inT, _count: true }),
    prisma.match.groupBy({ by: ["status"], where: { ...inT, bye: false }, _count: true }),
    prisma.match.groupBy({ by: ["resultStatus"], where: { ...inT, bye: false, status: { in: ["COMPLETED", "WALKOVER", "LIVE"] } }, _count: true }),
    prisma.dispute.count({ where: { match: inT, status: "OPEN" } }),
    prisma.syncBatch.count({ where: { conflicts: { gt: 0 }, matchId: { in: (await prisma.match.findMany({ where: inT, select: { id: true } })).map((m) => m.id) } } }),
    prisma.certificate.count({ where: { event: { tournamentId }, revokedAt: null } }),
    prisma.certificate.count({ where: { event: { tournamentId }, revokedAt: { not: null } } }),
    prisma.notificationDelivery.groupBy({ by: ["status"], where: { notification: { tournamentId } }, _count: true }),
    prisma.scheduleChange.findMany({ where: { match: inT }, include: { match: { include: { event: { select: { name: true } } } } }, orderBy: { createdAt: "desc" }, take: 8 }),
    prisma.attendance.groupBy({ by: ["status"], where: { tournamentId }, _count: true }),
    prisma.event.count({ where: { tournamentId } }),
  ]);
  const by = <T extends { _count: number }>(rows: T[], key: keyof T) => Object.fromEntries(rows.map((r) => [String(r[key]), r._count])) as Record<string, number>;
  const verifiedAthletes = await prisma.student.count({ where: { status: "APPROVED", registrations: { some: inT } } });
  const athletes = await prisma.student.count({ where: { registrations: { some: inT } } });
  return {
    tournament: t,
    stage, stageLabel: STATUS_LABEL[stage as LifecycleStatus],
    nextStage, nextLabel: nextStage ? STATUS_LABEL[nextStage] : null,
    nextBlocker: nextStage ? await stageBlocker(tournamentId, nextStage) : null,
    events, athletes, verifiedAthletes,
    entries: by(entries, "status"), teams: by(teams, "status"), matches: by(matches, "status"), results: by(results, "resultStatus"),
    disputes, syncConflicts, certs, revoked, notifications: by(notifications, "status"), attendance: by(attendance, "status"),
    changes: changes.map((c) => ({ id: c.id, at: c.createdAt, event: c.match.event.name, round: c.match.roundLabel, kind: c.kind, reason: c.reason, by: c.actorName })),
  };
}

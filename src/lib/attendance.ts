// Match-day check-in and attendance for athletes, teams and officials. A QR code only identifies the athlete:
// eligibility is re-checked at check-in (profile approved, entry active, in this match), and the person's photo is
// shown to the official for a visual match. Every check-in is a new row (who, when, how, result).
// (Relative imports only.)
import { prisma } from "./prisma";
import { ApiError } from "./api";
import { audit, type Actor } from "./audit";

export const ATTENDANCE = ["PRESENT", "LATE", "NO_SHOW", "EXCUSED"] as const;
export type AttendanceStatus = (typeof ATTENDANCE)[number];
const EXCLUDED = ["REJECTED", "WITHDRAWN", "DISQUALIFIED", "WAITLISTED", "INCOMPLETE"];

async function loadMatch(matchId: string) {
  const m = await prisma.match.findUnique({
    where: { id: matchId },
    include: { event: { select: { id: true, name: true, tournamentId: true } }, homeTeam: { include: { members: true } }, awayTeam: { include: { members: true } }, officials: true },
  });
  if (!m) throw new ApiError(404, "Match not found");
  return m;
}

/** Why this athlete can't play this match (null if they can). */
export async function eligibilityProblem(matchId: string, studentId: string): Promise<string | null> {
  const m = await loadMatch(matchId);
  const s = await prisma.student.findUnique({ where: { id: studentId }, select: { status: true, fullName: true, registrations: { where: { eventId: m.eventId }, select: { status: true } } } });
  if (!s) return "Athlete not found";
  const inMatch = m.homeStudentId === studentId || m.awayStudentId === studentId || [...(m.homeTeam?.members ?? []), ...(m.awayTeam?.members ?? [])].some((x) => x.studentId === studentId);
  if (!inMatch) return `${s.fullName ?? "This athlete"} isn't in this match (or this squad).`;
  if (s.status !== "APPROVED") return `${s.fullName ?? "This athlete"}'s profile isn't approved.`;
  const entry = s.registrations[0];
  if (!entry) return `${s.fullName ?? "This athlete"} isn't entered in ${m.event.name}.`;
  if (EXCLUDED.includes(entry.status)) return `${s.fullName ?? "This athlete"}'s entry is ${entry.status.toLowerCase()}.`;
  return null;
}

export async function checkIn(
  matchId: string,
  subject: { type: "STUDENT" | "TEAM" | "OFFICIAL"; id: string },
  status: AttendanceStatus,
  method: "QR" | "MANUAL",
  opts: { notes?: string | null; equipmentOk?: boolean | null },
  actor: Actor & { type: "STAFF" },
  ip: string | null,
) {
  const m = await loadMatch(matchId);
  if (m.status === "CANCELLED") throw new ApiError(409, "This match is cancelled.");
  let rechecked = false;
  if (subject.type === "STUDENT" && (status === "PRESENT" || status === "LATE")) {
    const problem = await eligibilityProblem(matchId, subject.id);
    if (problem) throw new ApiError(409, `Can't check in: ${problem}`);
    rechecked = true;
  }
  if (subject.type === "TEAM" && subject.id !== m.homeTeamId && subject.id !== m.awayTeamId) throw new ApiError(400, "This team isn't in the match.");
  if (subject.type === "OFFICIAL" && !m.officials.some((o) => o.staffId === subject.id)) throw new ApiError(400, "This official isn't assigned to the match.");
  if ((status === "NO_SHOW" || status === "EXCUSED") && !opts.notes?.trim()) throw new ApiError(400, "Add a note for a no-show or excused absence.", { notes: "Required" });
  const row = await prisma.attendance.create({
    data: { matchId, tournamentId: m.event.tournamentId, subjectType: subject.type, subjectId: subject.id, status, method, equipmentOk: opts.equipmentOk ?? null, eligibilityRechecked: rechecked, notes: opts.notes?.trim() || null, checkedById: actor.id, checkedByName: actor.name },
  });
  await audit({ actor, action: "COMPETITION_CHANGED", entityType: "Attendance", entityId: row.id, studentId: subject.type === "STUDENT" ? subject.id : null, summary: `${m.event.name} ${m.roundLabel}: ${subject.type.toLowerCase()} ${status.toLowerCase().replace("_", " ")} (${method.toLowerCase()})`, ip });
  return row;
}

/** Latest attendance per subject for a match. */
export async function attendanceFor(matchId: string) {
  const rows = await prisma.attendance.findMany({ where: { matchId }, orderBy: { createdAt: "asc" } });
  const latest = new Map<string, (typeof rows)[number]>();
  for (const r of rows) latest.set(`${r.subjectType}:${r.subjectId}`, r);
  return latest;
}

/** Resolves a scanned/typed Sports ID to an athlete of this match (identity only — eligibility is checked separately). */
export async function athleteBySportsId(sportsId: string) {
  return prisma.student.findUnique({ where: { sportsId: sportsId.trim().toUpperCase() }, select: { id: true, fullName: true, sportsId: true } });
}

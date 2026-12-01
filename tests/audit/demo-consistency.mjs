// Checks that a demonstration database tells one coherent story (run it before showing the site).
//   DATABASE_URL=<demonstration database> node tests/audit/demo-consistency.mjs
// Exit code 1 when anything is inconsistent. Read-only.
import { PrismaClient } from "@prisma/client";

const p = new PrismaClient();
const now = new Date();
const ist = (d) => new Date(d.getTime() + 5.5 * 3600e3).toISOString().slice(0, 10);
const problems = [];
try {
  for (const t of await p.tournament.findMany({ where: { status: { not: "DRAFT" } } })) {
    if (t.registrationClosesAt && t.startDate && t.registrationClosesAt >= new Date(`${t.startDate}T00:00:00+05:30`)) problems.push(`${t.name}: registration closes after the tournament starts`);
    if (t.status === "TOURNAMENT_IN_PROGRESS" && t.startDate && t.endDate && (ist(now) < t.startDate || ist(now) > t.endDate)) problems.push(`${t.name}: in progress but today is outside its dates (re-run the demonstration seed)`);
    if (t.status === "REGISTRATION_OPEN" && t.registrationClosesAt && t.registrationClosesAt < now) problems.push(`${t.name}: registration open but the deadline has passed`);
  }
  const future = await p.match.count({ where: { status: { in: ["COMPLETED", "WALKOVER"] }, scheduledAt: { gt: now } } });
  if (future) problems.push(`${future} result(s) dated in the future`);
  const frozen = await p.match.count({ where: { opStatus: { in: ["IN_PROGRESS", "PAUSED", "PERIOD_BREAK"] }, startedAt: { lt: new Date(now.getTime() - 3 * 3600e3) } } });
  if (frozen) problems.push(`${frozen} match(es) "live" for more than 3 hours`);
  const overdue = await p.match.count({ where: { status: "SCHEDULED", bye: false, scheduledAt: { lt: new Date(now.getTime() - 6 * 3600e3) } } });
  if (overdue) problems.push(`${overdue} match(es) still scheduled more than 6 hours after their time (re-run the demonstration seed)`);
  for (const m of await p.match.findMany({ where: { scheduledAt: { not: null } }, include: { event: { include: { tournament: true } } } })) {
    const t = m.event.tournament; const d = ist(m.scheduledAt);
    if (t?.startDate && t.endDate && (d < t.startDate || d > t.endDate)) problems.push(`match ${m.id} on ${d} is outside ${t.name}`);
  }
  for (const e of await p.event.findMany({ include: { tournament: true } })) {
    if (e.tournament?.startDate && e.eventDate && (e.eventDate < e.tournament.startDate || e.eventDate > e.tournament.endDate)) problems.push(`event ${e.name} on ${e.eventDate} is outside ${e.tournament.name}`);
  }
  const waiting = await p.registration.count({ where: { tournament: { status: "TOURNAMENT_IN_PROGRESS" }, status: { in: ["SUBMITTED", "PENDING_REVIEW", "PENDING_DOCUMENTS", "CORRECTION_REQUESTED", "RESUBMITTED"] } } });
  if (waiting) problems.push(`${waiting} entr(ies) still waiting in a tournament that is in progress`);
  for (const team of await p.team.findMany({ where: { squadStatus: "APPROVED", tournamentId: { not: null } }, include: { members: true } })) {
    const verified = await p.verificationCase.count({ where: { tournamentId: team.tournamentId, studentId: { in: team.members.map((m) => m.studentId) }, status: "VERIFIED" } });
    if (verified < team.members.length) problems.push(`approved squad ${team.name} has unverified players (${verified}/${team.members.length})`);
  }
  const tagged = (await p.student.count({ where: { fullName: { contains: "(demo)" } } })) + (await p.staffUser.count({ where: { name: { contains: "(demo" } } }));
  if (tagged) problems.push(`${tagged} name(s) still tagged "(demo)"`);
} finally {
  await p.$disconnect();
}
if (problems.length) { console.log(`INCONSISTENT (${problems.length}):\n- ${problems.join("\n- ")}`); process.exit(1); }
console.log("Demonstration data is consistent.");

// Scheduled tournament jobs (run by Vercel Schedules through /api/cron/lifecycle, hourly). Safe to run any number of
// times: each step checks the database first, so a repeated or overlapping run does nothing twice.
//  1. Registration deadlines that passed close registration (recorded as done by the system; entries are kept).
//  2. "Registration closes soon" reminders, once per tournament and deadline, 48 hours before the deadline.
// Tournaments are never started automatically: starting needs an organiser's decision that the venue is ready.
// (Relative imports only.)
import { prisma } from "./prisma";
import { applyDeadlines, notifyTournament } from "./tournament-workflows";

export const REMINDER_HOURS = 48;

export async function runLifecycleJobs(now = new Date()) {
  const closed = await applyDeadlines();
  const soon = await prisma.tournament.findMany({
    where: { status: "REGISTRATION_OPEN", registrationClosesAt: { gt: now, lte: new Date(now.getTime() + REMINDER_HOURS * 3_600_000) } },
    select: { id: true, name: true, registrationClosesAt: true, timezone: true },
  });
  let reminded = 0;
  for (const t of soon) {
    const key = `Reminder: registration closing ${t.registrationClosesAt!.toISOString()}`;
    // One reminder per deadline: if the deadline is extended, a new reminder is due for the new one.
    if (await prisma.tournamentActivity.findFirst({ where: { tournamentId: t.id, category: "NOTIFICATION", newValue: key } })) continue;
    await prisma.tournamentActivity.create({ data: { tournamentId: t.id, category: "NOTIFICATION", action: "Reminder scheduled", newValue: key, actorName: "System" } });
    await notifyTournament(t.id, "REGISTRATION_CLOSING", `${t.name}: registration closes soon`, `Registration closes ${t.registrationClosesAt!.toLocaleString("en-IN", { timeZone: t.timezone })}. Complete your entry before then.`, { type: "SYSTEM" });
    reminded++;
  }
  return { closed, reminded, at: now.toISOString() };
}

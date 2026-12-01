// Part 8: automatic scheduling (with an explanation of what it did and what it couldn't), venue details and
// unavailability, manual fixture changes (entrant replacement, notes) and heat scheduling.
import { z } from "zod";
import { prisma } from "./prisma";
import { ApiError } from "./api";
import { audit, type Actor } from "./audit";
import { formatIst } from "./tournaments";
import { plannedMinutes, recordScheduleChange, snapshot, venueProblemsOf } from "./match-management";
import { affectedOf, tellAffected } from "./draws";

type StaffActor = Actor & { type: "STAFF" };
const IST = 330 * 60_000;
const hm = (s: string) => { const [h, m] = s.split(":").map(Number); return h * 60 + m; };
const istMin = (t: number) => { const d = new Date(t + IST); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
/** Midnight IST of the day containing t, as a UTC timestamp. */
const istDayStart = (t: number) => { const d = new Date(t + IST); d.setUTCHours(0, 0, 0, 0); return d.getTime() - IST; };

export const autoScheduleSchema = z.object({
  courtIds: z.array(z.string().min(1)).min(1, "Choose at least one court").max(40),
  from: z.date(),
  to: z.date().nullable(),
  dayStart: z.string().regex(/^\d{2}:\d{2}$/),
  dayEnd: z.string().regex(/^\d{2}:\d{2}$/),
  gapMinutes: z.number().int().min(0).max(120),
});
export type AutoScheduleInput = z.infer<typeof autoScheduleSchema>;

export type AutoScheduleReport = {
  scheduled: Array<{ matchId: string; number: number | null; label: string; at: string; court: string }>;
  failed: Array<{ matchId: string; number: number | null; label: string; reason: string }>;
  explanation: string[];
};

type Busy = { id: string; start: number; end: number; courtId: string | null; people: Set<string>; officials: Set<string> };

/**
 * Puts the event's unscheduled fixtures onto the chosen courts, earliest slot first, round by round. A slot is used only
 * if: the court is free (plus the changeover gap), the venue is open, not under maintenance and set up for the sport,
 * no team, athlete or official is elsewhere, every team and athlete gets the event's rest time, and a later-round
 * fixture starts after the matches that feed it (plus rest). Already-scheduled fixtures are never moved. Fixtures that
 * can't be placed are listed with the reason; nothing is invented to fill gaps.
 */
export async function autoSchedule(eventId: string, input: AutoScheduleInput, actor: StaffActor, ip: string | null): Promise<AutoScheduleReport> {
  const ev = await prisma.event.findUnique({ where: { id: eventId }, include: { sport: true } });
  if (!ev) throw new ApiError(404, "Event not found");
  if (ev.resultsFinal) throw new ApiError(409, "Results for this event are final.");
  const dayStart = hm(input.dayStart), dayEnd = hm(input.dayEnd);
  if (dayEnd <= dayStart) throw new ApiError(400, "The day must end after it starts.", { dayEnd: "After the start" });
  const horizon = (input.to ?? new Date(input.from.getTime() + 14 * 86_400_000)).getTime();
  if (horizon <= input.from.getTime()) throw new ApiError(400, "The end must be after the start.", { to: "After the start" });
  const rest = (ev.breakMinutes ?? 0) * 60_000, gap = input.gapMinutes * 60_000;
  const explanation: string[] = [];

  const courts = await prisma.court.findMany({ where: { id: { in: input.courtIds } }, include: { venue: { include: { unavailability: { where: { endsAt: { gt: input.from }, startsAt: { lt: new Date(horizon) } } } } } }, orderBy: [{ venue: { name: "asc" } }, { name: "asc" }] });
  const usable = courts.filter((c) => {
    const p = venueProblemsOf({ ...c, venue: { ...c.venue, unavailability: [], opensAt: null, closesAt: null } }, input.from, input.from, ev.sportId);
    if (p.length) explanation.push(`Not used: ${p.join("; ")}.`);
    return !p.length;
  });
  if (!usable.length) throw new ApiError(400, `None of the chosen courts can be used. ${explanation.join(" ")}`);

  const event = await prisma.match.findMany({ where: { eventId }, include: { event: { select: { periods: true, periodMinutes: true } }, homeTeam: { select: { members: { select: { studentId: true } } } }, awayTeam: { select: { members: { select: { studentId: true } } } }, officials: { select: { staffId: true } } }, orderBy: [{ round: "asc" }, { matchNumber: "asc" }] });
  const todo = event.filter((m) => !m.bye && m.status === "SCHEDULED" && !m.scheduledAt);
  if (!todo.length) return { scheduled: [], failed: [], explanation: ["Every fixture of this event already has a time (or isn't to be played). Nothing was changed."] };
  const people = (m: (typeof event)[number] | { homeStudentId: string | null; awayStudentId: string | null; homeTeamId: string | null; awayTeamId: string | null; homeTeam: { members: { studentId: string }[] } | null; awayTeam: { members: { studentId: string }[] } | null }) =>
    new Set([m.homeStudentId, m.awayStudentId, m.homeTeamId, m.awayTeamId, ...(m.homeTeam?.members ?? []).map((x) => x.studentId), ...(m.awayTeam?.members ?? []).map((x) => x.studentId)].filter((x): x is string => !!x));

  // Everything already on the schedule (all events), so courts, people and officials shared across events are respected.
  const existing = await prisma.match.findMany({ where: { bye: false, status: { in: ["SCHEDULED", "LIVE"] }, scheduledAt: { gte: new Date(input.from.getTime() - 86_400_000), lt: new Date(horizon + 86_400_000) } }, include: { event: { select: { periods: true, periodMinutes: true } }, homeTeam: { select: { members: { select: { studentId: true } } } }, awayTeam: { select: { members: { select: { studentId: true } } } }, officials: { select: { staffId: true } } } });
  const busy: Busy[] = existing.map((m) => ({ id: m.id, start: m.scheduledAt!.getTime(), end: m.scheduledAt!.getTime() + plannedMinutes(m) * 60_000, courtId: m.courtId, people: people(m), officials: new Set(m.officials.map((o) => o.staffId)) }));
  const ends = new Map<string, number>(busy.map((b) => [b.id, b.end]));
  const feeders = new Map<string, string[]>();
  for (const m of event) for (const n of [m.nextMatchId, m.loserNextMatchId]) if (n) feeders.set(n, [...(feeders.get(n) ?? []), m.id]);
  const byId = new Map(event.map((m) => [m.id, m]));

  const scheduled: AutoScheduleReport["scheduled"] = [], failed: AutoScheduleReport["failed"] = [];
  const updates: Array<{ id: string; at: Date; courtId: string }> = [];
  const STEP = 15 * 60_000;
  for (const m of todo) {
    const len = plannedMinutes(m) * 60_000;
    const label = `Match ${m.matchNumber ?? "?"} (${m.roundLabel})`;
    let earliest = input.from.getTime();
    let blocked: string | null = null;
    for (const fid of feeders.get(m.id) ?? []) {
      const f = byId.get(fid)!;
      if (f.bye || f.status === "WALKOVER" || f.status === "COMPLETED") continue;
      const fe = ends.get(fid);
      if (fe == null) { blocked = `waits for match ${f.matchNumber ?? "?"}, which has no time yet`; break; }
      earliest = Math.max(earliest, fe + rest);
    }
    if (blocked) { failed.push({ matchId: m.id, number: m.matchNumber, label, reason: `Not scheduled: ${blocked}.` }); continue; }
    const mine = people(m), myOfficials = new Set(m.officials.map((o) => o.staffId));
    const reasons = new Map<string, number>();
    const note = (r: string) => reasons.set(r, (reasons.get(r) ?? 0) + 1);
    let found: { at: number; courtId: string } | null = null;
    let t = Math.ceil(earliest / STEP) * STEP;
    while (!found && t + len <= horizon) {
      const sm = istMin(t);
      if (sm < dayStart) { t = istDayStart(t) + dayStart * 60_000; continue; }
      if (sm + len / 60_000 > dayEnd || istDayStart(t + len - 1) !== istDayStart(t)) { t = istDayStart(t) + 86_400_000 + dayStart * 60_000; continue; }
      const end = t + len;
      const peopleBusy = busy.some((b) => (b.start < end + rest && b.end > t - rest) && [...b.people].some((p) => mine.has(p)));
      const officialBusy = busy.some((b) => b.start < end && b.end > t && [...b.officials].some((o) => myOfficials.has(o)));
      if (peopleBusy) note("a team or athlete is playing (or resting) then");
      else if (officialBusy) note("an assigned official is busy then");
      else {
        for (const c of usable) {
          const vp = venueProblemsOf(c, new Date(t), new Date(end), ev.sportId);
          if (vp.length) { note(vp[0].replace(/ unavailable .*?: /, " unavailable: ")); continue; }
          if (busy.some((b) => b.courtId === c.id && b.start < end + gap && b.end + gap > t)) { note("courts were already booked"); continue; }
          found = { at: t, courtId: c.id };
          break;
        }
      }
      if (!found) t += STEP;
    }
    if (!found) {
      const top = [...reasons.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([r]) => r);
      failed.push({ matchId: m.id, number: m.matchNumber, label, reason: `No free slot before ${formatIst(new Date(horizon))}${top.length ? `: ${top.join("; ")}` : " inside the playing hours"}.` });
      continue;
    }
    busy.push({ id: m.id, start: found.at, end: found.at + len, courtId: found.courtId, people: mine, officials: myOfficials });
    ends.set(m.id, found.at + len);
    updates.push({ id: m.id, at: new Date(found.at), courtId: found.courtId });
    const c = usable.find((x) => x.id === found!.courtId)!;
    scheduled.push({ matchId: m.id, number: m.matchNumber, label, at: formatIst(new Date(found.at)), court: `${c.venue.name} · ${c.name}` });
  }

  for (const u of updates) {
    const before = await prisma.match.findUniqueOrThrow({ where: { id: u.id }, include: { court: { include: { venue: true } } } });
    const after = await prisma.match.update({ where: { id: u.id }, data: { scheduledAt: u.at, courtId: u.courtId }, include: { court: { include: { venue: true } } } });
    await recordScheduleChange(u.id, "SCHEDULED", snapshot(before), snapshot(after), "Automatic scheduling", [], actor);
    if (after.publishedAt) await tellAffected(await affectedOf({ matchIds: [u.id] }), { title: `Match scheduled: ${ev.sport.name} · ${ev.name}`, body: `Your match (${after.roundLabel}) is at ${formatIst(u.at)}${after.court ? `, ${after.court.venue.name} · ${after.court.name}` : ""}.`, matchId: u.id, tournamentId: ev.tournamentId });
  }
  explanation.unshift(`${scheduled.length} of ${todo.length} unscheduled fixtures placed on ${usable.length} court${usable.length === 1 ? "" : "s"}, ${input.dayStart}–${input.dayEnd} IST, from ${formatIst(input.from)}${input.to ? ` to ${formatIst(input.to)}` : " (up to two weeks)"}.`);
  explanation.push(`Rules used: no overlaps on a court (with ${input.gapMinutes} min changeover), no team, athlete or official in two places, ${ev.breakMinutes ?? 0} min rest between a team's matches, later rounds after their feeder matches, venue hours, maintenance and sport set-up. Fixtures already scheduled were not moved.`);
  await audit({ actor, action: "FIXTURES_AUTO_SCHEDULED", entityType: "Event", entityId: eventId, summary: `Automatic scheduling for ${ev.sport.name} · ${ev.name}: ${scheduled.length} placed, ${failed.length} not placed`, after: { scheduled: scheduled.length, failed: failed.map((f) => `${f.label}: ${f.reason}`) }, ip });
  return { scheduled, failed, explanation };
}

// ---------------------------------------------------------------- manual fixture changes

/**
 * Replaces one side of an unplayed fixture with another entrant of the event (e.g. after a withdrawal), or clears it.
 * Needs a reason; recorded in the schedule history; the affected entrants of a published fixture are told.
 */
export async function replaceEntrant(matchId: string, side: "HOME" | "AWAY", key: string | null, reason: string, actor: StaffActor, ip: string | null) {
  const m = await prisma.match.findUnique({ where: { id: matchId }, include: { event: { include: { sport: true } }, court: { include: { venue: true } }, homeTeam: { select: { name: true } }, awayTeam: { select: { name: true } }, homeStudent: { select: { fullName: true } }, awayStudent: { select: { fullName: true } } } });
  if (!m) throw new ApiError(404, "Match not found");
  if (m.bye || !["SCHEDULED", "POSTPONED"].includes(m.status)) throw new ApiError(409, "Only an unplayed fixture can change entrants.");
  if (await prisma.scoreEvent.count({ where: { matchId } })) throw new ApiError(409, "Scoring has started on this match.");
  const r = reason.trim();
  if (r.length < 10) throw new ApiError(400, "Explain the change (at least 10 characters).", { reason: "At least 10 characters" });
  let teamId: string | null = null, studentId: string | null = null, name = "nobody (to be decided)";
  if (key) {
    const [k, id] = key.split(":");
    if (k === "t") {
      const t = await prisma.team.findUnique({ where: { id } });
      if (!t || t.eventId !== m.eventId) throw new ApiError(404, "Team not in this event");
      if (t.status !== "APPROVED") throw new ApiError(409, `${t.name} isn't an approved team.`);
      teamId = t.id; name = t.name;
    } else if (k === "s") {
      const reg = await prisma.registration.findFirst({ where: { eventId: m.eventId, studentId: id, status: "APPROVED" }, include: { student: { select: { fullName: true } } } });
      if (!reg) throw new ApiError(404, "Athlete has no approved entry in this event");
      studentId = id; name = reg.student.fullName ?? "athlete";
    } else throw new ApiError(400, "Unknown entrant");
    const other = side === "HOME" ? (m.awayTeamId ?? m.awayStudentId) : (m.homeTeamId ?? m.homeStudentId);
    if (other && other === (teamId ?? studentId)) throw new ApiError(400, "An entrant can't play itself.");
  }
  const old = side === "HOME" ? (m.homeTeam?.name ?? m.homeStudent?.fullName) : (m.awayTeam?.name ?? m.awayStudent?.fullName);
  const affectedBefore = m.publishedAt ? await affectedOf({ matchIds: [matchId] }) : null;
  const data = side === "HOME" ? { homeTeamId: teamId, homeStudentId: studentId } : { awayTeamId: teamId, awayStudentId: studentId };
  await prisma.match.update({ where: { id: matchId }, data });
  const snap = snapshot(m);
  await prisma.scheduleChange.create({ data: { matchId, kind: "ENTRANT_CHANGED", before: JSON.stringify({ ...snap, [side.toLowerCase()]: old ?? null }), after: JSON.stringify({ ...snap, [side.toLowerCase()]: key ? name : null }), reason: r, affected: JSON.stringify([old, key ? name : null].filter(Boolean)), actorId: actor.id, actorName: actor.name } });
  if (affectedBefore) {
    const after = await affectedOf({ matchIds: [matchId] });
    for (const s of after.students) affectedBefore.students.add(s);
    for (const s of after.managers) affectedBefore.managers.add(s);
    await tellAffected(affectedBefore, { title: `Fixture change: ${m.event.sport.name} · ${m.event.name}`, body: `${m.roundLabel}: ${old ?? "the open place"} is replaced by ${name}. Reason: ${r}`, matchId, tournamentId: m.event.tournamentId });
  }
  await audit({ actor, action: "FIXTURE_CHANGED", entityType: "Match", entityId: matchId, summary: `${m.event.name} match ${m.matchNumber} (${m.roundLabel}): ${side.toLowerCase()} side ${old ?? "empty"} → ${name}. Reason: ${r}`, ip });
}

/** Organiser notes on a fixture (staff only, never public). */
export async function setFixtureNotes(matchId: string, notes: string | null, actor: StaffActor, ip: string | null) {
  const m = await prisma.match.findUnique({ where: { id: matchId }, select: { id: true, notes: true, matchNumber: true } });
  if (!m) throw new ApiError(404, "Match not found");
  await prisma.match.update({ where: { id: matchId }, data: { notes: notes?.trim() || null } });
  await audit({ actor, action: "FIXTURE_CHANGED", entityType: "Match", entityId: matchId, summary: `Notes on match ${m.matchNumber} updated`, before: { notes: m.notes }, after: { notes: notes?.trim() || null }, ip });
}

/** A heat's time and court (court must be free and usable; heats are checked against matches and other heats). */
export async function scheduleHeat(heatId: string, at: Date | null, courtId: string | null, actor: StaffActor, ip: string | null) {
  const h = await prisma.heat.findUnique({ where: { id: heatId }, include: { event: { include: { sport: true } } } });
  if (!h) throw new ApiError(404, "Heat not found");
  if (h.status === "CANCELLED") throw new ApiError(409, "This heat is cancelled.");
  if (at && courtId) {
    const len = 30 * 60_000, end = new Date(at.getTime() + len);
    const c = await prisma.court.findUnique({ where: { id: courtId }, include: { venue: { include: { unavailability: { where: { startsAt: { lt: end }, endsAt: { gt: at } } } } } } });
    if (!c) throw new ApiError(404, "Court not found");
    const vp = venueProblemsOf(c, at, end, h.event.sportId);
    if (vp.length) throw new ApiError(409, vp.join("; "));
    const clash = await prisma.match.findFirst({ where: { courtId, bye: false, status: { in: ["SCHEDULED", "LIVE"] }, scheduledAt: { gt: new Date(at.getTime() - 4 * 3600_000), lt: end } }, include: { event: { select: { periods: true, periodMinutes: true, name: true } } } });
    if (clash && clash.scheduledAt!.getTime() + plannedMinutes(clash) * 60_000 > at.getTime()) throw new ApiError(409, `${c.name} is booked for ${clash.event.name} at ${formatIst(clash.scheduledAt)}.`);
    const hclash = await prisma.heat.findFirst({ where: { id: { not: heatId }, courtId, status: "SCHEDULED", scheduledAt: { gt: new Date(at.getTime() - len), lt: end } } });
    if (hclash) throw new ApiError(409, `${c.name} already has heat ${hclash.number} at ${formatIst(hclash.scheduledAt)}.`);
  }
  await prisma.heat.update({ where: { id: heatId }, data: { scheduledAt: at, courtId } });
  if (h.publishedAt) await tellAffected(await affectedOf({ heatIds: [heatId] }), { title: `Heat time: ${h.event.sport.name} · ${h.event.name}`, body: `Heat ${h.number} is ${at ? `at ${formatIst(at)}` : "waiting for a new time"}.`, tournamentId: h.event.tournamentId });
  await audit({ actor, action: "COMPETITION_CHANGED", entityType: "Heat", entityId: heatId, summary: `${h.event.name} heat ${h.number}: ${at ? formatIst(at) : "no time"}`, ip });
}

// ---------------------------------------------------------------- venues

export const VENUE_TYPES = ["INDOOR_HALL", "OUTDOOR_FIELD", "COURT", "POOL", "TRACK", "GROUND", "OTHER"] as const;
export const VENUE_TYPE_LABEL: Record<string, string> = { INDOOR_HALL: "Indoor hall", OUTDOOR_FIELD: "Outdoor field", COURT: "Court", POOL: "Pool", TRACK: "Track", GROUND: "Ground", OTHER: "Other" };

export async function updateVenueDetails(venueId: string, d: { type: string | null; capacity: number | null; sportIds: string[] | null; opensAt: string | null; closesAt: string | null }, actor: StaffActor, ip: string | null) {
  const v = await prisma.venue.findUnique({ where: { id: venueId } });
  if (!v) throw new ApiError(404, "Venue not found");
  if ((d.opensAt == null) !== (d.closesAt == null)) throw new ApiError(400, "Give both opening and closing times, or neither.", { closesAt: "Both or neither" });
  if (d.opensAt && d.closesAt && hm(d.closesAt) <= hm(d.opensAt)) throw new ApiError(400, "Closing time must be after opening time.", { closesAt: "After opening" });
  if (d.sportIds?.length) {
    const n = await prisma.sport.count({ where: { id: { in: d.sportIds } } });
    if (n !== new Set(d.sportIds).size) throw new ApiError(400, "Unknown sport", { sportIds: "Unknown sport" });
  }
  const data = { type: d.type, capacity: d.capacity, sports: d.sportIds?.length ? JSON.stringify([...new Set(d.sportIds)]) : null, opensAt: d.opensAt, closesAt: d.closesAt };
  await prisma.venue.update({ where: { id: venueId }, data });
  await audit({ actor, action: "VENUE_CHANGED", entityType: "Venue", entityId: venueId, summary: `Venue details updated: ${v.name}`, before: { type: v.type, capacity: v.capacity, sports: v.sports, opensAt: v.opensAt, closesAt: v.closesAt }, after: data, ip });
}

/** Marks a venue or court unavailable. Existing fixtures in that window are listed (not moved automatically). */
export async function addUnavailability(venueId: string, courtId: string | null, startsAt: Date, endsAt: Date, reason: string, actor: StaffActor, ip: string | null) {
  const v = await prisma.venue.findUnique({ where: { id: venueId }, include: { courts: true } });
  if (!v) throw new ApiError(404, "Venue not found");
  if (courtId && !v.courts.some((c) => c.id === courtId)) throw new ApiError(400, "Court not in this venue", { courtId: "Not in this venue" });
  if (endsAt <= startsAt) throw new ApiError(400, "The end must be after the start.", { endsAt: "After the start" });
  if (reason.trim().length < 3) throw new ApiError(400, "Give a reason.", { reason: "Required" });
  const u = await prisma.venueUnavailability.create({ data: { venueId, courtId, startsAt, endsAt, reason: reason.trim(), createdById: actor.id } });
  const affected = await prisma.match.findMany({ where: { status: { in: ["SCHEDULED"] }, bye: false, scheduledAt: { gte: new Date(startsAt.getTime() - 8 * 3600_000), lt: endsAt }, court: courtId ? { id: courtId } : { venueId } }, include: { event: { select: { name: true, periods: true, periodMinutes: true } } } });
  const hit = affected.filter((m) => m.scheduledAt!.getTime() + plannedMinutes(m) * 60_000 > startsAt.getTime());
  await audit({ actor, action: "VENUE_CHANGED", entityType: "Venue", entityId: venueId, summary: `${courtId ? v.courts.find((c) => c.id === courtId)!.name : v.name} unavailable ${formatIst(startsAt)} – ${formatIst(endsAt)}: ${reason.trim()}${hit.length ? ` (${hit.length} fixture(s) in this window need moving)` : ""}`, ip });
  return { id: u.id, affected: hit.map((m) => ({ id: m.id, label: `${m.event.name} match ${m.matchNumber}`, at: formatIst(m.scheduledAt) })) };
}

export async function removeUnavailability(id: string, actor: StaffActor, ip: string | null) {
  const u = await prisma.venueUnavailability.findUnique({ where: { id }, include: { venue: true } });
  if (!u) throw new ApiError(404, "Not found");
  await prisma.venueUnavailability.delete({ where: { id } });
  await audit({ actor, action: "VENUE_CHANGED", entityType: "Venue", entityId: u.venueId, summary: `Unavailability removed at ${u.venue.name}: ${formatIst(u.startsAt)} – ${formatIst(u.endsAt)} (${u.reason})`, ip });
}

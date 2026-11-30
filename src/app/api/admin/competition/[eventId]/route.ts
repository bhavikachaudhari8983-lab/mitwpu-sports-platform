import { z } from "zod";
import { route, ok, parseJson, clientIp, ApiError } from "@/lib/api";
import { requireStaffApi, staffActor } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { audit } from "@/lib/audit";
import { FORMATS } from "@/lib/constants";
import { TIE_BREAKERS, finaliseResults, generateFixtures, generateKnockoutStage, generateNextSwissRound, recordResult, reopenResults } from "@/lib/competition";
import { addMember, createTeam, deleteTeam, removeMember, setCaptain, setLocked } from "@/lib/teams";
import { issueForEvent } from "@/lib/certificates";
import { MATCH_DUTIES, scheduleMatch, setMatchStatus, setOfficial } from "@/lib/match-management";
import { parseIstLocal } from "@/lib/tournaments";
import { requirePermission, type Permission } from "@/lib/permissions";
import { validateRuleOverrides } from "@/lib/sport-rules";
import { decideReplacement, decideTeam } from "@/lib/team-registration";

const n = (min: number, max: number) => z.coerce.number().int().min(min).max(max);
const score = n(0, 999);
const schema = z.union([
  z.object({
    op: z.literal("format"),
    format: z.enum(FORMATS),
    periods: n(1, 10).nullable(),
    periodMinutes: n(1, 240).nullable(),
    shootout: z.boolean(),
    pointsWin: n(0, 10),
    pointsDraw: n(0, 10),
    rosterMin: n(1, 50).nullable(),
    rosterMax: n(1, 60).nullable(),
    // Sport rule overrides (JSON object), tie-breakers, seeding and format details. Optional: older forms omit them.
    rules: z.string().max(2000).nullable().optional(),
    tieBreakers: z.string().max(200).nullable().optional(),
    seeding: z.enum(["RANDOM", "SEEDED", "MANUAL"]).optional(),
    groupCount: n(1, 16).nullable().optional(),
    qualifiersPerGroup: n(1, 8).nullable().optional(),
    swissRounds: n(1, 20).nullable().optional(),
    substitutesMax: n(0, 30).nullable().optional(),
    breakMinutes: n(0, 240).nullable().optional(),
  }).refine((v) => v.rosterMin == null || v.rosterMax == null || v.rosterMin <= v.rosterMax, { message: "Must be at least the minimum", path: ["rosterMax"] }),
  z.object({ op: z.literal("team-create"), name: z.string().trim().min(2, "Too short").max(60), shortName: z.string().trim().min(2, "2–5 letters").max(5, "2–5 letters"), schoolId: z.string().nullable(), collegeName: z.string().trim().max(120).nullable() }),
  z.object({ op: z.literal("team-delete"), teamId: z.string() }),
  z.object({ op: z.literal("member-add"), teamId: z.string(), studentId: z.string().min(1, "Choose a player") }),
  z.object({ op: z.literal("member-remove"), teamId: z.string(), studentId: z.string() }),
  z.object({ op: z.literal("captain"), teamId: z.string(), studentId: z.string() }),
  z.object({ op: z.literal("lock"), teamId: z.string(), locked: z.boolean() }),
  z.object({ op: z.literal("generate") }),
  z.object({ op: z.literal("knockout-stage") }),
  z.object({ op: z.literal("team-decide"), teamId: z.string().min(1), to: z.enum(["APPROVED", "REJECTED", "WAITLISTED", "WITHDRAWN", "DISQUALIFIED"]), reason: z.string().max(500).nullish() }),
  z.object({ op: z.literal("replacement-decide"), requestId: z.string().min(1), approve: z.boolean(), note: z.string().max(500) }),
  z.object({ op: z.literal("swiss-next") }),
  z.object({ op: z.literal("seed"), teamId: z.string().nullable(), registrationId: z.string().nullable(), seed: n(1, 999).nullable() }),
  z.object({ op: z.literal("result"), matchId: z.string(), version: z.string().min(10, "Refresh the page and try again"), homeScore: score, awayScore: score, homeTiebreak: score.nullable().optional(), awayTiebreak: score.nullable().optional(), walkover: z.enum(["HOME", "AWAY"]).nullable().optional() }),
  z.object({
    op: z.literal("finalise"),
    placings: z.array(z.object({ division: z.string().nullable(), position: n(1, 50), teamId: z.string().nullable(), studentId: z.string().nullable(), mark: z.string().trim().max(30).nullable().optional() })).min(1, "Enter at least the winner").max(200),
  }),
  z.object({ op: z.literal("reopen") }),
  z.object({ op: z.literal("certificates") }),
  z.object({
    op: z.literal("schedule"),
    matchId: z.string().min(1),
    version: z.string().min(10, "Refresh the page and try again"),
    reason: z.string().trim().max(300).optional(), // kept in the match's schedule history
    scheduledAt: z.union([z.literal(""), z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "Enter a date and time")]),
    courtId: z.string(),
    durationMin: z.union([z.literal(""), n(5, 600)]),
  }),
  z.object({ op: z.literal("match-status"), matchId: z.string().min(1), to: z.enum(["POSTPONED", "CANCELLED", "SCHEDULED"]), reason: z.string().trim().max(300) }),
  z.object({ op: z.literal("official"), matchId: z.string().min(1), duty: z.enum(MATCH_DUTIES), staffId: z.string().nullable() }),
]);

/** Every match action must target a match of the event in the URL. */
async function assertMatchInEvent(matchId: string, eventId: string) {
  const m = await prisma.match.findUnique({ where: { id: matchId }, select: { eventId: true } });
  if (!m || m.eventId !== eventId) throw new ApiError(404, "Match not found in this event");
}

export const POST = route<{ params: Promise<{ eventId: string }> }>(async (req, { params }) => {
  const { eventId } = await params;
  // Global admins, or staff holding the needed role in this event's tournament (checked per operation below).
  const staff = await requireStaffApi(["ADMIN", "OFFICIAL", "MEDICAL", "COACH"]);
  const evRow = await prisma.event.findUnique({ where: { id: eventId }, select: { tournamentId: true } });
  if (!evRow) throw new ApiError(404, "Event not found");
  const scope = { tournamentId: evRow.tournamentId };
  const actor = { ...staffActor(staff), type: "STAFF" as const, id: staff.id, name: staff.name, role: staff.role };
  const ip = clientIp(req);
  const input = await parseJson(req, schema);
  const needed: Permission = input.op === "certificates" ? "certificates.issue" : input.op === "schedule" || input.op === "match-status" ? "schedule.manage" : "fixtures.manage";
  await requirePermission(staff, needed, scope);
  switch (input.op) {
    case "format": {
      const ev = await prisma.event.findUnique({ where: { id: eventId }, include: { sport: true } });
      if (!ev) throw new ApiError(404, "Event not found");
      if (ev.format && ev.format !== input.format && (await prisma.match.count({ where: { eventId, status: { in: ["LIVE", "COMPLETED"] }, bye: false } }))) {
        throw new ApiError(409, "Matches have been played, so the format can't change.");
      }
      const { op: _op, ...data } = input;
      if (data.rules) {
        let o: unknown;
        try { o = JSON.parse(data.rules); } catch { throw new ApiError(400, "Sport rules must be valid JSON, e.g. {\"pointsPerSet\": 15}", { rules: "Invalid JSON" }); }
        if (!o || typeof o !== "object" || Array.isArray(o)) throw new ApiError(400, "Sport rules must be an object.", { rules: "Must be an object" });
        const err = validateRuleOverrides(o as Record<string, unknown>);
        if (err) throw new ApiError(400, err, { rules: err });
      }
      if (data.tieBreakers) {
        const bad = data.tieBreakers.split(",").map((t) => t.trim()).filter((t) => t && !(TIE_BREAKERS as readonly string[]).includes(t));
        if (bad.length) throw new ApiError(400, `Unknown tie-breaker: ${bad.join(", ")}`, { tieBreakers: "Unknown" });
      }
      await prisma.event.update({ where: { id: eventId }, data: { ...data, rules: data.rules || null, tieBreakers: data.tieBreakers || null } });
      await audit({ actor, action: "COMPETITION_CHANGED", entityType: "Event", entityId: eventId, summary: `Format for ${ev.name}: ${input.format.toLowerCase()}${input.periods ? `, ${input.periods} × ${input.periodMinutes} min` : ""}${input.shootout ? ", shoot-out on" : ""}`, ip });
      break;
    }
    case "team-create":
      return ok({ team: await createTeam({ eventId, name: input.name, shortName: input.shortName, schoolId: input.schoolId, collegeName: input.collegeName }, actor, ip) });
    case "team-delete":
      await deleteTeam(input.teamId, actor, ip);
      break;
    case "member-add":
      await addMember(input.teamId, input.studentId, actor, ip);
      break;
    case "member-remove":
      await removeMember(input.teamId, input.studentId, actor, ip);
      break;
    case "captain":
      await setCaptain(input.teamId, input.studentId, actor, ip);
      break;
    case "lock":
      await setLocked(input.teamId, input.locked, actor, ip);
      break;
    case "generate":
      return ok({ matches: await generateFixtures(eventId, actor, ip) });
    case "knockout-stage":
      await generateKnockoutStage(eventId, actor, ip);
      break;
    case "team-decide": {
      const t = await prisma.team.findUnique({ where: { id: input.teamId }, select: { eventId: true } });
      if (!t || t.eventId !== eventId) throw new ApiError(404, "Team not found in this event");
      await decideTeam(input.teamId, input.to, input.reason ?? null, actor, ip);
      break;
    }
    case "replacement-decide": {
      const r = await prisma.replacementRequest.findUnique({ where: { id: input.requestId }, select: { team: { select: { eventId: true } } } });
      if (!r || r.team.eventId !== eventId) throw new ApiError(404, "Request not found in this event");
      await decideReplacement(input.requestId, input.approve, input.note, actor, ip);
      break;
    }
    case "swiss-next":
      await generateNextSwissRound(eventId, actor, ip);
      break;
    case "seed": {
      if (input.teamId) {
        const t = await prisma.team.findUnique({ where: { id: input.teamId } });
        if (!t || t.eventId !== eventId) throw new ApiError(404, "Team not found in this event");
        await prisma.team.update({ where: { id: t.id }, data: { seed: input.seed } });
      } else if (input.registrationId) {
        const r = await prisma.registration.findUnique({ where: { id: input.registrationId } });
        if (!r || r.eventId !== eventId) throw new ApiError(404, "Entry not found in this event");
        await prisma.registration.update({ where: { id: r.id }, data: { seed: input.seed } });
      } else throw new ApiError(400, "Choose a team or entry");
      await audit({ actor, action: "COMPETITION_CHANGED", entityType: "Event", entityId: eventId, summary: `Seed set to ${input.seed ?? "none"}`, after: { teamId: input.teamId, registrationId: input.registrationId, seed: input.seed }, ip });
      break;
    }
    case "result":
      await assertMatchInEvent(input.matchId, eventId);
      await recordResult(input.matchId, input, actor, ip, { expectVersion: input.version });
      break;
    case "schedule":
      await assertMatchInEvent(input.matchId, eventId);
      await scheduleMatch(input.matchId, { scheduledAt: parseIstLocal(input.scheduledAt || null), courtId: input.courtId || null, durationMin: input.durationMin === "" ? null : input.durationMin, version: input.version, reason: input.reason ?? null }, actor, ip);
      break;
    case "match-status":
      await assertMatchInEvent(input.matchId, eventId);
      await setMatchStatus(input.matchId, input.to, input.reason, actor, ip);
      break;
    case "official":
      await assertMatchInEvent(input.matchId, eventId);
      await setOfficial(input.matchId, input.duty, input.staffId, actor, ip);
      break;
    case "finalise":
      await finaliseResults(eventId, input.placings, actor, ip);
      break;
    case "reopen":
      await reopenResults(eventId, actor, ip);
      break;
    case "certificates":
      return ok({ issued: await issueForEvent(eventId, actor, ip) });
  }
  return ok({ ok: true });
});

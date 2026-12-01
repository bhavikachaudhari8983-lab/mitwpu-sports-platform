import { z } from "zod";
import { route, ok, parseJson, clientIp, ApiError } from "@/lib/api";
import { requireAnyStaffApi } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { audit } from "@/lib/audit";
import { can, myTournamentIds, requirePermission, type Permission } from "@/lib/permissions";
import { parseIstLocal } from "@/lib/tournaments";
import { generateKnockoutStage, generateNextSwissRound } from "@/lib/competition";
import { unresolvedTies } from "@/lib/draws";
import { DRAW_METHODS, approveDraw, createDraw, editDraft, formatOptionsSchema, lockDraw, overrideReadiness, publishDraw, revokeOverride, unlockDraw } from "@/lib/draws";
import { autoSchedule, replaceEntrant, scheduleHeat, setFixtureNotes } from "@/lib/fixture-scheduling";
import { fixtureRows, fixturesCsv, type FixtureFilters } from "@/lib/fixture-views";
import { matchOpsSchema } from "@/lib/match-config";

const id = z.string().min(1);
const reason = z.string().trim().max(500);
const local = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "Enter a date and time");
/** Form values → match-operation rules: numbers from text, empty fields dropped, duty lists per sport. */
function cleanMatchOps(raw: unknown) {
  if (!raw || typeof raw !== "object") return raw;
  const out: Record<string, unknown> = {}; const roles: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (v === null || v === "" || v === undefined) continue;
    if (k.startsWith("roles_")) { if (Array.isArray(v) && v.length) roles[k.slice(6)] = v; continue; }
    out[k] = ["checkInOpensMinutes", "disputeWindowMinutes"].includes(k) && typeof v === "string" ? Number(v) : v;
  }
  if (Object.keys(roles).length) out.officialRoles = roles;
  return out;
}
/** Form values → format options: drops empty fields, splits "A, B, C" group names and "Final = Grand Final; …" round names. */
function cleanOptions(raw: unknown) {
  if (!raw || typeof raw !== "object") return raw;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (v === null || v === "" || v === undefined || v === false) continue;
    if (k === "groupNames" && typeof v === "string") out[k] = v.split(",").map((x) => x.trim()).filter(Boolean);
    else if (k === "roundNames" && typeof v === "string") out[k] = Object.fromEntries(v.split(/[;\n]/).map((x) => x.split("=").map((y) => y.trim())).filter((p) => p.length === 2 && p[0] && p[1]));
    else if (["encounters", "bestThirdPlaces", "laneCount"].includes(k) && typeof v === "string") out[k] = Number(v);
    else out[k] = v;
  }
  return out;
}
const schema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("match-ops"), eventId: z.string().optional(), config: z.preprocess(cleanMatchOps, matchOpsSchema) }),
  z.object({ op: z.literal("format-options"), eventId: id, options: z.preprocess(cleanOptions, formatOptionsSchema) }),
  z.object({ op: z.literal("override"), eventId: id, entrantKey: z.string().regex(/^[ts]:.+$/), reason }),
  z.object({ op: z.literal("override-revoke"), eventId: id, overrideId: id, reason }),
  z.object({ op: z.literal("seed"), eventId: id, entrantKey: z.string().regex(/^[ts]:.+$/), seed: z.number().int().min(1).max(999).nullable() }),
  z.object({ op: z.literal("draw-create"), eventId: id, method: z.enum(DRAW_METHODS), rngSeed: z.string().trim().max(64).nullish(), reason: reason.nullish(), order: z.array(z.string()).max(512).nullish() }),
  z.object({ op: z.literal("draw-move"), eventId: id, drawId: id, entrantKey: z.string(), group: z.string().min(1).max(20), reason: reason.nullish() }),
  z.object({ op: z.literal("draw-position"), eventId: id, drawId: id, entrantKey: z.string(), position: z.coerce.number().int().min(1).max(512), reason: reason.nullish() }),
  z.object({ op: z.literal("draw-order"), eventId: id, drawId: id, order: z.array(z.string()).min(2).max(512), reason: reason.nullish() }),
  z.object({ op: z.literal("draw-approve"), eventId: id, drawId: id }),
  z.object({ op: z.literal("draw-lock"), eventId: id, drawId: id }),
  z.object({ op: z.literal("draw-unlock"), eventId: id, drawId: id, reason }),
  z.object({ op: z.literal("draw-publish"), eventId: id, drawId: id }),
  z.object({ op: z.literal("knockout-stage"), eventId: id, firsts: z.record(z.string(), z.string().nullable()).nullish(), reason: reason.nullish() }),
  z.object({ op: z.literal("swiss-next"), eventId: id }),
  z.object({ op: z.literal("auto-schedule"), eventId: id, courtIds: z.array(id).min(1, "Choose at least one court").max(40), from: local, to: z.union([z.literal(""), local]), dayStart: z.string().regex(/^\d{2}:\d{2}$/), dayEnd: z.string().regex(/^\d{2}:\d{2}$/), gapMinutes: z.coerce.number().int().min(0).max(120) }),
  z.object({ op: z.literal("replace-entrant"), eventId: id, matchId: id, side: z.enum(["HOME", "AWAY"]), entrantKey: z.string().regex(/^[ts]:.+$/).nullable(), reason }),
  z.object({ op: z.literal("notes"), eventId: id, matchId: id, notes: z.string().max(1000).nullable() }),
  z.object({ op: z.literal("heat-schedule"), eventId: id, heatId: id, scheduledAt: z.union([z.literal(""), local]), courtId: z.string() }),
]);
type Input = z.infer<typeof schema>;

const NEEDS: Record<Input["op"], Permission> = {
  "match-ops": "tournament_settings.update", "format-options": "fixtures.manage", override: "fixtures.override", "override-revoke": "fixtures.override", seed: "fixtures.manage",
  "draw-create": "fixtures.manage", "draw-move": "fixtures.manage", "draw-position": "fixtures.manage", "draw-order": "fixtures.manage",
  "draw-approve": "fixtures.approve", "draw-lock": "fixtures.approve", "draw-unlock": "fixtures.approve", "draw-publish": "fixtures.publish",
  "knockout-stage": "fixtures.manage", "swiss-next": "fixtures.manage", "auto-schedule": "schedule.manage",
  "replace-entrant": "fixtures.manage", notes: "fixtures.manage", "heat-schedule": "schedule.manage",
};

/** Staff with no role in this tournament get 404 (they shouldn't learn it exists); others are checked per permission. */
async function staffFor(tournamentId: string) {
  const staff = await requireAnyStaffApi();
  const t = await prisma.tournament.findUnique({ where: { id: tournamentId }, select: { id: true } });
  const mine = await myTournamentIds(staff);
  if (!t || (mine !== "ALL" && !mine.includes(tournamentId))) throw new ApiError(404, "Tournament not found");
  return staff;
}

/** Fixtures of the tournament (JSON), or a CSV export with ?export=csv. Needs fixtures.view (drafts included). */
export const GET = route<{ params: Promise<{ id: string }> }>(async (req, { params }) => {
  const { id: tournamentId } = await params;
  const staff = await staffFor(tournamentId);
  await requirePermission(staff, "fixtures.view", { tournamentId });
  const u = new URL(req.url).searchParams;
  const f: FixtureFilters = { eventId: u.get("event") || undefined, status: u.get("status") || undefined, date: u.get("date") || undefined, venueId: u.get("venue") || undefined, entrant: u.get("entrant") || undefined, round: u.get("round") || undefined, group: u.get("group") || undefined, q: u.get("q") || undefined, published: (u.get("published") as "yes" | "no" | null) || undefined };
  const rows = await fixtureRows(tournamentId, f, { kind: "STAFF_ALL" });
  if (u.get("export") === "csv") {
    await audit({ actor: { type: "STAFF", id: staff.id, name: staff.name, role: staff.role }, action: "DATA_EXPORTED", entityType: "Tournament", entityId: tournamentId, summary: `Fixtures exported (${rows.filter((r) => !r.bye).length} rows, CSV)`, ip: clientIp(req) });
    return new Response(fixturesCsv(rows, true), { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="fixtures-${tournamentId}.csv"`, "Cache-Control": "private, no-store" } });
  }
  return ok({ fixtures: rows });
});

export const POST = route<{ params: Promise<{ id: string }> }>(async (req, { params }) => {
  const { id: tournamentId } = await params;
  const staff = await staffFor(tournamentId);
  const input = await parseJson(req, schema);
  const scope = { tournamentId };
  await requirePermission(staff, NEEDS[input.op], scope);
  if (input.op === "match-ops") {
    const before = await prisma.tournamentSettings.findUnique({ where: { tournamentId }, select: { matchOps: true } });
    const json = JSON.stringify(input.config);
    await prisma.tournamentSettings.upsert({ where: { tournamentId }, create: { tournamentId, matchOps: json }, update: { matchOps: json } });
    await audit({ actor: { type: "STAFF", id: staff.id, name: staff.name, role: staff.role }, action: "COMPETITION_CHANGED", entityType: "Tournament", entityId: tournamentId, summary: "Match-day rules updated (approval, devices, team sheets, officials, protests)", before: { matchOps: before?.matchOps ?? "{}" }, after: { matchOps: json }, ip: clientIp(req) });
    return ok({ ok: true });
  }
  const ev = await prisma.event.findUnique({ where: { id: input.eventId ?? "" }, include: { sport: true } });
  if (!ev || ev.tournamentId !== tournamentId) throw new ApiError(404, "Event not found in this tournament");
  const actor = { type: "STAFF" as const, id: staff.id, name: staff.name, role: staff.role };
  const ip = clientIp(req);
  const matchInEvent = async (matchId: string) => {
    const m = await prisma.match.findUnique({ where: { id: matchId }, select: { eventId: true } });
    if (!m || m.eventId !== ev.id) throw new ApiError(404, "Match not found in this event");
  };
  switch (input.op) {
    case "format-options": {
      const json = JSON.stringify(input.options);
      const o = input.options, f = ev.format;
      const bad: Record<string, string> = {};
      if (o.thirdPlaceMatch && !["KNOCKOUT", "GROUPS_KNOCKOUT"].includes(f ?? "")) bad.thirdPlaceMatch = "A third-place match only applies to knockout formats.";
      if (o.encounters && o.encounters > 1 && !["LEAGUE", "GROUPS_KNOCKOUT"].includes(f ?? "")) bad.encounters = "Repeat encounters only apply to round robin, league and group stages.";
      if (o.laneCount && f !== "RACE") bad.laneCount = "Lanes only apply to ranked-results events (heats).";
      if ((o.bestThirdPlaces || o.groupNames || o.allowUnequalGroups) && f !== "GROUPS_KNOCKOUT") bad.bestThirdPlaces = "Group options only apply to groups-then-knockout.";
      if (o.groupNames && ev.groupCount && o.groupNames.length !== ev.groupCount) bad.groupNames = `Give exactly ${ev.groupCount} group names.`;
      if (o.groupNames && new Set(o.groupNames).size !== o.groupNames.length) bad.groupNames = "Group names must be different.";
      if (Object.keys(bad).length) throw new ApiError(400, Object.values(bad).join(" "), bad);
      if (await prisma.match.count({ where: { eventId: ev.id, bye: false, status: { in: ["LIVE", "COMPLETED", "WALKOVER"] } } })) throw new ApiError(409, "Matches have been played, so the format options can't change.");
      await prisma.event.update({ where: { id: ev.id }, data: { formatOptions: json === "{}" ? null : json } });
      await audit({ actor, action: "COMPETITION_CHANGED", entityType: "Event", entityId: ev.id, summary: `Format options for ${ev.name} updated (applies to the next draw)`, before: { formatOptions: ev.formatOptions }, after: { formatOptions: json }, ip });
      break;
    }
    case "override":
      await overrideReadiness(ev.id, input.entrantKey, input.reason, actor, ip);
      break;
    case "override-revoke":
      await revokeOverride(ev.id, input.overrideId, input.reason, actor, ip);
      break;
    case "seed": {
      const [k, eid] = input.entrantKey.split(":");
      let before: number | null = null, name = "";
      if (k === "t") {
        const t = await prisma.team.findUnique({ where: { id: eid } });
        if (!t || t.eventId !== ev.id) throw new ApiError(404, "Team not found in this event");
        before = t.seed; name = t.name;
        await prisma.team.update({ where: { id: t.id }, data: { seed: input.seed } });
      } else {
        const r = await prisma.registration.findFirst({ where: { eventId: ev.id, studentId: eid }, include: { student: { select: { fullName: true } } } });
        if (!r) throw new ApiError(404, "Entry not found in this event");
        before = r.seed; name = r.student.fullName ?? "athlete";
        await prisma.registration.update({ where: { id: r.id }, data: { seed: input.seed } });
      }
      await audit({ actor, action: "COMPETITION_CHANGED", entityType: "Event", entityId: ev.id, summary: `Seed for ${name} (${ev.name}): ${before ?? "none"} → ${input.seed ?? "none"} (applies to the next draw)`, before: { seed: before }, after: { entrantKey: input.entrantKey, seed: input.seed }, ip });
      break;
    }
    case "draw-create": {
      const r = await createDraw(ev.id, { method: input.method, rngSeed: input.rngSeed ?? null, reason: input.reason ?? null, order: input.order ?? null }, actor, ip, { canApprove: await can(staff, "fixtures.approve", scope) });
      return ok({ drawId: r.draw.id, version: r.draw.version, matches: r.matches, heats: r.heats, excluded: r.excluded, notes: r.notes });
    }
    case "draw-move":
      await editDraft(input.drawId, { move: { key: input.entrantKey, group: input.group } }, input.reason ?? null, actor, ip, ev.id);
      break;
    case "draw-position": {
      const d = await prisma.draw.findUnique({ where: { id: input.drawId } });
      if (!d || d.eventId !== ev.id) throw new ApiError(404, "Draw not found in this event");
      const keys = (JSON.parse(d.entrants) as Array<{ key: string }>).map((e) => e.key);
      if (!keys.includes(input.entrantKey)) throw new ApiError(404, "Entrant not in this draw");
      const rest = keys.filter((k) => k !== input.entrantKey);
      rest.splice(Math.min(input.position, keys.length) - 1, 0, input.entrantKey);
      await editDraft(input.drawId, { order: rest }, input.reason ?? null, actor, ip, ev.id);
      break;
    }
    case "draw-order":
      await editDraft(input.drawId, { order: input.order }, input.reason ?? null, actor, ip, ev.id);
      break;
    case "draw-approve":
      await approveDraw(input.drawId, actor, ip, ev.id);
      break;
    case "draw-lock":
      await lockDraw(input.drawId, actor, ip, ev.id);
      break;
    case "draw-unlock":
      await unlockDraw(input.drawId, input.reason, actor, ip, ev.id);
      break;
    case "draw-publish":
      return ok(await publishDraw(input.drawId, actor, ip, ev.id));
    case "knockout-stage": {
      // Tie decisions come as firsts.t0, firsts.t1… in the order the page listed the unresolved ties.
      let tieOrder: Record<string, string[]> | undefined;
      const picks = Object.entries(input.firsts ?? {}).filter((e): e is [string, string] => !!e[1]);
      if (picks.length) {
        const ties = await unresolvedTies(ev.id);
        tieOrder = {};
        for (const [k, first] of picks) {
          const tie = ties[Number(k.replace(/^t/, ""))];
          if (!tie || !tie.entrants.some((e) => e.key === first)) throw new ApiError(409, "The ties have changed. Refresh the page.");
          tieOrder[tie.id] = [first, ...tie.entrants.map((e) => e.key).filter((x) => x !== first)];
        }
      }
      await generateKnockoutStage(ev.id, actor, ip, { tieOrder, reason: input.reason ?? null });
      break;
    }
    case "swiss-next":
      await generateNextSwissRound(ev.id, actor, ip);
      break;
    case "auto-schedule": {
      for (const c of input.courtIds) if (!(await prisma.court.findUnique({ where: { id: c } }))) throw new ApiError(400, "Unknown court", { courtIds: "Unknown court" });
      const report = await autoSchedule(ev.id, { courtIds: input.courtIds, from: parseIstLocal(input.from)!, to: parseIstLocal(input.to || null), dayStart: input.dayStart, dayEnd: input.dayEnd, gapMinutes: input.gapMinutes }, actor, ip);
      return ok({ report });
    }
    case "replace-entrant":
      await matchInEvent(input.matchId);
      await replaceEntrant(input.matchId, input.side, input.entrantKey, input.reason, actor, ip);
      break;
    case "notes":
      await matchInEvent(input.matchId);
      await setFixtureNotes(input.matchId, input.notes, actor, ip);
      break;
    case "heat-schedule": {
      const h = await prisma.heat.findUnique({ where: { id: input.heatId }, select: { eventId: true } });
      if (!h || h.eventId !== ev.id) throw new ApiError(404, "Heat not found in this event");
      await scheduleHeat(input.heatId, parseIstLocal(input.scheduledAt || null), input.courtId || null, actor, ip);
      break;
    }
  }
  return ok({ ok: true });
});


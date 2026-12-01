import { z } from "zod";
import { route, ok, parseJson, clientIp, ApiError } from "@/lib/api";
import { applyVenueUpload, venueKeyActor, type VenueUpload } from "@/lib/venue";
import { rateLimit } from "@/lib/rate-limit";

const s = z.string().max(5000);
const schema = z.object({
  tournamentId: z.string().min(1).max(64),
  matches: z.array(z.object({
    id: z.string().max(64), status: z.string().max(20), resultStatus: z.string().max(30),
    homeScore: z.number().int().nullable(), awayScore: z.number().int().nullable(), homeTiebreak: z.number().int().nullable(), awayTiebreak: z.number().int().nullable(),
    winner: z.string().max(10).nullable(), refereeNotes: s.nullable(),
    events: z.array(z.object({ clientId: z.string().max(64), kind: z.string().max(20), side: z.string().max(10), delta: z.number().int(), note: s.nullable(), period: z.string().max(20).nullable(), deviceId: z.string().max(64).nullable(), seq: z.number().int().nullable(), reversesId: z.string().max(64).nullable(), byId: z.string().max(64), byName: z.string().max(120), at: z.string().max(40), studentId: z.string().max(64).nullish(), clockMs: z.number().int().nullish(), reason: s.nullish(), source: z.string().max(20).optional() })).max(5000),
    substitutions: z.array(z.object({ clientEventId: z.string().max(64), teamId: z.string().max(64), outStudentId: z.string().max(64), inStudentId: z.string().max(64), period: z.string().max(20).nullable(), clockMs: z.number().int().nullable(), kind: z.string().max(20), reason: s.nullable(), recordedByName: z.string().max(160), reversedAt: z.string().max(40).nullable() })).max(500).optional(),
    incidents: z.array(z.object({ id: z.string().max(64), clientEventId: z.string().max(64).nullable(), type: z.string().max(30), side: z.string().max(10).nullable(), teamId: z.string().max(64).nullable(), studentId: z.string().max(64).nullable(), period: z.string().max(20).nullable(), clockMs: z.number().int().nullable(), description: s, sensitive: z.boolean(), recordedByName: z.string().max(160), reviewStatus: z.string().max(20), resolution: s.nullable(), createdAt: z.string().max(40) })).max(500).optional(),
    disputes: z.array(z.object({ id: z.string().max(64), raisedBy: z.string().max(120), reason: s, status: z.string().max(20), resolution: s.nullable(), createdAt: z.string().max(40) })).max(100),
    attendance: z.array(z.object({ id: z.string().max(64), subjectType: z.string().max(20), subjectId: z.string().max(64), status: z.string().max(20), method: z.string().max(10), notes: s.nullable(), eligibilityRechecked: z.boolean(), equipmentOk: z.boolean().nullable(), checkedByName: z.string().max(120), createdAt: z.string().max(40) })).max(500),
  })).max(2000),
});

/** Upload from a venue laptop (offline venue mode). Authenticated by the tournament's venue key, not a session. */
export const POST = route(async (req) => {
  const ip = clientIp(req);
  const rl = rateLimit(`venue-push:${ip}`, 20, 60_000);
  if (!rl.ok) throw new ApiError(429, `Too many uploads. Try again in ${rl.retryAfterSec} s.`);
  const key = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? null;
  const input = (await parseJson(req, schema)) as VenueUpload;
  const actor = await venueKeyActor(key, input.tournamentId);
  return ok({ report: await applyVenueUpload(input, actor, ip) });
});

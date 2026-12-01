import { z } from "zod";
import { route, parseJson, ok, clientIp } from "@/lib/api";
import { requireStaffApi, staffActor } from "@/lib/rbac";
import { addCourt, createVenue, setCourtActive } from "@/lib/match-management";
import { VENUE_TYPES, addUnavailability, removeUnavailability, updateVenueDetails } from "@/lib/fixture-scheduling";
import { parseIstLocal } from "@/lib/tournaments";

const name = z.string().trim().min(2, "Enter a name").max(80, "Too long");
const schema = z.union([
  z.object({ op: z.literal("venue-create"), name, address: z.string().trim().max(200).nullable() }),
  z.object({ op: z.literal("court-add"), venueId: z.string().min(1), name }),
  z.object({ op: z.literal("court-active"), courtId: z.string().min(1), active: z.boolean() }),
  z.object({ op: z.literal("venue-details"), venueId: z.string().min(1), type: z.enum(VENUE_TYPES).nullable(), capacity: z.coerce.number().int().min(0).max(200000).nullable(), sportIds: z.array(z.string().min(1)).max(60).nullable(), opensAt: z.string().regex(/^\d{2}:\d{2}$/).nullable(), closesAt: z.string().regex(/^\d{2}:\d{2}$/).nullable() }),
  z.object({ op: z.literal("unavailable-add"), venueId: z.string().min(1), courtId: z.string().nullable(), startsAt: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "Enter a date and time"), endsAt: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "Enter a date and time"), reason: z.string().trim().min(3, "Give a reason").max(300) }),
  z.object({ op: z.literal("unavailable-remove"), id: z.string().min(1) }),
]);

/** Venues and courts (admins). Courts are where matches are scheduled. */
export const POST = route(async (req) => {
  const staff = await requireStaffApi(["ADMIN"]);
  const actor = staffActor(staff);
  const ip = clientIp(req);
  const input = await parseJson(req, schema);
  switch (input.op) {
    case "venue-create":
      return ok({ id: (await createVenue(input.name, input.address, actor, ip)).id }, { status: 201 });
    case "court-add":
      return ok({ id: (await addCourt(input.venueId, input.name, actor, ip)).id }, { status: 201 });
    case "court-active":
      await setCourtActive(input.courtId, input.active, actor, ip);
      break;
    case "venue-details":
      await updateVenueDetails(input.venueId, input, { type: "STAFF", id: staff.id, name: staff.name, role: staff.role }, ip);
      break;
    case "unavailable-add":
      return ok(await addUnavailability(input.venueId, input.courtId || null, parseIstLocal(input.startsAt)!, parseIstLocal(input.endsAt)!, input.reason, { type: "STAFF", id: staff.id, name: staff.name, role: staff.role }, ip), { status: 201 });
    case "unavailable-remove":
      await removeUnavailability(input.id, { type: "STAFF", id: staff.id, name: staff.name, role: staff.role }, ip);
      break;
  }
  return ok({ ok: true });
});

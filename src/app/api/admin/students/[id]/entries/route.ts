import { z } from "zod";
import { route, ok, parseJson, clientIp, ApiError } from "@/lib/api";
import { requireStaffApi, staffActor } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { audit } from "@/lib/audit";
import { can, requirePermission } from "@/lib/permissions";
import { ENTRY_STATUSES, setEntryStatus } from "@/lib/entries";
import { CHECK_ITEMS, DECISIONS, decide } from "@/lib/verification-checklist";

const schema = z.union([
  z.object({ op: z.literal("check"), item: z.enum(CHECK_ITEMS), status: z.enum(DECISIONS), notes: z.string().max(1000).nullish() }),
  z.object({ op: z.literal("entry-status"), registrationId: z.string().min(1), to: z.enum(ENTRY_STATUSES), reason: z.string().max(500).nullish() }),
  z.object({ op: z.literal("fee"), registrationId: z.string().min(1), paid: z.boolean() }),
]);

/** Verification checklist and per-entry decisions for one athlete. Permissions are checked per tournament of the entry. */
export const POST = route<{ params: Promise<{ id: string }> }>(async (req, { params }) => {
  const { id } = await params;
  const staff = await requireStaffApi(["ADMIN", "OFFICIAL", "MEDICAL", "COACH"]);
  const actor = { ...staffActor(staff), type: "STAFF" as const, id: staff.id, name: staff.name, role: staff.role };
  const ip = clientIp(req);
  const input = await parseJson(req, schema);
  // Tournaments this athlete is entered in: a tournament-scoped role in any of them is enough for the checklist.
  const tIds = [...new Set((await prisma.registration.findMany({ where: { studentId: id }, select: { event: { select: { tournamentId: true } } } })).map((r) => r.event.tournamentId))];
  const anyScope = async (perm: Parameters<typeof can>[1]) => {
    for (const t of tIds.length ? tIds : [null]) if (await can(staff, perm, { tournamentId: t })) return true;
    return false;
  };
  switch (input.op) {
    case "check": {
      if (!(await anyScope("participants.verify"))) throw new ApiError(403, "You do not have permission to do this.");
      await decide(id, input.item, input.status, input.notes ?? null, actor, { canOverride: await anyScope("participants.verify_override"), ip });
      break;
    }
    case "entry-status": {
      const r = await prisma.registration.findUnique({ where: { id: input.registrationId }, select: { studentId: true, event: { select: { tournamentId: true } } } });
      if (!r || r.studentId !== id) throw new ApiError(404, "Entry not found");
      await requirePermission(staff, "registrations.review", { tournamentId: r.event.tournamentId });
      await setEntryStatus(input.registrationId, input.to, input.reason ?? null, actor, ip);
      break;
    }
    case "fee": {
      const r = await prisma.registration.findUnique({ where: { id: input.registrationId }, include: { event: true } });
      if (!r || r.studentId !== id) throw new ApiError(404, "Entry not found");
      await requirePermission(staff, "registrations.review", { tournamentId: r.event.tournamentId });
      await prisma.registration.update({ where: { id: r.id }, data: { feePaid: input.paid } });
      await audit({ actor, action: "STATUS_CHANGED", studentId: id, entityType: "Registration", entityId: r.id, summary: `${r.event.name}: entry fee marked ${input.paid ? "paid" : "unpaid"}`, before: { feePaid: r.feePaid }, after: { feePaid: input.paid }, ip });
      break;
    }
  }
  return ok({ ok: true });
});

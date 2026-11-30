import { z } from "zod";
import { route, parseJson, ok, clientIp, ApiError } from "@/lib/api";
import { requireStaffApi, staffActor } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { audit } from "@/lib/audit";
import { TOURNAMENT_SCOPES, createTournament, deleteTournament, updateTournament } from "@/lib/tournaments";
import { LIFECYCLE_STATUSES, transitionTournament } from "@/lib/tournament-lifecycle";
import { CONFIG_FIELDS, updateTournamentConfig } from "@/lib/tournament-config";
import { assignRole, revokeRole } from "@/lib/role-assignments";
import { TOURNAMENT_ROLES, requirePermission } from "@/lib/permissions";

const dateOrNull = z.union([z.literal(""), z.null(), z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a valid date")]).transform((v) => v || null);
const dateTimeOrNull = z.union([z.literal(""), z.null(), z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "Enter a valid date and time")]).transform((v) => v || null);
const fields = {
  name: z.string().trim().min(3, "Enter a name").max(80, "Too long"),
  season: z.string().trim().regex(/^\d{4}-\d{2}$/, "Use the form 2027-28"),
  startDate: dateOrNull,
  endDate: dateOrNull,
  registrationOpensAt: dateTimeOrNull,
  registrationClosesAt: dateTimeOrNull,
  scope: z.enum(TOURNAMENT_SCOPES),
  hostInstitution: z.union([z.literal(""), z.null(), z.string().trim().max(120, "Too long")]).transform((v) => v || null),
};
const schema = z.union([
  z.object({ op: z.literal("create"), ...fields }),
  z.object({ op: z.literal("update"), id: z.string().min(1), ...fields }),
  z.object({ op: z.literal("delete"), id: z.string().min(1) }),
  // Lifecycle move: rules, role and reason are enforced in transitionTournament (server-side).
  z.object({ op: z.literal("move"), id: z.string().min(1), to: z.enum(LIFECYCLE_STATUSES), reason: z.string().trim().max(500).optional(), expectedFrom: z.string().optional() }),
  z.object({ op: z.literal("config"), id: z.string().min(1), config: z.record(z.enum(CONFIG_FIELDS), z.union([z.string().max(5000), z.number(), z.null()])) }),
  z.object({ op: z.literal("assign-staff"), id: z.string().min(1), staffId: z.string().min(1), role: z.enum(TOURNAMENT_ROLES), courtId: z.string().nullish(), expiresAt: dateOrNull.optional() }),
  z.object({ op: z.literal("remove-staff"), id: z.string().min(1), assignmentId: z.string().min(1), reason: z.string().trim().min(3, "Give a reason").max(500) }),
  z.object({ op: z.literal("assign"), eventId: z.string().min(1), tournamentId: z.string().min(1) }),
]);

/** Tournaments: create, edit, delete (only drafts with no events), move through the lifecycle, and move events between them. Admins and super admins. */
export const POST = route(async (req) => {
  // Any active staff account; each operation then checks its own permission, scoped to the tournament.
  const staff = await requireStaffApi(["ADMIN", "OFFICIAL", "MEDICAL", "COACH"]);
  const actor = staffActor(staff);
  const ip = clientIp(req);
  const input = await parseJson(req, schema);
  switch (input.op) {
    case "create": {
      await requirePermission(staff, "tournaments.create");
      const { op: _op, ...data } = input;
      const t = await createTournament(data, actor, ip);
      return ok({ id: t.id }, { status: 201 });
    }
    case "update": {
      await requirePermission(staff, "tournaments.update", { tournamentId: input.id });
      const { op: _op, id, ...data } = input;
      await updateTournament(id, data, actor, ip);
      break;
    }
    case "delete":
      await requirePermission(staff, "tournaments.create");
      await deleteTournament(input.id, actor, ip);
      break;
    case "config":
      await requirePermission(staff, "tournaments.update", { tournamentId: input.id });
      await updateTournamentConfig(input.id, input.config, actor, ip);
      break;
    case "assign-staff":
      await requirePermission(staff, "tournament_staff.assign", { tournamentId: input.id });
      await assignRole({ tournamentId: input.id, staffId: input.staffId, role: input.role, courtId: input.courtId ?? null, expiresAt: input.expiresAt ? new Date(`${input.expiresAt}T23:59:59+05:30`) : null }, actor as typeof actor & { type: "STAFF" }, ip);
      break;
    case "remove-staff":
      await requirePermission(staff, "tournament_staff.assign", { tournamentId: input.id });
      await revokeRole(input.assignmentId, input.reason, actor as typeof actor & { type: "STAFF" }, ip);
      break;
    case "move":
      // transitionTournament checks the permission each particular move needs (publish, cancel, archive…).
      await requirePermission(staff, "tournaments.view", { tournamentId: input.id });
      await transitionTournament(input.id, input.to, { reason: input.reason, expectedFrom: input.expectedFrom, actor, ip });
      break;
    case "assign": {
      await requirePermission(staff, "tournaments.update", { tournamentId: input.tournamentId });
      const [ev, t] = await Promise.all([
        prisma.event.findUnique({ where: { id: input.eventId }, include: { sport: true, tournament: true } }),
        prisma.tournament.findUnique({ where: { id: input.tournamentId } }),
      ]);
      if (!ev || !t) throw new ApiError(404, "Event or tournament not found");
      if (ev.tournamentId === t.id) break;
      await prisma.event.update({ where: { id: ev.id }, data: { tournamentId: t.id } });
      await audit({ actor, action: "TOURNAMENT_CHANGED", entityType: "Event", entityId: ev.id, summary: `${ev.sport.name} · ${ev.name} moved from ${ev.tournament?.name ?? "no tournament"} to ${t.name}`, ip });
      break;
    }
  }
  return ok({ ok: true });
});

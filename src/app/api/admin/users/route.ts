import { z } from "zod";
import { route, ok, parseJson, clientIp } from "@/lib/api";
import { requireStaffApi, staffActor } from "@/lib/rbac";
import { STAFF_ROLES } from "@/lib/constants";
import { ASSIGNABLE_ROLES } from "@/lib/permissions";
import { changeBaseRole, createResetLink, inviteStaff, resendInvite, revokeSessions, setParticipantStatus, setStaffInstitution, setStaffStatus } from "@/lib/accounts";
import { assignRole, revokeRole } from "@/lib/role-assignments";

const id = z.string().min(1).max(64);
const reason = z.string().trim().min(3, "Give a reason").max(500);
const schema = z.union([
  z.object({ op: z.literal("invite"), name: z.string().trim().min(2, "Too short").max(80), email: z.string().trim().toLowerCase().email("Enter a valid email").max(120), role: z.enum(STAFF_ROLES), phone: z.string().trim().max(20).optional(), sportId: z.string().optional(), institution: z.string().trim().max(150).optional() }),
  z.object({ op: z.literal("resend-invite"), id }),
  z.object({ op: z.literal("reset-link"), id }),
  z.object({ op: z.literal("status"), id, to: z.enum(["ACTIVE", "SUSPENDED", "DEACTIVATED"]), reason }),
  z.object({ op: z.literal("role"), id, role: z.enum(STAFF_ROLES), reason, sportId: z.string().optional(), institution: z.string().trim().max(150).optional() }),
  z.object({ op: z.literal("institution"), id, institutionId: z.string().min(1).max(64).nullable() }),
  z.object({ op: z.literal("revoke-sessions"), id }),
  z.object({ op: z.literal("participant-status"), id, to: z.enum(["ACTIVE", "SUSPENDED"]), reason }),
  z.object({ op: z.literal("assign"), id, tournamentId: id, role: z.enum(ASSIGNABLE_ROLES), courtId: z.string().nullish(), teamId: z.string().nullish(), expiresAt: z.union([z.literal(""), z.null(), z.string().regex(/^\d{4}-\d{2}-\d{2}$/)]).optional(), note: z.string().trim().max(300).optional() }),
  z.object({ op: z.literal("revoke"), assignmentId: id, reason }),
]);

/** Account and role management. Each operation re-checks its own permission and safeguards in the service layer. */
export const POST = route(async (req) => {
  const staff = await requireStaffApi(["ADMIN"]);
  const actor = { ...staffActor(staff), type: "STAFF" as const, id: staff.id, name: staff.name, role: staff.role };
  const ip = clientIp(req);
  const input = await parseJson(req, schema);
  switch (input.op) {
    case "institution":
      await setStaffInstitution(input.id, input.institutionId, actor, ip);
      return ok({ ok: true });
    case "invite": {
      const { user, link, expiresAt, emailed } = await inviteStaff(input, actor, ip);
      return ok({ id: user.id, link, expiresAt, emailed }, { status: 201 });
    }
    case "resend-invite":
      return ok(await resendInvite(input.id, actor, ip));
    case "reset-link":
      return ok(await createResetLink(input.id, actor, ip));
    case "status":
      await setStaffStatus(input.id, input.to, input.reason, actor, ip);
      break;
    case "role":
      await changeBaseRole(input.id, input.role, input.reason, { sportId: input.sportId, institution: input.institution }, actor, ip);
      break;
    case "revoke-sessions":
      await revokeSessions(input.id, actor, ip);
      break;
    case "participant-status":
      await setParticipantStatus(input.id, input.to, input.reason, actor, ip);
      break;
    case "assign": {
      const a = await assignRole({ staffId: input.id, tournamentId: input.tournamentId, role: input.role, courtId: input.courtId ?? null, teamId: input.teamId ?? null, expiresAt: input.expiresAt ? new Date(`${input.expiresAt}T23:59:59+05:30`) : null, note: input.note }, actor, ip);
      return ok({ id: a.id }, { status: 201 });
    }
    case "revoke":
      await revokeRole(input.assignmentId, input.reason, actor, ip);
      break;
  }
  return ok({ ok: true });
});

import { z } from "zod";
import { route, ok, parseJson, clientIp, ApiError } from "@/lib/api";
import { requireStaffApi, staffActor } from "@/lib/rbac";
import { can } from "@/lib/permissions";
import { assignRole, revokeRole } from "@/lib/role-assignments";
import { TOURNAMENT_ROLES } from "@/lib/permissions";
import { transitionTournament } from "@/lib/tournament-lifecycle";
import { deleteTournament } from "@/lib/tournaments";
import { CONFIG_FIELDS } from "@/lib/tournament-config";
import {
  DateConflictWarning, PAUSE_REASONS, TournamentDuplicateWarning, VISIBILITIES, addEvent, archiveTournament, assignReviewer, cancelTournament, changeDates, changeVenue,
  closeRegistration, completeTournament, confirmPostponedDates, correctClosedTournament, dateConflicts, decideApproval, openRegistration, pauseTournament, postponeTournament,
  reopenTournament, resumeFromPostponement, resumeTournament, saveConfig, saveWizardStep, setVisibility, submitForApproval,
} from "@/lib/tournament-workflows";
import { prisma } from "@/lib/prisma";

const id = z.string().min(1).max(64);
const day = z.union([z.literal(""), z.null(), z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date")]).transform((v) => v || null);
const local = z.union([z.literal(""), z.null(), z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "Use a date and time")]).transform((v) => v || null);
const reason = z.string().trim().max(1000);
const schema = z.union([
  z.object({ op: z.literal("wizard"), step: z.number().int().min(1).max(7), data: z.record(z.string(), z.unknown()), acknowledgeDuplicates: z.boolean().optional() }),
  z.object({ op: z.literal("config"), config: z.record(z.enum(CONFIG_FIELDS), z.union([z.string().max(5000), z.number(), z.null()])) }),
  z.object({ op: z.literal("add-event"), sportId: id, name: z.string().trim().max(80), gender: z.enum(["MALE", "FEMALE", "MIXED"]) }),
  z.object({ op: z.literal("assign-staff"), staffId: id, role: z.enum(TOURNAMENT_ROLES), courtId: z.string().nullish(), expiresAt: day.optional() }),
  z.object({ op: z.literal("revoke-staff"), assignmentId: id, reason }),
  z.object({ op: z.literal("submit"), note: reason.optional() }),
  z.object({ op: z.literal("assign-reviewer"), reviewerId: z.string().max(64).nullable() }),
  z.object({ op: z.literal("decide"), decision: z.enum(["APPROVED", "REJECTED", "CHANGES_REQUESTED"]), comments: reason.optional() }),
  z.object({ op: z.literal("publish") }),
  z.object({ op: z.literal("open-registration"), newDeadline: local.optional(), reason: reason.optional() }),
  z.object({ op: z.literal("close-registration"), reason: reason.optional() }),
  z.object({ op: z.literal("advance"), to: z.string().max(40), reason: reason.optional(), expectedFrom: z.string().optional() }),
  z.object({ op: z.literal("change-dates"), startDate: day.optional(), endDate: day.optional(), registrationOpensAt: local.optional(), registrationClosesAt: local.optional(), eventDates: z.record(z.string(), day).optional(), reason, acknowledgeConflicts: z.boolean().optional() }),
  z.object({ op: z.literal("postpone"), reason, newStartDate: day.optional(), newEndDate: day.optional(), newRegistrationClosesAt: local.optional(), venueAffected: z.boolean().optional(), registrationChanges: z.boolean().optional(), invitationsAffected: z.boolean().optional(), delegationsAffected: z.boolean().optional(), notes: reason.optional(), acknowledgeConflicts: z.boolean().optional() }),
  z.object({ op: z.literal("confirm-dates"), startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date"), endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date"), registrationClosesAt: local.optional(), reason, acknowledgeConflicts: z.boolean().optional() }),
  z.object({ op: z.literal("resume-postponed"), keepOriginalDates: z.boolean().optional(), notes: reason.optional() }),
  z.object({ op: z.literal("venue"), action: z.enum(["ADD", "REMOVE", "SET_PRIMARY", "DETAILS"]), venueId: id, details: z.string().trim().max(1000).nullish(), reason }),
  z.object({ op: z.literal("pause"), category: z.enum(PAUSE_REASONS), reason, notes: reason.optional(), impact: reason.optional() }),
  z.object({ op: z.literal("resume"), notes: reason.optional() }),
  z.object({ op: z.literal("cancel"), reason, notes: reason.optional(), withdrawInvitations: z.boolean().optional(), cancelDelegations: z.boolean().optional(), confirm: z.boolean() }),
  z.object({ op: z.literal("complete"), confirm: z.boolean(), notes: reason.optional(), overrideReason: reason.optional() }),
  z.object({ op: z.literal("archive"), confirm: z.boolean(), notes: reason.optional() }),
  z.object({ op: z.literal("reopen"), reason }),
  z.object({ op: z.literal("visibility"), visibility: z.enum(VISIBILITIES), reason: reason.optional() }),
  z.object({ op: z.literal("correct"), description: z.string().max(4000).nullish(), organisingCommittee: z.string().max(4000).nullish(), contactEmail: z.string().max(160).nullish(), contactPhone: z.string().max(30).nullish(), reason }),
  z.object({ op: z.literal("delete-draft") }),
]);

/** Date-change preview: ?start=YYYY-MM-DD&end=YYYY-MM-DD → conflicts (nothing changes). */
export const GET = route<{ params: Promise<{ id: string }> }>(async (req, { params }) => {
  const { id: tid } = await params;
  const staff = await requireStaffApi(["ADMIN", "OFFICIAL", "MEDICAL", "COACH"]);
  if (!(await can(staff, "tournaments.view", { tournamentId: tid }))) throw new ApiError(404, "Tournament not found.");
  const u = new URL(req.url);
  const t = await prisma.tournament.findUnique({ where: { id: tid }, select: { timezone: true } });
  if (!t) throw new ApiError(404, "Tournament not found.");
  return ok(await dateConflicts(tid, u.searchParams.get("start"), u.searchParams.get("end"), t.timezone));
});

/**
 * Lifecycle and settings of one tournament ("new" = create with step 1 of the wizard). Every operation checks its own
 * permission for THIS tournament inside the service; ids in the body are checked against it.
 */
export const POST = route<{ params: Promise<{ id: string }> }>(async (req, { params }) => {
  const { id: raw } = await params;
  const staff = await requireStaffApi(["ADMIN", "OFFICIAL", "MEDICAL", "COACH"]);
  const actor = { ...staffActor(staff), type: "STAFF" as const, id: staff.id, name: staff.name, role: staff.role };
  const ip = clientIp(req);
  const input = await parseJson(req, schema);
  const tid = raw === "new" ? null : raw;
  if (tid && !(await can(staff, "tournaments.view", { tournamentId: tid }))) throw new ApiError(404, "Tournament not found."); // no probing of other tournaments
  if (!tid && input.op !== "wizard") throw new ApiError(400, "Create the tournament first.");
  try {
    switch (input.op) {
      case "wizard":
        return ok({ id: await saveWizardStep(tid, input.step, input.data, { acknowledgeDuplicates: input.acknowledgeDuplicates }, actor, ip) }, { status: tid ? 200 : 201 });
      case "config": await saveConfig(tid!, input.config, actor, ip); break;
      case "add-event": return ok({ id: (await addEvent(tid!, input, actor, ip)).id }, { status: 201 });
      case "assign-staff":
        return ok({ id: (await assignRole({ tournamentId: tid!, staffId: input.staffId, role: input.role, courtId: input.courtId ?? null, expiresAt: input.expiresAt ? new Date(`${input.expiresAt}T23:59:59+05:30`) : null }, actor, ip)).id }, { status: 201 });
      case "revoke-staff": {
        const a = await prisma.roleAssignment.findUnique({ where: { id: input.assignmentId }, select: { tournamentId: true } });
        if (!a || a.tournamentId !== tid) throw new ApiError(404, "Assignment not found.");
        await revokeRole(input.assignmentId, input.reason, actor, ip);
        break;
      }
      case "submit": await submitForApproval(tid!, input.note ?? null, actor, ip); break;
      case "assign-reviewer": await assignReviewer(tid!, input.reviewerId, actor, ip); break;
      case "decide": await decideApproval(tid!, input.decision, input.comments ?? null, actor, ip); break;
      case "publish": await transitionTournament(tid!, "PUBLISHED", { actor, ip }); return ok({ notification: await (await import("@/lib/tournament-workflows")).notifyTournament(tid!, "PUBLISHED", "Tournament published", "The tournament is now published.", actor) });
      case "open-registration": return ok(await openRegistration(tid!, { newDeadline: input.newDeadline, reason: input.reason }, actor, ip));
      case "close-registration": await closeRegistration(tid!, input.reason ?? null, actor, ip); break;
      case "advance": await transitionTournament(tid!, input.to, { reason: input.reason, expectedFrom: input.expectedFrom, actor, ip }); break;
      case "change-dates": {
        const { op: _op, reason: r, acknowledgeConflicts, ...dates } = input;
        return ok(await changeDates(tid!, dates, r, { acknowledgeConflicts }, actor, ip));
      }
      case "postpone": {
        const { op: _op, ...rest } = input;
        return ok(await postponeTournament(tid!, rest, actor, ip));
      }
      case "confirm-dates": return ok(await confirmPostponedDates(tid!, { startDate: input.startDate, endDate: input.endDate, registrationClosesAt: input.registrationClosesAt }, input.reason, { acknowledgeConflicts: input.acknowledgeConflicts }, actor, ip));
      case "resume-postponed": await resumeFromPostponement(tid!, { keepOriginalDates: input.keepOriginalDates, notes: input.notes }, actor, ip); break;
      case "venue": return ok(await changeVenue(tid!, input, actor, ip));
      case "pause": return ok(await pauseTournament(tid!, input, actor, ip));
      case "resume": return ok(await resumeTournament(tid!, input.notes ?? null, actor, ip));
      case "cancel": return ok(await cancelTournament(tid!, input, actor, ip));
      case "complete": return ok(await completeTournament(tid!, input, actor, ip));
      case "archive": await archiveTournament(tid!, input, actor, ip); break;
      case "reopen": await reopenTournament(tid!, input.reason, actor, ip); break;
      case "visibility": await setVisibility(tid!, input.visibility, input.reason ?? null, actor, ip); break;
      case "correct": {
        const { op: _op, reason: r, ...fields } = input;
        await correctClosedTournament(tid!, fields, r, actor, ip);
        break;
      }
      case "delete-draft":
        if (!(await can(staff, "tournaments.delete_draft"))) throw new ApiError(403, "You do not have permission to do this.");
        await deleteTournament(tid!, actor, ip);
        break;
    }
  } catch (e) {
    if (e instanceof TournamentDuplicateWarning) return Response.json({ error: e.message, fieldErrors: e.fieldErrors, candidates: e.candidates }, { status: 409 });
    if (e instanceof DateConflictWarning) return Response.json({ error: e.message, fieldErrors: e.fieldErrors, conflicts: e.conflicts }, { status: 409 });
    throw e;
  }
  return ok({ ok: true });
});

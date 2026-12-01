import { z } from "zod";
import { route, ok, parseJson, clientIp, ApiError } from "@/lib/api";
import { requireViewer } from "@/lib/registration-api";
import { DECISIONS, assignCase, caseNote, clearReverification, confirmInstitution, createAppeal, decideAppeal, decideRequirement, respondToCorrection, setExemption, withdrawAppeal } from "@/lib/verification-actions";
import { syncCase } from "@/lib/verification";
import { prisma } from "@/lib/prisma";
import { can } from "@/lib/permissions";

const id = z.string().min(1).max(64);
const text = z.string().max(3000);
const schema = z.union([
  z.object({ op: z.literal("decide"), caseId: id, requirementId: id, decision: z.enum(DECISIONS), comments: text.nullish(), expiresAt: z.string().max(10).nullish() }),
  z.object({ op: z.literal("exempt"), caseId: id, reason: text }),
  z.object({ op: z.literal("lift-exemption"), caseId: id }),
  z.object({ op: z.literal("assign"), caseId: id, staffId: id.nullable() }),
  z.object({ op: z.literal("note"), caseId: id, note: text.default(""), priority: z.coerce.number().int().min(0).max(3).optional() }),
  z.object({ op: z.literal("reverified"), caseId: id }),
  z.object({ op: z.literal("reevaluate"), caseId: id }),
  z.object({ op: z.literal("confirm-institution"), caseId: id, decision: z.enum(["CONFIRMED", "REJECTED", "NEEDS_CORRECTION"]), reason: text.nullish() }),
  z.object({ op: z.literal("respond"), caseId: id, requirementId: id, response: text, value: z.string().max(60).nullish() }),
  z.object({ op: z.literal("appeal"), caseId: id, requirementId: id.nullish(), reason: text }),
  z.object({ op: z.literal("withdraw-appeal"), appealId: id }),
  z.object({ op: z.literal("decide-appeal"), appealId: id, outcome: z.enum(["UPHELD", "DISMISSED"]), reason: text }),
]);

/** Verification actions for officers, participants and institution representatives. Each checks the caller's role in
 *  the case's tournament / institution on the server. */
export const POST = route(async (req) => {
  const v = await requireViewer();
  const ip = clientIp(req);
  const input = await parseJson(req, schema);
  switch (input.op) {
    case "decide": await decideRequirement(input.caseId, input.requirementId, input.decision, input.comments ?? null, v, ip, { expiresAt: input.expiresAt ? new Date(`${input.expiresAt}T23:59:59+05:30`) : null }); break;
    case "exempt": await setExemption(input.caseId, input.reason, v, ip); break;
    case "lift-exemption": await setExemption(input.caseId, null, v, ip); break;
    case "assign": await assignCase(input.caseId, input.staffId, v); break;
    case "note": await caseNote(input.caseId, input.note, v, input.priority); break;
    case "reverified": await clearReverification(input.caseId, v); break;
    case "reevaluate": {
      const c = await prisma.verificationCase.findUnique({ where: { id: input.caseId }, select: { tournamentId: true, studentId: true } });
      if (!c || v.type !== "STAFF" || !(await can({ id: v.id, role: v.role }, "verification.review", { tournamentId: c.tournamentId }))) throw new ApiError(404, "Verification case not found.");
      await syncCase(c.tournamentId, c.studentId, { actor: { type: "STAFF", id: v.id, name: v.name, role: v.role as never } });
      break;
    }
    case "confirm-institution": await confirmInstitution(input.caseId, input.decision, input.reason ?? null, v, ip); break;
    case "respond": await respondToCorrection(input.caseId, input.requirementId, { response: input.response, value: input.value }, v, ip); break;
    case "appeal": return ok({ id: (await createAppeal(input.caseId, input.requirementId ?? null, input.reason, v, ip)).id }, { status: 201 });
    case "withdraw-appeal": await withdrawAppeal(input.appealId, v); break;
    case "decide-appeal": await decideAppeal(input.appealId, input.outcome, input.reason, v, ip); break;
  }
  return ok({ ok: true });
});

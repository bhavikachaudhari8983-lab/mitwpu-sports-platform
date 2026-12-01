import { z } from "zod";
import { route, ok, parseJson, clientIp } from "@/lib/api";
import { requireStaffApi, staffActor } from "@/lib/rbac";
import { RULEBOOK_STATUSES, createRulebook, saveGoverningBody, setRulebookStatus, updateRulebook } from "@/lib/tournament-settings";

const opt = z.string().max(4000).nullish();
const rb = { title: z.string().max(200), governingBodyId: z.string().max(64).nullish(), sportId: z.string().max(64).nullish(), competitionType: opt, edition: opt, version: z.string().max(60), effectiveDate: opt, expiryDate: opt, sourceUrl: opt, documentType: z.string().max(30), applicability: opt, notes: opt };
const schema = z.union([
  z.object({ op: z.literal("governing-body"), id: z.string().max(64).nullish(), name: z.string().max(200), shortName: opt, orgType: z.string().max(40), website: opt, contactEmail: opt, contactPhone: opt, reference: opt, notes: opt }),
  z.object({ op: z.literal("create"), ...rb, previousVersionId: z.string().max(64).nullish() }),
  z.object({ op: z.literal("update"), id: z.string().max(64), ...rb }),
  z.object({ op: z.literal("status"), id: z.string().max(64), to: z.enum(Object.keys(RULEBOOK_STATUSES) as [string, ...string[]]), notes: opt }),
]);

/** Rulebook library and governing bodies (platform administrators; uploaders for their own drafts). */
export const POST = route(async (req) => {
  const staff = await requireStaffApi(["ADMIN", "OFFICIAL", "MEDICAL", "COACH"]);
  const actor = { ...staffActor(staff), type: "STAFF" as const, id: staff.id, name: staff.name, role: staff.role };
  const ip = clientIp(req);
  const input = await parseJson(req, schema);
  switch (input.op) {
    case "governing-body": { const { op: _op, id, ...data } = input; return ok({ id: (await saveGoverningBody(id ?? null, data, actor, ip)).id }); }
    case "create": { const { op: _op, ...data } = input; return ok({ id: (await createRulebook(data, actor, ip)).id }, { status: 201 }); }
    case "update": { const { op: _op, id, ...data } = input; await updateRulebook(id, data, actor, ip); break; }
    case "status": await setRulebookStatus(input.id, input.to, input.notes ?? null, actor, ip); break;
  }
  return ok({ ok: true });
});

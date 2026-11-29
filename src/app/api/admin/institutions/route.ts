import { z } from "zod";
import { route, ok, parseJson, clientIp, ApiError } from "@/lib/api";
import { requireStaffApi, staffActor } from "@/lib/rbac";
import { can } from "@/lib/permissions";
import { CONTACT_FIELDS, DuplicateWarning, INSTITUTION_STATUSES, INSTITUTION_TYPES, VERIFICATION_METHODS, addAlias, createInstitution, findSimilar, mergeInstitutions, setInstitutionStatus, updateInstitution } from "@/lib/institutions";
import { approveRequest, rejectRequest, requestMoreInfo, revokeRepresentative, startReview } from "@/lib/representatives";
import { createFromName, ignoreName, mapToInstitution, scanLegacyNames, undoMapping } from "@/lib/institution-mapping";
import { reviewDocument } from "@/lib/institution-documents";

const id = z.string().min(1).max(64);
const opt = (max: number) => z.string().trim().max(max).nullish();
const contact = Object.fromEntries(CONTACT_FIELDS.map((k) => [k, opt(k === "address" ? 400 : 160)])) as Record<(typeof CONTACT_FIELDS)[number], ReturnType<typeof opt>>;
const identity = { officialName: z.string().trim().min(3, "Enter the official name").max(200), shortName: opt(40), type: z.enum(INSTITUTION_TYPES), parentId: z.string().max(64).nullish(), externalCodes: opt(300) };
const reason = z.string().trim().max(1000);
const schema = z.union([
  z.object({ op: z.literal("create"), ...identity, ...contact, acknowledgeDuplicates: z.boolean().optional(), status: z.enum(["DRAFT", "PENDING_VERIFICATION"]).optional() }),
  z.object({ op: z.literal("update"), id, ...Object.fromEntries(Object.entries({ ...identity, ...contact }).map(([k, v]) => [k, (v as z.ZodTypeAny).optional()])), acknowledgeDuplicates: z.boolean().optional() }),
  z.object({ op: z.literal("status"), id, to: z.enum(INSTITUTION_STATUSES), reason: reason.optional(), method: z.enum(VERIFICATION_METHODS).optional(), notes: reason.optional() }),
  z.object({ op: z.literal("alias"), id, alias: z.string().trim().min(2).max(200) }),
  z.object({ op: z.literal("merge"), sourceId: id, targetId: id, reason }),
  z.object({ op: z.literal("rep"), id, action: z.enum(["START_REVIEW", "REQUEST_INFO", "APPROVE", "REJECT", "REVOKE"]), note: reason.optional() }),
  z.object({ op: z.literal("mapping-scan") }),
  z.object({ op: z.literal("mapping"), id, action: z.enum(["MAP", "CREATE", "IGNORE", "UNDO"]), institutionId: z.string().max(64).optional(), type: z.enum(INSTITUTION_TYPES).optional(), acknowledgeDuplicates: z.boolean().optional() }),
  z.object({ op: z.literal("doc-review"), id, decision: z.enum(["ACCEPTED", "REJECTED"]), note: reason.optional() }),
]);

/** Duplicate check while typing: ?similar=<name>[&exclude=<id>] */
export const GET = route(async (req) => {
  const staff = await requireStaffApi(["ADMIN"]);
  if (!(await can(staff, "institutions.create"))) throw new ApiError(403, "You do not have permission to do this.");
  const url = new URL(req.url);
  const name = url.searchParams.get("similar")?.slice(0, 200) ?? "";
  return ok({ candidates: await findSimilar(name, { excludeId: url.searchParams.get("exclude") ?? undefined }) });
});

/** Institution registry administration (platform administrators). Every operation re-checks its permission. */
export const POST = route(async (req) => {
  const staff = await requireStaffApi(["ADMIN"]);
  const actor = { ...staffActor(staff), type: "STAFF" as const, id: staff.id, name: staff.name, role: staff.role };
  const ip = clientIp(req);
  const input = await parseJson(req, schema);
  try {
    switch (input.op) {
      case "create": {
        const { op: _op, acknowledgeDuplicates, ...data } = input;
        const inst = await createInstitution(data, { acknowledgeDuplicates }, actor, ip);
        return ok({ id: inst.id }, { status: 201 });
      }
      case "update": {
        const { op: _op, id: iid, acknowledgeDuplicates, ...data } = input;
        await updateInstitution(iid, data as Record<string, string | null>, { acknowledgeDuplicates }, actor, ip);
        break;
      }
      case "status":
        await setInstitutionStatus(input.id, input.to, { reason: input.reason, method: input.method, notes: input.notes }, actor, ip);
        break;
      case "alias":
        await addAlias(input.id, input.alias, actor, ip);
        break;
      case "merge":
        return ok(await mergeInstitutions(input.sourceId, input.targetId, input.reason, actor, ip));
      case "rep": {
        const note = input.note ?? "";
        if (input.action === "START_REVIEW") await startReview(input.id, actor, ip);
        else if (input.action === "REQUEST_INFO") await requestMoreInfo(input.id, note, actor, ip);
        else if (input.action === "APPROVE") await approveRequest(input.id, note || null, actor, ip);
        else if (input.action === "REJECT") await rejectRequest(input.id, note, actor, ip);
        else await revokeRepresentative(input.id, note, actor, ip);
        break;
      }
      case "mapping-scan":
        if (!(await can(staff, "institutions.create"))) throw new ApiError(403, "You do not have permission to do this.");
        return ok(await scanLegacyNames(actor));
      case "mapping":
        if (input.action === "MAP") {
          if (!input.institutionId) throw new ApiError(400, "Choose the institution.", { institutionId: "Required" });
          return ok({ counts: await mapToInstitution(input.id, input.institutionId, actor, ip) });
        }
        if (input.action === "CREATE") return ok(await createFromName(input.id, input.type ?? "COLLEGE", !!input.acknowledgeDuplicates, actor, ip));
        if (input.action === "IGNORE") await ignoreName(input.id, actor, ip);
        else await undoMapping(input.id, actor, ip);
        break;
      case "doc-review":
        await reviewDocument(input.id, input.decision, input.note ?? null, actor, ip);
        break;
    }
  } catch (e) {
    if (e instanceof DuplicateWarning) return Response.json({ error: e.message, fieldErrors: e.fieldErrors, candidates: e.candidates }, { status: 409 });
    throw e;
  }
  return ok({ ok: true });
});

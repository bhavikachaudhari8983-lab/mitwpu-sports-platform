import { z } from "zod";
import { route, ok, parseJson, clientIp } from "@/lib/api";
import { requireStaffApi, staffActor } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { CONTACT_FIELDS, DuplicateWarning, INSTITUTION_TYPES, normaliseInstitutionName, updateInstitution } from "@/lib/institutions";
import { REPRESENTATIVE_TYPES, requestRepresentation, submitRequest, updateRequest, withdrawRequest } from "@/lib/representatives";
import { respondToInvitation, startDelegation, submitDelegation, updateDelegation, withdrawDelegationByInstitution } from "@/lib/delegations";

const id = z.string().min(1).max(64);
const opt = (max: number) => z.string().trim().max(max).nullish();
const req = { repType: z.enum(REPRESENTATIVE_TYPES), fullName: z.string().trim().min(2, "Enter your full name").max(120), designation: z.string().trim().min(2, "Enter your designation").max(120), officialEmail: z.string().trim().email("Enter a valid email").max(160), phone: opt(20), authorizationInfo: opt(1000) };
const contact = Object.fromEntries(CONTACT_FIELDS.map((k) => [k, opt(k === "address" ? 400 : 160)])) as Record<(typeof CONTACT_FIELDS)[number], ReturnType<typeof opt>>;
const schema = z.union([
  z.object({ op: z.literal("request"), ...req, institutionId: z.string().max(64).nullish(), newInstitution: z.object({ officialName: z.string().trim().min(3, "Enter the official name").max(200), shortName: opt(40), type: z.enum(INSTITUTION_TYPES), city: opt(80), state: opt(80), country: opt(80), website: opt(200), officialEmail: opt(160) }).nullish(), acknowledgeDuplicates: z.boolean().optional(), submit: z.boolean().optional() }),
  z.object({ op: z.literal("update-request"), id, ...req }),
  z.object({ op: z.literal("submit-request"), id }),
  z.object({ op: z.literal("withdraw-request"), id, reason: z.string().trim().max(500).optional() }),
  z.object({ op: z.literal("update-institution"), id, ...Object.fromEntries(Object.entries(contact).map(([k, v]) => [k, v.optional()])) }),
  z.object({ op: z.literal("respond"), invitationId: id, accept: z.boolean(), note: z.string().trim().max(1000).optional() }),
  z.object({ op: z.literal("start-delegation"), tournamentId: id, institutionId: id }),
  z.object({
    op: z.literal("update-delegation"), id, name: opt(120), contactName: opt(120), contactEmail: opt(160), contactPhone: opt(20), notes: opt(2000),
    plannedParticipants: z.coerce.number().int().nullish(), eventIds: z.array(id).max(200).optional(),
    managers: z.array(z.object({ name: z.string().trim().max(120), email: z.string().trim().max(160), phone: opt(20) })).max(30).optional(),
  }),
  z.object({ op: z.literal("submit-delegation"), id, declaration: z.boolean() }),
  z.object({ op: z.literal("withdraw-delegation"), id, reason: z.string().trim().max(1000) }),
]);

/** Search the registry to choose your institution (public identity only). ?search= */
export const GET = route(async (r) => {
  await requireStaffApi(["REPRESENTATIVE"]);
  const q = new URL(r.url).searchParams.get("search")?.trim().slice(0, 80) ?? "";
  if (q.length < 2) return ok({ institutions: [] });
  const nq = normaliseInstitutionName(q);
  const rows = await prisma.institution.findMany({
    where: { status: { in: ["VERIFIED", "PENDING_VERIFICATION", "DRAFT", "SUSPENDED"] }, OR: [{ normalizedName: { contains: nq } }, { shortName: { contains: q } }, { aliases: { some: { normalizedName: { contains: nq } } } }] },
    take: 20, orderBy: { officialName: "asc" }, select: { id: true, officialName: true, shortName: true, type: true, city: true, status: true },
  });
  return ok({ institutions: rows });
});

/** Institution portal actions. The services check the institution scope of every id. */
export const POST = route(async (r) => {
  const staff = await requireStaffApi(["REPRESENTATIVE"]);
  const actor = { ...staffActor(staff), type: "STAFF" as const, id: staff.id, name: staff.name, role: staff.role };
  const ip = clientIp(r);
  const input = await parseJson(r, schema);
  try {
    switch (input.op) {
      case "request": {
        const { op: _op, ...rest } = input;
        const rep = await requestRepresentation(rest, actor, ip);
        return ok({ id: rep.id }, { status: 201 });
      }
      case "update-request": {
        const { op: _op, id: rid, ...rest } = input;
        await updateRequest(rid, rest, actor, ip);
        break;
      }
      case "submit-request":
        await submitRequest(input.id, actor, ip);
        break;
      case "withdraw-request":
        await withdrawRequest(input.id, input.reason ?? "", actor, ip);
        break;
      case "update-institution": {
        const { op: _op, id: iid, ...rest } = input;
        await updateInstitution(iid, rest as Record<string, string | null>, {}, actor, ip);
        break;
      }
      case "respond":
        return ok(await respondToInvitation(input.invitationId, input.accept, input.note ?? null, actor, ip));
      case "start-delegation": {
        const d = await startDelegation(input.tournamentId, input.institutionId, actor, ip);
        return ok({ id: d.id });
      }
      case "update-delegation": {
        const { op: _op, id: did, ...rest } = input;
        await updateDelegation(did, rest, actor, ip);
        break;
      }
      case "submit-delegation":
        await submitDelegation(input.id, input.declaration, actor, ip);
        break;
      case "withdraw-delegation":
        await withdrawDelegationByInstitution(input.id, input.reason, actor, ip);
        break;
    }
  } catch (e) {
    if (e instanceof DuplicateWarning) return Response.json({ error: e.message, fieldErrors: e.fieldErrors, candidates: e.candidates }, { status: 409 });
    throw e;
  }
  return ok({ ok: true });
});

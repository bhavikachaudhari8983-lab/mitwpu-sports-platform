import { z } from "zod";
import { route, ok, parseJson, clientIp, ApiError } from "@/lib/api";
import { requireStaffApi, staffActor } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { can } from "@/lib/permissions";
import { normaliseInstitutionName } from "@/lib/institutions";
import { REVIEW_ACTIONS, inviteInstitutions, resendInvitation, reviewDelegation, withdrawInvitation, type ReviewAction } from "@/lib/delegations";
import { reviewDocument } from "@/lib/institution-documents";

const id = z.string().min(1).max(64);
const deadline = z.union([z.literal(""), z.null(), z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date")]).optional();
const schema = z.union([
  z.object({ op: z.literal("invite"), institutionIds: z.array(id).min(1, "Choose at least one institution").max(200), message: z.string().trim().max(2000).optional(), deadline }),
  z.object({ op: z.literal("resend"), invitationId: id, deadline, message: z.string().trim().max(2000).optional() }),
  z.object({ op: z.literal("withdraw-invitation"), invitationId: id, reason: z.string().trim().max(1000) }),
  z.object({ op: z.literal("review"), delegationId: id, action: z.enum(Object.keys(REVIEW_ACTIONS) as [ReviewAction, ...ReviewAction[]]), reason: z.string().trim().max(1000).optional() }),
  z.object({ op: z.literal("doc-review"), documentId: id, decision: z.enum(["ACCEPTED", "REJECTED"]), note: z.string().trim().max(1000).optional() }),
]);
const toDeadline = (d: string | null | undefined) => (d ? new Date(`${d}T23:59:59+05:30`) : d === "" || d === null ? null : undefined);

/** Directory of verified institutions to invite (public identity only: name, type, place). ?q= */
export const GET = route<{ params: Promise<{ id: string }> }>(async (req, { params }) => {
  const { id: tournamentId } = await params;
  const staff = await requireStaffApi(["ADMIN", "OFFICIAL", "MEDICAL", "COACH"]);
  if (!(await can(staff, "invitations.create", { tournamentId }))) throw new ApiError(403, "You do not have permission to do this.");
  const q = new URL(req.url).searchParams.get("q")?.trim().slice(0, 80) ?? "";
  const nq = normaliseInstitutionName(q);
  const rows = await prisma.institution.findMany({
    where: { status: "VERIFIED", ...(q ? { OR: [{ normalizedName: { contains: nq } }, { shortName: { contains: q } }, { city: { contains: q } }, { aliases: { some: { normalizedName: { contains: nq } } } }] } : {}) },
    orderBy: { officialName: "asc" }, take: 50, select: { id: true, officialName: true, shortName: true, type: true, city: true, state: true },
  });
  return ok({ institutions: rows });
});

/** Invitations and delegation review for one tournament. Each operation checks the tournament-scoped permission. */
export const POST = route<{ params: Promise<{ id: string }> }>(async (req, { params }) => {
  const { id: tournamentId } = await params;
  const staff = await requireStaffApi(["ADMIN", "OFFICIAL", "MEDICAL", "COACH"]);
  const actor = { ...staffActor(staff), type: "STAFF" as const, id: staff.id, name: staff.name, role: staff.role };
  const ip = clientIp(req);
  const input = await parseJson(req, schema);
  // Ids in the body must belong to the tournament in the URL (no cross-tournament tricks).
  const inT = async (where: Promise<{ tournamentId: string } | null>) => { const r = await where; if (!r || r.tournamentId !== tournamentId) throw new ApiError(404, "Not found."); };
  switch (input.op) {
    case "invite":
      return ok(await inviteInstitutions(tournamentId, input.institutionIds, { message: input.message, deadline: toDeadline(input.deadline) ?? null }, actor, ip));
    case "resend":
      await inT(prisma.tournamentInvitation.findUnique({ where: { id: input.invitationId }, select: { tournamentId: true } }));
      return ok(await resendInvitation(input.invitationId, { deadline: toDeadline(input.deadline), message: input.message }, actor, ip));
    case "withdraw-invitation":
      await inT(prisma.tournamentInvitation.findUnique({ where: { id: input.invitationId }, select: { tournamentId: true } }));
      await withdrawInvitation(input.invitationId, input.reason, actor, ip);
      break;
    case "review":
      await inT(prisma.delegation.findUnique({ where: { id: input.delegationId }, select: { tournamentId: true } }));
      await reviewDelegation(input.delegationId, input.action, input.reason ?? null, actor, ip);
      break;
    case "doc-review": {
      const doc = await prisma.institutionDocument.findUnique({ where: { id: input.documentId }, select: { delegation: { select: { tournamentId: true } } } });
      if (!doc?.delegation || doc.delegation.tournamentId !== tournamentId) throw new ApiError(404, "Not found.");
      await reviewDocument(input.documentId, input.decision, input.note ?? null, actor, ip);
      break;
    }
  }
  return ok({ ok: true });
});

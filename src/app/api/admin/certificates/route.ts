import { z } from "zod";
import { route, ok, parseJson, clientIp, ApiError } from "@/lib/api";
import { requireStaffApi, staffActor } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/permissions";
import { issuePersonCertificate, reissueCertificate, revokeCertificate } from "@/lib/certificates";

const reason = z.string().trim().min(5, "Give a reason (at least 5 characters)").max(300);
const schema = z.union([
  // Revoke (kept for older clients without "op").
  z.object({ op: z.literal("revoke").optional(), code: z.string().trim().min(5).max(20), reason }),
  z.object({ op: z.literal("reissue"), code: z.string().trim().min(5).max(20), reason, recipient: z.string().trim().max(80).nullish(), institution: z.string().trim().max(150).nullish() }),
  z.object({ op: z.literal("issue-person"), eventId: z.string().min(1), kind: z.enum(["AWARD", "OFFICIAL", "REFEREE", "VOLUNTEER", "ORGANISER"]), staffId: z.string().nullish(), volunteerName: z.string().trim().max(80).nullish(), studentId: z.string().nullish(), institution: z.string().trim().max(150).nullish(), awardName: z.string().trim().max(80).nullish() }),
]);

/** Certificates: revoke, reissue (corrected copy, new code), and issue to officials, volunteers, organisers, award winners. */
export const POST = route(async (req) => {
  const staff = await requireStaffApi(["ADMIN", "OFFICIAL", "MEDICAL", "COACH"]);
  const actor = { ...staffActor(staff), type: "STAFF" as const, id: staff.id, name: staff.name, role: staff.role };
  const ip = clientIp(req);
  const input = await parseJson(req, schema);
  const tournamentOfCode = async (code: string) => {
    const c = await prisma.certificate.findUnique({ where: { code }, select: { event: { select: { tournamentId: true } } } });
    if (!c) throw new ApiError(404, "Certificate not found");
    return c.event.tournamentId;
  };
  if (input.op === "issue-person") {
    const ev = await prisma.event.findUnique({ where: { id: input.eventId }, select: { tournamentId: true } });
    if (!ev) throw new ApiError(404, "Event not found");
    await requirePermission(staff, "certificates.issue", { tournamentId: ev.tournamentId });
    const c = await issuePersonCertificate(input, actor, ip);
    return ok({ code: c.code }, { status: 201 });
  }
  await requirePermission(staff, "certificates.issue", { tournamentId: await tournamentOfCode(input.code) });
  if (input.op === "reissue") return ok({ code: (await reissueCertificate(input.code, input.reason, { recipient: input.recipient, institution: input.institution }, actor, ip)).code });
  await revokeCertificate(input.code, input.reason, actor, ip);
  return ok({ ok: true });
});

import { route, clientIp, ApiError } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { audit } from "@/lib/audit";
import { can } from "@/lib/permissions";
import { requireViewer } from "@/lib/registration-api";
import { applicantRole, findSubject, viewerActor } from "@/lib/registration-workflow";

/** The only way to open a registration document: the applicant side of that registration, or tournament staff who may
 *  see participants' documents or review registration documents there. Staff views are recorded. Never cached. */
export const GET = route<{ params: Promise<{ id: string }> }>(async (req, { params }) => {
  const { id } = await params;
  const v = await requireViewer();
  const d = await prisma.registrationDocument.findUnique({ where: { id } });
  const s = d ? await findSubject(d.registrationId ? "entry" : "team", (d.registrationId ?? d.teamId)!) : null;
  if (!d || !s) throw new ApiError(404, "Document not found.");
  let allowed = !!(await applicantRole(s, v, "registrations.view"));
  let staffView = false;
  if (!allowed && v.type === "STAFF" && s.tournamentId) {
    const who = { id: v.id, role: v.role };
    staffView = allowed = (await can(who, "participants.documents.view", { tournamentId: s.tournamentId })) || (await can(who, "registrations.manage_documents", { tournamentId: s.tournamentId }));
  }
  if (!allowed) throw new ApiError(404, "Document not found.");
  const { readStoredFile } = await import("@/lib/storage");
  const data = await readStoredFile(d.storageKey).catch(() => { throw new ApiError(503, "The file can't be read from storage right now."); });
  if (staffView) await audit({ actor: viewerActor(v), action: "REGISTRATION_DOCUMENT_VIEWED", studentId: s.studentId, entityType: "RegistrationDocument", entityId: d.id, summary: `Opened ${d.label} of ${s.regNumber ?? s.name}`, ip: clientIp(req) });
  return new Response(new Uint8Array(data), { headers: { "Content-Type": d.mimeType, "Content-Length": String(data.length), "Content-Disposition": `inline; filename="${d.originalName.replace(/"/g, "")}"`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
});

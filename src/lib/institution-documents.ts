// Institution, representative and delegation documents. Files go to the existing private storage (local disk outside
// /public, or a private Supabase bucket when configured) and are served only through /api/institution-docs/[id]
// after the checks below. Replacing a document keeps the old one (status SUPERSEDED).
// (Relative imports only.)
import { createHash } from "node:crypto";
import { prisma } from "./prisma";
import { ApiError } from "./api";
import { audit, type Actor } from "./audit";
import { can, isGlobalAdmin } from "./permissions";
import { readStoredFile, saveFile, sniffMime, StorageError } from "./storage";
import { UPLOAD_MAX_BYTES } from "./constants";
import { logEvent } from "./institutions";
import { EDITABLE, type DelegationStatus } from "./delegations";

type StaffActor = Extract<Actor, { type: "STAFF" }>;

export const INSTITUTION_DOC_TYPES = ["AUTHORIZATION_LETTER", "INSTITUTION_PROOF", "SPORTS_DEPT_LETTER", "REPRESENTATIVE_AUTHORIZATION", "DELEGATION_DECLARATION", "TOURNAMENT_DOCUMENT", "LOGO", "OTHER"] as const;
export type InstitutionDocType = (typeof INSTITUTION_DOC_TYPES)[number];
export const INSTITUTION_DOC_LABEL: Record<InstitutionDocType, string> = {
  AUTHORIZATION_LETTER: "Institution authorisation letter", INSTITUTION_PROOF: "Official institution proof", SPORTS_DEPT_LETTER: "Sports department letter",
  REPRESENTATIVE_AUTHORIZATION: "Representative authorisation", DELEGATION_DECLARATION: "Delegation declaration", TOURNAMENT_DOCUMENT: "Other tournament-required document", LOGO: "Institution logo", OTHER: "Other document",
};
const REP_OPEN = ["DRAFT", "SUBMITTED", "PENDING_REVIEW", "INFO_REQUESTED"];

export type UploadInput = { data: Uint8Array; fileName: string; type: string; institutionId?: string | null; representativeId?: string | null; delegationId?: string | null; replacesId?: string | null };

async function deny(actor: StaffActor, entityId: string | undefined, ip: string | null, message = "You do not have permission to do this."): Promise<never> {
  await audit({ actor, action: "ACCESS_DENIED", outcome: "DENIED", entityType: "InstitutionDocument", entityId, summary: `Document access refused: ${message}`, ip }).catch(() => {});
  throw new ApiError(403, message);
}

/** Validates the file and the right to attach it where requested, stores it privately, records metadata. */
export async function uploadInstitutionDocument(input: UploadInput, actor: StaffActor, ip: string | null) {
  if (!(INSTITUTION_DOC_TYPES as readonly string[]).includes(input.type)) throw new ApiError(400, "Choose the document type.", { type: "Required" });
  const admin = isGlobalAdmin(actor);
  let institutionId = input.institutionId ?? null;
  let tournamentId: string | null = null;
  if (input.representativeId) {
    const r = await prisma.institutionRepresentative.findUnique({ where: { id: input.representativeId } });
    if (!r || (!admin && r.staffId !== actor.id)) throw new ApiError(404, "Request not found.");
    if (!admin && !REP_OPEN.includes(r.status)) throw new ApiError(409, "Documents can't be added to this request now.");
    institutionId = r.institutionId;
  } else if (input.delegationId) {
    const d = await prisma.delegation.findUnique({ where: { id: input.delegationId } });
    if (!d || !(await can(actor, "delegations.view", { tournamentId: d.tournamentId, institutionId: d.institutionId }))) throw new ApiError(404, "Delegation not found.");
    if (!admin && !(await can(actor, "institution_documents.upload", { institutionId: d.institutionId }))) await deny(actor, d.id, ip);
    if (!admin && !EDITABLE.includes(d.status as DelegationStatus)) throw new ApiError(409, "The delegation can't be changed now, so documents can't be added.");
    institutionId = d.institutionId;
    tournamentId = d.tournamentId;
  } else {
    if (!institutionId) throw new ApiError(400, "Say what the document is for.");
    if (!admin && !(await can(actor, "institution_documents.upload", { institutionId }))) await deny(actor, institutionId, ip);
  }
  const inst = await prisma.institution.findUnique({ where: { id: institutionId! }, select: { id: true, status: true, officialName: true } });
  if (!inst) throw new ApiError(404, "Institution not found.");
  if (inst.status === "MERGED") throw new ApiError(409, "This institution was merged into another record.");

  if (!input.data.length) throw new ApiError(400, "The file is empty.");
  if (input.data.length > UPLOAD_MAX_BYTES) throw new ApiError(413, "The file is larger than 5 MB.");
  const mime = sniffMime(input.data); // the bytes decide, not the file name or the browser
  if (!mime) throw new ApiError(415, "Only PDF, JPG, PNG or WebP files are allowed.");
  if (input.type === "LOGO" && mime === "application/pdf") throw new ApiError(415, "A logo must be an image (PNG, JPG or WebP).");

  let replaces = null;
  if (input.replacesId) {
    replaces = await prisma.institutionDocument.findUnique({ where: { id: input.replacesId } });
    if (!replaces || replaces.institutionId !== institutionId || replaces.status === "SUPERSEDED" || (replaces.delegationId ?? null) !== (input.delegationId ?? null) || (replaces.representativeId ?? null) !== (input.representativeId ?? null)) throw new ApiError(400, "That document can't be replaced from here.");
  }
  let storageKey: string;
  try {
    storageKey = await saveFile(input.data, mime);
  } catch (e) {
    if (e instanceof StorageError) throw new ApiError(503, "File storage is unavailable, so nothing was saved. Try again later.");
    throw e;
  }
  const originalName = input.fileName.replace(/[^\w.\- ]/g, "_").slice(0, 100) || "document";
  const sha256 = createHash("sha256").update(input.data).digest("hex");
  const doc = await prisma.institutionDocument.create({
    data: { institutionId: institutionId!, representativeId: input.representativeId ?? null, delegationId: input.delegationId ?? null, type: input.type, storageKey, originalName, mimeType: mime, size: input.data.length, sha256, uploadedById: actor.id, replacesId: replaces?.id ?? null },
  });
  if (replaces) await prisma.institutionDocument.update({ where: { id: replaces.id }, data: { status: "SUPERSEDED" } });
  if (input.type === "LOGO") await prisma.institution.update({ where: { id: institutionId! }, data: { logoDocumentId: doc.id } });
  await logEvent({ entityType: "DOCUMENT", entityId: doc.id, institutionId, tournamentId, action: replaces ? "REPLACED" : "UPLOADED", toStatus: "SUBMITTED", actor, details: { type: input.type, size: doc.size, replaces: replaces?.id ?? null } });
  await audit({ actor, action: "INSTITUTION_DOCUMENT_UPLOADED", entityType: "InstitutionDocument", entityId: doc.id, summary: `${INSTITUTION_DOC_LABEL[input.type as InstitutionDocType]} uploaded for ${inst.officialName}${replaces ? " (replaces an earlier file)" : ""}`, details: { institutionId, tournamentId, delegationId: input.delegationId ?? null, representativeId: input.representativeId ?? null }, ip });
  return doc;
}

/**
 * May `actor` see / open this document?
 *  - platform administrators: yes;
 *  - the person who uploaded it: yes;
 *  - representative-request evidence: only those two (not other representatives, not organisers);
 *  - the institution's approved representatives: their own institution's documents;
 *  - a tournament's staff: only documents attached to a delegation in THEIR tournament — never the institution's
 *    other private documents.
 */
export async function mayAccessDocument(doc: { institutionId: string; delegationId: string | null; representativeId: string | null; uploadedById: string }, actor: StaffActor, perm: "institution_documents.view" | "institution_documents.download") {
  if (isGlobalAdmin(actor) || doc.uploadedById === actor.id) return true;
  if (doc.representativeId) return false;
  if (await can(actor, perm, { institutionId: doc.institutionId })) return true;
  if (doc.delegationId) {
    const d = await prisma.delegation.findUnique({ where: { id: doc.delegationId }, select: { tournamentId: true } });
    if (d && (await can(actor, perm, { tournamentId: d.tournamentId }))) return true;
  }
  return false;
}

/** Bytes for a permitted download; every download is recorded. */
export async function openDocument(id: string, actor: StaffActor, ip: string | null) {
  const doc = await prisma.institutionDocument.findUnique({ where: { id } });
  if (!doc || !(await mayAccessDocument(doc, actor, "institution_documents.download"))) {
    if (doc) await deny(actor, id, ip, "Document not found.").catch(() => {});
    throw new ApiError(404, "Document not found.");
  }
  const data = await readStoredFile(doc.storageKey).catch(() => null);
  if (!data) throw new ApiError(404, "The file is missing from storage.");
  await audit({ actor, action: "INSTITUTION_DOCUMENT_DOWNLOADED", entityType: "InstitutionDocument", entityId: id, summary: `${INSTITUTION_DOC_LABEL[doc.type as InstitutionDocType] ?? doc.type} opened`, details: { institutionId: doc.institutionId, delegationId: doc.delegationId }, ip });
  return { doc, data };
}

/** Accept / reject a document. Delegation documents: that tournament's reviewers; others: platform administrators. */
export async function reviewDocument(id: string, decision: "ACCEPTED" | "REJECTED", noteText: string | null, actor: StaffActor, ip: string | null) {
  const doc = await prisma.institutionDocument.findUnique({ where: { id } });
  if (!doc || !(await mayAccessDocument(doc, actor, "institution_documents.view"))) throw new ApiError(404, "Document not found.");
  if (doc.uploadedById === actor.id && !isGlobalAdmin(actor)) await deny(actor, id, ip, "You can't review a document you uploaded.");
  let allowed = isGlobalAdmin(actor);
  let tournamentId: string | null = null;
  if (!allowed && doc.delegationId) {
    const d = await prisma.delegation.findUnique({ where: { id: doc.delegationId }, select: { tournamentId: true } });
    tournamentId = d?.tournamentId ?? null;
    allowed = !!d && (await can(actor, "institution_documents.review", { tournamentId: d.tournamentId }));
  }
  if (!allowed) await deny(actor, id, ip);
  if (doc.status === "SUPERSEDED") throw new ApiError(409, "This document was replaced by a newer one.");
  const note = noteText?.trim() || null;
  if (decision === "REJECTED" && (!note || note.length < 3)) throw new ApiError(400, "Say why the document is rejected.", { note: "Required" });
  await prisma.institutionDocument.update({ where: { id }, data: { status: decision, reviewNote: note, reviewedById: actor.id, reviewedAt: new Date() } });
  await logEvent({ entityType: "DOCUMENT", entityId: id, institutionId: doc.institutionId, tournamentId, action: decision, fromStatus: doc.status, toStatus: decision, reason: note, actor });
  await audit({ actor, action: "INSTITUTION_DOCUMENT_REVIEWED", entityType: "InstitutionDocument", entityId: id, reason: note, summary: `${INSTITUTION_DOC_LABEL[doc.type as InstitutionDocType] ?? doc.type} ${decision.toLowerCase()}`, details: { institutionId: doc.institutionId, tournamentId }, ip });
}

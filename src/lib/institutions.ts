// Institution registry: identity, duplicate detection, verification status, aliases and merging.
// The registry is the single source of truth for institution identity; other records link to Institution.id.
// Nothing is ever deleted: institutions are archived, or merged into another record (which keeps the old id
// resolvable through `mergedIntoId`, and lists every moved reference in InstitutionMerge).
// (Relative imports only.)
import { prisma } from "./prisma";
import { ApiError } from "./api";
import { audit, type Actor } from "./audit";
import { can, type Permission } from "./permissions";
import { normaliseName } from "./utils";

type StaffActor = Extract<Actor, { type: "STAFF" }>;

// ---------------------------------------------------------------- lists (kept here so they can grow in one place)
export const INSTITUTION_TYPES = ["UNIVERSITY", "COLLEGE", "INSTITUTE", "SCHOOL", "OTHER"] as const;
export type InstitutionType = (typeof INSTITUTION_TYPES)[number];
export const INSTITUTION_TYPE_LABEL: Record<InstitutionType, string> = { UNIVERSITY: "University", COLLEGE: "College", INSTITUTE: "Institute", SCHOOL: "School", OTHER: "Other institution" };

export const INSTITUTION_STATUSES = ["DRAFT", "PENDING_VERIFICATION", "VERIFIED", "REJECTED", "SUSPENDED", "ARCHIVED", "MERGED"] as const;
export type InstitutionStatus = (typeof INSTITUTION_STATUSES)[number];
export const INSTITUTION_STATUS_LABEL: Record<InstitutionStatus, string> = {
  DRAFT: "Draft", PENDING_VERIFICATION: "Pending verification", VERIFIED: "Verified", REJECTED: "Rejected", SUSPENDED: "Suspended", ARCHIVED: "Archived", MERGED: "Merged",
};
export const INSTITUTION_STATUS_TONE: Record<string, "success" | "info" | "warning" | "danger" | "neutral"> = {
  DRAFT: "neutral", PENDING_VERIFICATION: "info", VERIFIED: "success", REJECTED: "danger", SUSPENDED: "warning", ARCHIVED: "neutral", MERGED: "neutral",
};
export const VERIFICATION_METHODS = ["OFFICIAL_WEBSITE", "OFFICIAL_EMAIL", "GOVERNMENT_LISTING", "AIU_MEMBERSHIP", "DOCUMENTS", "PERSONAL_KNOWLEDGE", "OTHER"] as const;
export const VERIFICATION_METHOD_LABEL: Record<(typeof VERIFICATION_METHODS)[number], string> = {
  OFFICIAL_WEBSITE: "Checked the official website", OFFICIAL_EMAIL: "Confirmed by official email", GOVERNMENT_LISTING: "Government listing (UGC / AISHE / board)", AIU_MEMBERSHIP: "AIU member list",
  DOCUMENTS: "Documents reviewed", PERSONAL_KNOWLEDGE: "Known to the sports office", OTHER: "Other (see notes)",
};

/** Allowed moves, and the permission each needs. A move not listed here is refused. */
const MOVES: Record<string, Partial<Record<InstitutionStatus, Permission>>> = {
  DRAFT: { PENDING_VERIFICATION: "institutions.create", VERIFIED: "institutions.verify", REJECTED: "institutions.verify", ARCHIVED: "institutions.archive" },
  PENDING_VERIFICATION: { VERIFIED: "institutions.verify", REJECTED: "institutions.verify", ARCHIVED: "institutions.archive" },
  VERIFIED: { SUSPENDED: "institutions.suspend", ARCHIVED: "institutions.archive", PENDING_VERIFICATION: "institutions.verify" },
  REJECTED: { PENDING_VERIFICATION: "institutions.verify", VERIFIED: "institutions.verify", ARCHIVED: "institutions.archive" },
  SUSPENDED: { VERIFIED: "institutions.suspend", ARCHIVED: "institutions.archive" },
  ARCHIVED: { PENDING_VERIFICATION: "institutions.archive", VERIFIED: "institutions.archive" },
  MERGED: {},
};
export function allowedMoves(from: string): InstitutionStatus[] {
  return Object.keys(MOVES[from] ?? {}) as InstitutionStatus[];
}
const NEEDS_REASON = new Set(["REJECTED", "SUSPENDED", "ARCHIVED"]);

// ---------------------------------------------------------------- normalisation & similarity
const STOP = new Set(["THE", "OF", "AND", "FOR", "IN", "AT"]);
/** Upper-case letters and digits, "&" → AND, accents removed, single spaces. Used for exact duplicate checks. */
export function normaliseInstitutionName(name: string): string {
  return normaliseName(name.replace(/&/g, " and ").replace(/(\d)/g, " $1 ")).replace(/\s+/g, " ").trim();
}
const tokens = (n: string) => n.split(" ").filter((t) => t && !STOP.has(t));
const compact = (n: string) => tokens(n).join("");
function bigrams(s: string) {
  const out = new Map<string, number>();
  for (let i = 0; i < s.length - 1; i++) out.set(s.slice(i, i + 2), (out.get(s.slice(i, i + 2)) ?? 0) + 1);
  return out;
}
function dice(a: string, b: string) {
  if (a.length < 2 || b.length < 2) return a === b ? 1 : 0;
  const A = bigrams(a), B = bigrams(b);
  let inter = 0;
  for (const [k, n] of A) inter += Math.min(n, B.get(k) ?? 0);
  return (2 * inter) / (a.length - 1 + (b.length - 1));
}
/** "MIT WPU" ≈ "MIT World Peace University": first word + initials, or all initials. */
function acronymMatch(short: string, long: string) {
  const s = compact(short), t = tokens(long);
  if (s.length < 2 || t.length < 2) return false;
  const initials = t.map((w) => w[0]).join("");
  const firstPlus = t[0] + t.slice(1).map((w) => w[0]).join("");
  return s === initials || s === firstPlus;
}
/** 0..1 similarity between two normalised names. */
export function nameSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b || compact(a) === compact(b)) return 1;
  if (acronymMatch(a, b) || acronymMatch(b, a)) return 0.92;
  const ta = new Set(tokens(a)), tb = new Set(tokens(b));
  const inter = [...ta].filter((x) => tb.has(x)).length;
  const jaccard = inter / (new Set([...ta, ...tb]).size || 1);
  // One name contained in the other ("MIT World Peace University" vs "... University Pune"): strong signal.
  const contains = inter > 0 && (inter === ta.size || inter === tb.size) ? 0.85 : 0;
  return Math.max(jaccard, contains, dice(compact(a), compact(b)) * 0.95);
}

export type SimilarInstitution = { id: string; officialName: string; shortName: string | null; city: string | null; status: string; score: number; matchedOn: string };
/**
 * Registry entries that may be the same institution as `name` (official names, short names and aliases).
 * Advisory only: the person decides. Merged records are skipped (their survivor is found instead).
 */
export async function findSimilar(name: string, opts: { excludeId?: string; threshold?: number; limit?: number } = {}): Promise<SimilarInstitution[]> {
  const n = normaliseInstitutionName(name);
  if (n.length < 2) return [];
  const threshold = opts.threshold ?? 0.6;
  const rows = await prisma.institution.findMany({
    where: { status: { not: "MERGED" }, ...(opts.excludeId ? { id: { not: opts.excludeId } } : {}) },
    select: { id: true, officialName: true, normalizedName: true, shortName: true, city: true, status: true, aliases: { select: { name: true, normalizedName: true } } },
  });
  const out: SimilarInstitution[] = [];
  for (const r of rows) {
    const candidates = [{ label: r.officialName, n: r.normalizedName }, ...(r.shortName ? [{ label: r.shortName, n: normaliseInstitutionName(r.shortName) }] : []), ...r.aliases.map((a) => ({ label: a.name, n: a.normalizedName }))];
    let best = { score: 0, label: "" };
    for (const c of candidates) {
      const sc = nameSimilarity(n, c.n);
      if (sc > best.score) best = { score: sc, label: c.label };
    }
    if (best.score >= threshold) out.push({ id: r.id, officialName: r.officialName, shortName: r.shortName, city: r.city, status: r.status, score: Math.round(best.score * 100) / 100, matchedOn: best.label });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, opts.limit ?? 8);
}
/** A candidate this strong must be acknowledged before saving. */
export const STRONG_DUPLICATE = 0.8;

// ---------------------------------------------------------------- history
export async function logEvent(e: { entityType: string; entityId: string; institutionId?: string | null; tournamentId?: string | null; action: string; fromStatus?: string | null; toStatus?: string | null; reason?: string | null; details?: Record<string, unknown>; actor: Actor }) {
  const a = e.actor;
  await prisma.institutionEvent.create({
    data: {
      entityType: e.entityType, entityId: e.entityId, institutionId: e.institutionId ?? null, tournamentId: e.tournamentId ?? null, action: e.action,
      fromStatus: e.fromStatus ?? null, toStatus: e.toStatus ?? null, reason: e.reason ?? null, details: e.details ? JSON.stringify(e.details) : null,
      actorId: a.type === "SYSTEM" ? null : a.id, actorName: a.type === "SYSTEM" ? "System" : a.name,
    },
  });
}

async function need(actor: StaffActor, perm: Permission, institutionId?: string, ip?: string | null) {
  if (await can(actor, perm, institutionId ? { institutionId } : {})) return;
  await audit({ actor, action: "ACCESS_DENIED", outcome: "DENIED", entityType: "Institution", entityId: institutionId, summary: `Access denied: ${perm}`, details: { permission: perm }, ip }).catch(() => {});
  throw new ApiError(403, "You do not have permission to do this.");
}

// ---------------------------------------------------------------- create / update
export const IDENTITY_FIELDS = ["officialName", "shortName", "type", "parentId", "externalCodes"] as const;
export const CONTACT_FIELDS = [
  "website", "officialEmail", "officialPhone", "country", "state", "city", "address", "postalCode",
  "sportsDeptName", "sportsDeptEmail", "sportsDeptPhone", "sportsHeadName", "sportsCoordinatorName", "contactPersonName", "contactPersonEmail", "contactPersonPhone",
] as const;
export type InstitutionInput = Partial<Record<(typeof IDENTITY_FIELDS)[number] | (typeof CONTACT_FIELDS)[number], string | null>>;

function clean(input: InstitutionInput) {
  const out: Record<string, string | null> = {};
  for (const [k, v] of Object.entries(input)) {
    if (v === undefined) continue;
    out[k] = typeof v === "string" ? v.trim() || null : null;
  }
  return out;
}
function checkFormats(d: Record<string, string | null>) {
  const email = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
  for (const k of ["officialEmail", "sportsDeptEmail", "contactPersonEmail"]) if (d[k] && !email.test(d[k]!)) throw new ApiError(400, "Enter a valid email address.", { [k]: "Invalid email" });
  if (d.website && !/^https?:\/\/[^\s.]+\.[^\s]+$/i.test(d.website)) throw new ApiError(400, "Website must start with http:// or https://", { website: "Use a full web address" });
  if (d.type && !(INSTITUTION_TYPES as readonly string[]).includes(d.type)) throw new ApiError(400, "Choose an institution type.", { type: "Required" });
}
async function checkParent(parentId: string | null | undefined, selfId?: string) {
  if (!parentId) return;
  if (parentId === selfId) throw new ApiError(400, "An institution can't be affiliated with itself.", { parentId: "Choose another" });
  const p = await prisma.institution.findUnique({ where: { id: parentId }, select: { id: true, status: true, parentId: true } });
  if (!p || p.status === "MERGED") throw new ApiError(400, "Affiliating institution not found.", { parentId: "Not found" });
  // No cycles: walk up from the parent.
  let cur: string | null = p.parentId;
  for (let i = 0; cur && i < 20; i++) {
    if (cur === selfId) throw new ApiError(400, "That would make a circular affiliation.", { parentId: "Circular" });
    cur = (await prisma.institution.findUnique({ where: { id: cur }, select: { parentId: true } }))?.parentId ?? null;
  }
}

/** Thrown with the similar records when a strong duplicate wasn't acknowledged. */
export class DuplicateWarning extends ApiError {
  constructor(public candidates: SimilarInstitution[]) {
    super(409, "This may already be in the registry. Check the similar institutions, then confirm it is different.", { officialName: "Possible duplicate" });
  }
}

/**
 * Adds an institution. Administrators may create it VERIFIED straight away (with a method) or leave it pending;
 * representatives proposing a new institution create it PENDING_VERIFICATION (see representatives.ts).
 */
export async function createInstitution(input: InstitutionInput & { status?: "DRAFT" | "PENDING_VERIFICATION" }, opts: { acknowledgeDuplicates?: boolean; proposedBy?: "ADMIN" | "REPRESENTATIVE" }, actor: StaffActor, ip: string | null) {
  if (opts.proposedBy !== "REPRESENTATIVE") await need(actor, "institutions.create", undefined, ip);
  const d = clean(input);
  if (!d.officialName || d.officialName.length < 3) throw new ApiError(400, "Enter the official name.", { officialName: "Required" });
  if (!d.type) throw new ApiError(400, "Choose an institution type.", { type: "Required" });
  checkFormats(d);
  await checkParent(d.parentId);
  const similar = await findSimilar(d.officialName);
  if (d.shortName) for (const x of await findSimilar(d.shortName)) if (!similar.some((y) => y.id === x.id)) similar.push(x);
  if (similar.some((x) => x.score >= STRONG_DUPLICATE) && !opts.acknowledgeDuplicates) throw new DuplicateWarning(similar);
  const inst = await prisma.institution.create({
    data: { ...(d as Record<string, string>), officialName: d.officialName, type: d.type, normalizedName: normaliseInstitutionName(d.officialName), status: input.status ?? "PENDING_VERIFICATION", createdById: actor.id, country: d.country ?? "India" },
  });
  if (inst.shortName) await prisma.institutionAlias.create({ data: { institutionId: inst.id, name: inst.shortName, normalizedName: normaliseInstitutionName(inst.shortName), source: "SHORT_NAME", createdById: actor.id } }).catch(() => {});
  await logEvent({ entityType: "INSTITUTION", entityId: inst.id, institutionId: inst.id, action: "CREATED", toStatus: inst.status, actor, details: { duplicatesAcknowledged: similar.filter((x) => x.score >= STRONG_DUPLICATE).map((x) => x.id) } });
  await audit({ actor, action: "INSTITUTION_CREATED", entityType: "Institution", entityId: inst.id, summary: `Institution added: ${inst.officialName} (${inst.type.toLowerCase()})${opts.proposedBy === "REPRESENTATIVE" ? " — proposed by a representative" : ""}`, details: { institutionId: inst.id }, ip });
  return inst;
}

/**
 * Edits an institution. Platform administrators may change everything; an institution's own representatives may change
 * contact and sports-department details only (not its name, type, affiliation or status).
 */
export async function updateInstitution(id: string, input: InstitutionInput, opts: { acknowledgeDuplicates?: boolean }, actor: StaffActor, ip: string | null) {
  const old = await prisma.institution.findUnique({ where: { id } });
  if (!old) throw new ApiError(404, "Institution not found.");
  if (old.status === "MERGED") throw new ApiError(409, "This institution was merged into another record; edit that one.");
  const admin = await can(actor, "institutions.create");
  if (!admin) await need(actor, "institutions.update", id, ip);
  const d = clean(input);
  if (!admin) for (const k of IDENTITY_FIELDS) if (k in d) throw new ApiError(403, "Only the sports office can change the institution's name, type or affiliation.");
  checkFormats(d);
  if ("officialName" in d && (!d.officialName || d.officialName.length < 3)) throw new ApiError(400, "Enter the official name.", { officialName: "Required" });
  if ("type" in d && !d.type) throw new ApiError(400, "Choose an institution type.", { type: "Required" });
  if ("parentId" in d) await checkParent(d.parentId, id);
  const before: Record<string, unknown> = {}, after: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(d)) if ((old as Record<string, unknown>)[k] !== v) { before[k] = (old as Record<string, unknown>)[k]; after[k] = v; }
  if (!Object.keys(after).length) return old;
  if (after.officialName || after.shortName) {
    const similar = [...(after.officialName ? await findSimilar(String(after.officialName), { excludeId: id }) : []), ...(after.shortName ? await findSimilar(String(after.shortName), { excludeId: id }) : [])];
    if (similar.some((x) => x.score >= STRONG_DUPLICATE) && !opts.acknowledgeDuplicates) throw new DuplicateWarning(similar);
  }
  const inst = await prisma.institution.update({ where: { id }, data: { ...d, ...(after.officialName ? { normalizedName: normaliseInstitutionName(String(after.officialName)) } : {}) } });
  // The old official name stays findable as an alias.
  if (after.officialName) await prisma.institutionAlias.upsert({ where: { institutionId_normalizedName: { institutionId: id, normalizedName: old.normalizedName } }, create: { institutionId: id, name: old.officialName, normalizedName: old.normalizedName, source: "MANUAL", createdById: actor.id }, update: {} });
  if (after.shortName) await prisma.institutionAlias.upsert({ where: { institutionId_normalizedName: { institutionId: id, normalizedName: normaliseInstitutionName(String(after.shortName)) } }, create: { institutionId: id, name: String(after.shortName), normalizedName: normaliseInstitutionName(String(after.shortName)), source: "SHORT_NAME", createdById: actor.id }, update: {} });
  await logEvent({ entityType: "INSTITUTION", entityId: id, institutionId: id, action: "UPDATED", actor, details: { before, after } });
  await audit({ actor, action: "INSTITUTION_CHANGED", entityType: "Institution", entityId: id, summary: `${inst.officialName}: details updated (${Object.keys(after).join(", ")})`, before, after, details: { institutionId: id }, ip });
  return inst;
}

/** Verification and lifecycle moves. Verification needs a method; reject / suspend / archive need a reason. */
export async function setInstitutionStatus(id: string, to: InstitutionStatus, input: { reason?: string | null; method?: string | null; notes?: string | null }, actor: StaffActor, ip: string | null) {
  const inst = await prisma.institution.findUnique({ where: { id } });
  if (!inst) throw new ApiError(404, "Institution not found.");
  const perm = MOVES[inst.status]?.[to];
  if (!perm) throw new ApiError(409, `A ${INSTITUTION_STATUS_LABEL[inst.status as InstitutionStatus]?.toLowerCase() ?? inst.status} institution can't be moved to ${INSTITUTION_STATUS_LABEL[to]?.toLowerCase() ?? to}.`);
  await need(actor, perm, undefined, ip);
  const reason = input.reason?.trim() || null;
  if (NEEDS_REASON.has(to) && (!reason || reason.length < 3)) throw new ApiError(400, "Give a reason.", { reason: "Required" });
  const verifying = to === "VERIFIED" && inst.status !== "SUSPENDED" && inst.status !== "ARCHIVED";
  if (verifying && !(VERIFICATION_METHODS as readonly string[]).includes(input.method ?? "")) throw new ApiError(400, "Say how the institution was verified.", { method: "Required" });
  if (to === "VERIFIED" && (inst.status === "ARCHIVED") && !inst.verifiedAt) throw new ApiError(409, "This institution was never verified. Restore it as pending and verify it.");
  const now = new Date();
  const updated = await prisma.institution.update({
    where: { id },
    data: {
      status: to, statusReason: reason,
      ...(verifying ? { verifiedAt: now, verifiedById: actor.id, verificationMethod: input.method, verificationNotes: input.notes?.trim() || null } : {}),
      ...(to === "REJECTED" || to === "PENDING_VERIFICATION" ? { verifiedAt: null, verifiedById: null } : {}),
    },
  });
  await logEvent({ entityType: "INSTITUTION", entityId: id, institutionId: id, action: "STATUS", fromStatus: inst.status, toStatus: to, reason: reason ?? input.notes ?? null, actor, details: verifying ? { method: input.method } : undefined });
  await audit({ actor, action: "INSTITUTION_STATUS_CHANGED", entityType: "Institution", entityId: id, reason, summary: `${inst.officialName}: ${INSTITUTION_STATUS_LABEL[inst.status as InstitutionStatus] ?? inst.status} → ${INSTITUTION_STATUS_LABEL[to]}`, before: { status: inst.status }, after: { status: to, ...(verifying ? { method: input.method } : {}) }, details: { institutionId: id }, ip });
  // Part 6: criteria about the institution's registry status are re-evaluated in its athletes' cases.
  const { syncCase } = await import("./verification");
  for (const c of await prisma.verificationCase.findMany({ where: { institutionId: id }, select: { tournamentId: true, studentId: true } })) await syncCase(c.tournamentId, c.studentId, { actor }).catch(() => {});
  return updated;
}

export async function addAlias(id: string, name: string, actor: StaffActor, ip: string | null) {
  await need(actor, "institutions.create", undefined, ip);
  const inst = await prisma.institution.findUnique({ where: { id } });
  if (!inst || inst.status === "MERGED") throw new ApiError(404, "Institution not found.");
  const n = normaliseInstitutionName(name);
  if (n.length < 2) throw new ApiError(400, "Enter the other name.", { alias: "Required" });
  const elsewhere = await prisma.institutionAlias.findFirst({ where: { normalizedName: n, institutionId: { not: id } }, include: { institution: { select: { officialName: true } } } });
  if (elsewhere) throw new ApiError(409, `That name already belongs to ${elsewhere.institution.officialName}.`, { alias: "Used by another institution" });
  await prisma.institutionAlias.upsert({ where: { institutionId_normalizedName: { institutionId: id, normalizedName: n } }, create: { institutionId: id, name: name.trim(), normalizedName: n, source: "MANUAL", createdById: actor.id }, update: {} });
  await logEvent({ entityType: "INSTITUTION", entityId: id, institutionId: id, action: "ALIAS_ADDED", actor, details: { alias: name.trim() } });
  await audit({ actor, action: "INSTITUTION_CHANGED", entityType: "Institution", entityId: id, summary: `${inst.officialName}: also known as “${name.trim()}”`, details: { institutionId: id }, ip });
}

/** Follows merges to the surviving record. */
export async function resolveInstitution(id: string) {
  let inst = await prisma.institution.findUnique({ where: { id } });
  for (let i = 0; inst?.status === "MERGED" && inst.mergedIntoId && i < 10; i++) inst = await prisma.institution.findUnique({ where: { id: inst.mergedIntoId } });
  return inst;
}

// ---------------------------------------------------------------- merge
/**
 * Merges `sourceId` into `targetId` after an administrator has reviewed them. Every reference to the source (athletes,
 * teams, team-manager accounts, hosted tournaments, legacy colleges, affiliates, representatives and their role
 * assignments, invitations, delegations, documents, name mappings) moves to the target, inside one transaction; the
 * moved ids are recorded in InstitutionMerge. The source record stays (status MERGED, mergedIntoId) and its names
 * become aliases of the target. Refused if both have an invitation or delegation for the same tournament.
 */
export async function mergeInstitutions(sourceId: string, targetId: string, reasonText: string, actor: StaffActor, ip: string | null) {
  await need(actor, "institutions.merge", undefined, ip);
  const reason = reasonText.trim();
  if (reason.length < 3) throw new ApiError(400, "Give a reason for the merge.", { reason: "Required" });
  if (sourceId === targetId) throw new ApiError(400, "Choose two different institutions.");
  const [src, tgt] = await Promise.all([prisma.institution.findUnique({ where: { id: sourceId }, include: { aliases: true } }), prisma.institution.findUnique({ where: { id: targetId } })]);
  if (!src || !tgt) throw new ApiError(404, "Institution not found.");
  if (src.status === "MERGED" || tgt.status === "MERGED") throw new ApiError(409, "One of these institutions was already merged.");
  const [sd, td, si, ti] = await Promise.all([
    prisma.delegation.findMany({ where: { institutionId: sourceId }, select: { tournamentId: true } }), prisma.delegation.findMany({ where: { institutionId: targetId }, select: { tournamentId: true } }),
    prisma.tournamentInvitation.findMany({ where: { institutionId: sourceId }, select: { tournamentId: true } }), prisma.tournamentInvitation.findMany({ where: { institutionId: targetId }, select: { tournamentId: true } }),
  ]);
  const clash = [...sd.filter((d) => td.some((x) => x.tournamentId === d.tournamentId)), ...si.filter((d) => ti.some((x) => x.tournamentId === d.tournamentId))].map((d) => d.tournamentId);
  if (clash.length) {
    const names = await prisma.tournament.findMany({ where: { id: { in: clash } }, select: { name: true } });
    throw new ApiError(409, `Both institutions take part in ${[...new Set(names.map((n) => n.name))].join(", ")}. Resolve those delegations or invitations first (withdraw one), then merge.`);
  }
  // A child can't become affiliated with itself through the merge.
  if (tgt.parentId === sourceId) throw new ApiError(409, "The target is affiliated with the source. Change the target's affiliation first.");

  const ids = async <T extends { id: string }>(rows: Promise<T[]>) => (await rows).map((r) => r.id);
  const moved = {
    students: await ids(prisma.student.findMany({ where: { institutionId: sourceId }, select: { id: true } })),
    teams: await ids(prisma.team.findMany({ where: { institutionId: sourceId }, select: { id: true } })),
    staff: await ids(prisma.staffUser.findMany({ where: { institutionId: sourceId }, select: { id: true } })),
    tournaments: await ids(prisma.tournament.findMany({ where: { hostInstitutionId: sourceId }, select: { id: true } })),
    colleges: await ids(prisma.college.findMany({ where: { institutionId: sourceId }, select: { id: true } })),
    affiliates: await ids(prisma.institution.findMany({ where: { parentId: sourceId }, select: { id: true } })),
    representatives: await ids(prisma.institutionRepresentative.findMany({ where: { institutionId: sourceId }, select: { id: true } })),
    roleAssignments: await ids(prisma.roleAssignment.findMany({ where: { scopeType: "INSTITUTION", scopeId: sourceId }, select: { id: true } })),
    invitations: await ids(prisma.tournamentInvitation.findMany({ where: { institutionId: sourceId }, select: { id: true } })),
    delegations: await ids(prisma.delegation.findMany({ where: { institutionId: sourceId }, select: { id: true } })),
    documents: await ids(prisma.institutionDocument.findMany({ where: { institutionId: sourceId }, select: { id: true } })),
    mappings: await ids(prisma.institutionNameMapping.findMany({ where: { institutionId: sourceId }, select: { id: true } })),
  };
  const names = [{ name: src.officialName, n: src.normalizedName }, ...src.aliases.map((a) => ({ name: a.name, n: a.normalizedName }))];
  await prisma.$transaction([
    prisma.student.updateMany({ where: { id: { in: moved.students } }, data: { institutionId: targetId } }),
    prisma.team.updateMany({ where: { id: { in: moved.teams } }, data: { institutionId: targetId } }),
    prisma.staffUser.updateMany({ where: { id: { in: moved.staff } }, data: { institutionId: targetId } }),
    prisma.tournament.updateMany({ where: { id: { in: moved.tournaments } }, data: { hostInstitutionId: targetId } }),
    prisma.college.updateMany({ where: { id: { in: moved.colleges } }, data: { institutionId: targetId } }),
    prisma.institution.updateMany({ where: { id: { in: moved.affiliates } }, data: { parentId: targetId } }),
    prisma.institutionRepresentative.updateMany({ where: { id: { in: moved.representatives } }, data: { institutionId: targetId } }),
    prisma.roleAssignment.updateMany({ where: { id: { in: moved.roleAssignments } }, data: { scopeId: targetId } }),
    prisma.tournamentInvitation.updateMany({ where: { id: { in: moved.invitations } }, data: { institutionId: targetId } }),
    prisma.delegation.updateMany({ where: { id: { in: moved.delegations } }, data: { institutionId: targetId } }),
    prisma.institutionDocument.updateMany({ where: { id: { in: moved.documents } }, data: { institutionId: targetId } }),
    prisma.institutionNameMapping.updateMany({ where: { id: { in: moved.mappings } }, data: { institutionId: targetId } }),
    prisma.institution.update({ where: { id: sourceId }, data: { status: "MERGED", mergedIntoId: targetId, statusReason: reason } }),
    prisma.institutionMerge.create({ data: { sourceId, targetId, reason, moved: JSON.stringify(moved), actorId: actor.id, actorName: actor.name } }),
  ]);
  for (const x of names) {
    if (x.n === tgt.normalizedName) continue;
    await prisma.institutionAlias.upsert({ where: { institutionId_normalizedName: { institutionId: targetId, normalizedName: x.n } }, create: { institutionId: targetId, name: x.name, normalizedName: x.n, source: "MERGE", createdById: actor.id }, update: {} });
  }
  const counts = Object.fromEntries(Object.entries(moved).map(([k, v]) => [k, v.length]));
  await logEvent({ entityType: "INSTITUTION", entityId: sourceId, institutionId: sourceId, action: "MERGED", fromStatus: src.status, toStatus: "MERGED", reason, actor, details: { into: targetId, moved: counts } });
  await logEvent({ entityType: "INSTITUTION", entityId: targetId, institutionId: targetId, action: "MERGE_RECEIVED", reason, actor, details: { from: sourceId, moved: counts } });
  await audit({ actor, action: "INSTITUTION_MERGED", entityType: "Institution", entityId: targetId, reason, summary: `${src.officialName} merged into ${tgt.officialName}`, details: { institutionId: targetId, sourceId, moved: counts }, ip });
  return { moved: counts };
}

// ---------------------------------------------------------------- registry listing (paginated)
export type RegistryFilter = { q?: string; type?: string; status?: string; country?: string; state?: string; city?: string; parentId?: string; page?: number; pageSize?: number };
export async function listInstitutions(f: RegistryFilter) {
  const pageSize = Math.min(Math.max(f.pageSize ?? 25, 5), 100);
  const page = Math.max(f.page ?? 1, 1);
  const q = f.q?.trim().slice(0, 80);
  const nq = q ? normaliseInstitutionName(q) : "";
  const where = {
    ...(f.status ? { status: f.status } : { status: { not: "MERGED" } }),
    ...(f.type ? { type: f.type } : {}),
    ...(f.country ? { country: f.country } : {}),
    ...(f.state ? { state: f.state } : {}),
    ...(f.city ? { city: f.city } : {}),
    ...(f.parentId ? { parentId: f.parentId } : {}),
    ...(q ? { OR: [{ normalizedName: { contains: nq } }, { officialName: { contains: q } }, { shortName: { contains: q } }, { aliases: { some: { normalizedName: { contains: nq } } } }, { city: { contains: q } }] } : {}),
  };
  const [total, rows] = await Promise.all([
    prisma.institution.count({ where }),
    prisma.institution.findMany({ where, orderBy: [{ officialName: "asc" }], skip: (page - 1) * pageSize, take: pageSize, include: { parent: { select: { id: true, officialName: true } }, _count: { select: { representatives: { where: { status: "APPROVED" } }, delegations: true } } } }),
  ]);
  return { total, page, pageSize, pages: Math.max(1, Math.ceil(total / pageSize)), rows };
}

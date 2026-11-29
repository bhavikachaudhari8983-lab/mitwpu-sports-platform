// Linking institution names typed in older records to registry institutions — reviewed, never guessed.
//
//  1. scanLegacyNames() collects every distinct typed name (athletes' university, legacy colleges, teams' college,
//     team managers' institution, tournaments' host) into InstitutionNameMapping rows with counts, and suggests
//     registry matches. Nothing is linked by the scan.
//  2. An administrator resolves each row: map to an existing institution, create a new (pending) institution from it,
//     or ignore it. Mapping links the records (sets institutionId where it is empty) and lists exactly which rows it
//     changed, so undoMapping() can put them back. The typed text is never changed.
// (Relative imports only.)
import { prisma } from "./prisma";
import { ApiError } from "./api";
import { audit, type Actor } from "./audit";
import { can } from "./permissions";
import { createInstitution, findSimilar, logEvent, normaliseInstitutionName, type InstitutionType } from "./institutions";

type StaffActor = Extract<Actor, { type: "STAFF" }>;
type Applied = { students: string[]; colleges: string[]; teams: string[]; staff: string[]; tournaments: string[] };

async function legacyRecords() {
  const [students, colleges, teams, staff, tournaments] = await Promise.all([
    prisma.student.findMany({ where: { universityName: { not: null } }, select: { id: true, universityName: true, institutionId: true } }),
    prisma.college.findMany({ select: { id: true, name: true, institutionId: true } }),
    prisma.team.findMany({ where: { collegeName: { not: null } }, select: { id: true, collegeName: true, institutionId: true } }),
    prisma.staffUser.findMany({ where: { institution: { not: null } }, select: { id: true, institution: true, institutionId: true } }),
    prisma.tournament.findMany({ where: { hostInstitution: { not: null } }, select: { id: true, hostInstitution: true, hostInstitutionId: true } }),
  ]);
  return [
    ...students.map((r) => ({ table: "students" as const, field: "Student.universityName", id: r.id, text: r.universityName!, linked: !!r.institutionId })),
    ...colleges.map((r) => ({ table: "colleges" as const, field: "College.name", id: r.id, text: r.name, linked: !!r.institutionId })),
    ...teams.map((r) => ({ table: "teams" as const, field: "Team.collegeName", id: r.id, text: r.collegeName!, linked: !!r.institutionId })),
    ...staff.map((r) => ({ table: "staff" as const, field: "StaffUser.institution", id: r.id, text: r.institution!, linked: !!r.institutionId })),
    ...tournaments.map((r) => ({ table: "tournaments" as const, field: "Tournament.hostInstitution", id: r.id, text: r.hostInstitution!, linked: !!r.hostInstitutionId })),
  ];
}

/** Read-only collection + suggestions. Returns how many names need review. */
export async function scanLegacyNames(actor: Actor) {
  const recs = await legacyRecords();
  const groups = new Map<string, { text: string; sources: Record<string, number>; count: number }>();
  for (const r of recs) {
    const n = normaliseInstitutionName(r.text);
    if (!n) continue;
    const g = groups.get(n) ?? { text: r.text.trim(), sources: {}, count: 0 };
    g.sources[r.field] = (g.sources[r.field] ?? 0) + 1;
    g.count++;
    groups.set(n, g);
  }
  let suggested = 0, unresolved = 0;
  for (const [n, g] of groups) {
    const existing = await prisma.institutionNameMapping.findUnique({ where: { normalizedText: n } });
    if (existing && (existing.status === "MAPPED" || existing.status === "IGNORED")) {
      await prisma.institutionNameMapping.update({ where: { id: existing.id }, data: { sources: JSON.stringify(g.sources), recordCount: g.count } });
      continue;
    }
    const similar = await findSimilar(g.text, { threshold: 0.6, limit: 5 });
    const status = similar.length ? "SUGGESTED" : "UNRESOLVED";
    if (status === "SUGGESTED") suggested++; else unresolved++;
    await prisma.institutionNameMapping.upsert({
      where: { normalizedText: n },
      create: { sourceText: g.text, normalizedText: n, sources: JSON.stringify(g.sources), recordCount: g.count, status, suggestions: JSON.stringify(similar.map((s) => ({ id: s.id, name: s.officialName, score: s.score }))) },
      update: { sources: JSON.stringify(g.sources), recordCount: g.count, status, suggestions: JSON.stringify(similar.map((s) => ({ id: s.id, name: s.officialName, score: s.score }))) },
    });
  }
  const summary = { names: groups.size, records: recs.length, alreadyLinked: recs.filter((r) => r.linked).length, suggested, unresolved };
  if (actor.type === "STAFF") await audit({ actor, action: "INSTITUTION_MAPPING", summary: `Institution names scanned: ${summary.names} distinct names in ${summary.records} records (${suggested} with suggestions, ${unresolved} without)`, details: summary });
  return summary;
}

async function needAdmin(actor: StaffActor) {
  if (!(await can(actor, "institutions.create"))) throw new ApiError(403, "You do not have permission to do this.");
}

/** Links every still-unlinked record whose typed name matches this mapping. */
async function apply(normalizedText: string, institutionId: string): Promise<Applied> {
  const recs = (await legacyRecords()).filter((r) => !r.linked && normaliseInstitutionName(r.text) === normalizedText);
  const by = (t: keyof Applied) => recs.filter((r) => r.table === t).map((r) => r.id);
  const applied: Applied = { students: by("students"), colleges: by("colleges"), teams: by("teams"), staff: by("staff"), tournaments: by("tournaments") };
  await prisma.$transaction([
    prisma.student.updateMany({ where: { id: { in: applied.students }, institutionId: null }, data: { institutionId } }),
    prisma.college.updateMany({ where: { id: { in: applied.colleges }, institutionId: null }, data: { institutionId } }),
    prisma.team.updateMany({ where: { id: { in: applied.teams }, institutionId: null }, data: { institutionId } }),
    prisma.staffUser.updateMany({ where: { id: { in: applied.staff }, institutionId: null }, data: { institutionId } }),
    prisma.tournament.updateMany({ where: { id: { in: applied.tournaments }, hostInstitutionId: null }, data: { hostInstitutionId: institutionId } }),
  ]);
  return applied;
}

export async function mapToInstitution(mappingId: string, institutionId: string, actor: StaffActor, ip: string | null) {
  await needAdmin(actor);
  const m = await prisma.institutionNameMapping.findUnique({ where: { id: mappingId } });
  if (!m) throw new ApiError(404, "Name not found.");
  if (m.status === "MAPPED") throw new ApiError(409, "This name is already linked. Undo it first to change it.");
  const inst = await prisma.institution.findUnique({ where: { id: institutionId } });
  if (!inst || inst.status === "MERGED") throw new ApiError(404, "Institution not found.");
  // The typed name becomes an alias, so future matching finds it.
  if (m.normalizedText !== inst.normalizedName) {
    const elsewhere = await prisma.institutionAlias.findFirst({ where: { normalizedName: m.normalizedText, institutionId: { not: institutionId } } });
    if (elsewhere) throw new ApiError(409, "This name is already an alias of another institution.");
    await prisma.institutionAlias.upsert({ where: { institutionId_normalizedName: { institutionId, normalizedName: m.normalizedText } }, create: { institutionId, name: m.sourceText, normalizedName: m.normalizedText, source: "LEGACY_MAPPING", createdById: actor.id }, update: {} });
  }
  const applied = await apply(m.normalizedText, institutionId);
  const counts = Object.fromEntries(Object.entries(applied).map(([k, v]) => [k, v.length]));
  await prisma.institutionNameMapping.update({ where: { id: m.id }, data: { status: "MAPPED", institutionId, applied: JSON.stringify(applied), decidedById: actor.id, decidedAt: new Date() } });
  await logEvent({ entityType: "MAPPING", entityId: m.id, institutionId, action: "MAPPED", actor, details: { name: m.sourceText, linked: counts } });
  await audit({ actor, action: "INSTITUTION_MAPPING", entityType: "Institution", entityId: institutionId, summary: `“${m.sourceText}” linked to ${inst.officialName} (${Object.values(counts).reduce((a, b) => a + b, 0)} records)`, details: { institutionId, counts }, ip });
  return counts;
}

/** Creates a pending institution from a typed name (after the duplicate check), then links it. */
export async function createFromName(mappingId: string, type: InstitutionType, acknowledgeDuplicates: boolean, actor: StaffActor, ip: string | null) {
  await needAdmin(actor);
  const m = await prisma.institutionNameMapping.findUnique({ where: { id: mappingId } });
  if (!m) throw new ApiError(404, "Name not found.");
  if (m.status === "MAPPED") throw new ApiError(409, "This name is already linked.");
  const inst = await createInstitution({ officialName: m.sourceText, type, status: "PENDING_VERIFICATION" }, { acknowledgeDuplicates }, actor, ip);
  return { institutionId: inst.id, counts: await mapToInstitution(mappingId, inst.id, actor, ip) };
}

export async function ignoreName(mappingId: string, actor: StaffActor, ip: string | null) {
  await needAdmin(actor);
  const m = await prisma.institutionNameMapping.findUnique({ where: { id: mappingId } });
  if (!m) throw new ApiError(404, "Name not found.");
  if (m.status === "MAPPED") throw new ApiError(409, "Undo the link first.");
  await prisma.institutionNameMapping.update({ where: { id: m.id }, data: { status: "IGNORED", decidedById: actor.id, decidedAt: new Date() } });
  await logEvent({ entityType: "MAPPING", entityId: m.id, action: "IGNORED", actor, details: { name: m.sourceText } });
  void ip;
}

/** Puts back exactly the links this mapping made (only where they still point to the same institution). */
export async function undoMapping(mappingId: string, actor: StaffActor, ip: string | null) {
  await needAdmin(actor);
  const m = await prisma.institutionNameMapping.findUnique({ where: { id: mappingId } });
  if (!m) throw new ApiError(404, "Name not found.");
  if (m.status === "IGNORED") {
    await prisma.institutionNameMapping.update({ where: { id: m.id }, data: { status: "UNRESOLVED", decidedById: null, decidedAt: null } });
    return;
  }
  if (m.status !== "MAPPED" || !m.institutionId) throw new ApiError(409, "This name isn't linked.");
  const a: Applied = JSON.parse(m.applied ?? "{}");
  const iid = m.institutionId;
  await prisma.$transaction([
    prisma.student.updateMany({ where: { id: { in: a.students ?? [] }, institutionId: iid }, data: { institutionId: null } }),
    prisma.college.updateMany({ where: { id: { in: a.colleges ?? [] }, institutionId: iid }, data: { institutionId: null } }),
    prisma.team.updateMany({ where: { id: { in: a.teams ?? [] }, institutionId: iid }, data: { institutionId: null } }),
    prisma.staffUser.updateMany({ where: { id: { in: a.staff ?? [] }, institutionId: iid }, data: { institutionId: null } }),
    prisma.tournament.updateMany({ where: { id: { in: a.tournaments ?? [] }, hostInstitutionId: iid }, data: { hostInstitutionId: null } }),
    prisma.institutionNameMapping.update({ where: { id: m.id }, data: { status: "UNRESOLVED", institutionId: null, applied: null, decidedById: actor.id, decidedAt: new Date() } }),
  ]);
  await logEvent({ entityType: "MAPPING", entityId: m.id, institutionId: iid, action: "UNDONE", actor, details: { name: m.sourceText } });
  await audit({ actor, action: "INSTITUTION_MAPPING", entityType: "Institution", entityId: iid, summary: `Link of “${m.sourceText}” undone`, details: { institutionId: iid }, ip });
}

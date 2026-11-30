// Tournament configuration (public details, rules, documents, fee, age cut-off) and staff assignments.
// (Relative imports only.)
import { prisma } from "./prisma";
import { ApiError } from "./api";
import { audit, type Actor } from "./audit";
import { DOC_TYPES } from "./constants";
import { TOURNAMENT_ROLES, type TournamentRole } from "./permissions";
import { assignRole } from "./role-assignments";

export const CONFIG_FIELDS = [
  "description", "venueText", "timezone", "rulesText", "termsText", "withdrawalPolicy", "disqualificationRules",
  "organisingCommittee", "sponsorsText", "contactName", "contactEmail", "contactPhone", "emergencyInfo",
  "requiredDocs", "entryFee", "ageCutoffDate",
] as const;
export type ConfigField = (typeof CONFIG_FIELDS)[number];
export type ConfigInput = Partial<Record<ConfigField, string | number | null>>;

/** Validates and saves configuration. Records old and new values of every changed field in the audit log. */
export async function updateTournamentConfig(id: string, input: ConfigInput, actor: Actor, ip: string | null) {
  const old = await prisma.tournament.findUnique({ where: { id } });
  if (!old) throw new ApiError(404, "Tournament not found");
  const data: Record<string, string | number | null> = {};
  for (const k of CONFIG_FIELDS) {
    if (!(k in input)) continue;
    let v = input[k];
    if (typeof v === "string") v = v.trim() || null;
    data[k] = v ?? null;
  }
  if (data.timezone === null) delete data.timezone;
  if (data.contactEmail && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(data.contactEmail))) throw new ApiError(400, "Enter a valid contact email.", { contactEmail: "Invalid email" });
  if (data.ageCutoffDate && !/^\d{4}-\d{2}-\d{2}$/.test(String(data.ageCutoffDate))) throw new ApiError(400, "Enter the age cut-off as a date.", { ageCutoffDate: "Use a date" });
  if (data.entryFee != null) {
    const n = Number(data.entryFee);
    if (!Number.isInteger(n) || n < 0 || n > 100000) throw new ApiError(400, "Entry fee must be a whole number of rupees (0–1,00,000).", { entryFee: "0–100000" });
    data.entryFee = n;
  }
  if (data.requiredDocs) {
    const docs = String(data.requiredDocs).split(",").map((d) => d.trim()).filter(Boolean);
    const bad = docs.filter((d) => !(DOC_TYPES as readonly string[]).includes(d));
    if (bad.length) throw new ApiError(400, `Unknown document type: ${bad.join(", ")}`, { requiredDocs: "Unknown type" });
    data.requiredDocs = docs.join(",") || null;
  }
  const before: Record<string, unknown> = {};
  const after: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) {
    const was = (old as Record<string, unknown>)[k] ?? null;
    if (was !== v) {
      before[k] = was;
      after[k] = v;
    }
  }
  if (!Object.keys(after).length) return old;
  const t = await prisma.tournament.update({ where: { id }, data });
  await audit({ actor, action: "TOURNAMENT_CHANGED", entityType: "Tournament", entityId: id, summary: `${t.name}: configuration updated (${Object.keys(after).join(", ")})`, before, after, ip });
  return t;
}

/** Gives a staff member a tournament role (see role-assignments.ts for the safeguards). */
export async function assignTournamentStaff(tournamentId: string, staffId: string, role: TournamentRole, courtId: string | null, actor: Actor & { type: "STAFF" }, ip: string | null) {
  if (!(TOURNAMENT_ROLES as readonly string[]).includes(role)) throw new ApiError(400, "Unknown role");
  return assignRole({ tournamentId, staffId, role, courtId }, actor, ip);
}

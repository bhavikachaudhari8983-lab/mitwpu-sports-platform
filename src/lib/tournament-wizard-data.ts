// Everything the creation / edit wizard needs, in plain data. (Server only.)
import { prisma } from "./prisma";
import { can, isGlobalAdmin, ROLE_INFO, TOURNAMENT_ROLES, type PermissionSubject } from "./permissions";
import { SCOPE_LABEL, TOURNAMENT_SCOPES } from "./tournaments";
import { listAssignments } from "./role-assignments";
import { CATEGORY_LABEL, COMPETITION_TYPE_LABEL, COMPETITION_TYPES, TOURNAMENT_CATEGORIES, VISIBILITIES, VISIBILITY_INFO, publishProblems, toLocalInZone } from "./tournament-workflows";
import { fromLegacyStatus } from "./tournament-lifecycle";
import type { WizardProps } from "@/components/tournaments/lifecycle-panels";

export async function wizardProps(tournamentId: string | null, step: number, viewer: PermissionSubject): Promise<WizardProps> {
  const t = tournamentId ? await prisma.tournament.findUnique({ where: { id: tournamentId }, include: { sports: true, venues: { where: { active: true } }, events: { include: { sport: true } } } }) : null;
  const [sports, venues, institutions, staff] = await Promise.all([
    prisma.sport.findMany({ where: { active: true }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    prisma.venue.findMany({ where: { active: true }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    prisma.institution.findMany({ where: { status: { notIn: ["MERGED", "ARCHIVED", "REJECTED"] } }, orderBy: { officialName: "asc" }, select: { id: true, officialName: true, status: true } }),
    prisma.staffUser.findMany({ where: { status: "ACTIVE", active: true, role: { notIn: ["TEAM_MANAGER", "REPRESENTATIVE"] } }, orderBy: { name: "asc" }, select: { id: true, name: true, role: true } }),
  ]);
  const tz = t?.timezone ?? "Asia/Kolkata";
  const stage = t ? fromLegacyStatus(t.status, t.registrationClosesAt) : "DRAFT";
  const assignments = t ? await listAssignments({ tournamentId: t.id }) : [];
  const year = new Date().getFullYear();
  return {
    tournamentId: t?.id ?? null, startStep: step, isAdmin: isGlobalAdmin(viewer), published: !!t && !["DRAFT", "UNDER_REVIEW"].includes(stage),
    initial: {
      name: t?.name ?? "", shortName: t?.shortName ?? "", code: t?.code ?? "", description: t?.description ?? "", edition: t?.edition ?? "", season: t?.season ?? `${year}-${String((year + 1) % 100).padStart(2, "0")}`, category: t?.category ?? "",
      sportIds: t?.sports.map((s) => s.sportId) ?? [], scope: t?.scope ?? "INTERNAL", competitionType: t?.competitionType ?? "", hostInstitutionId: t?.hostInstitutionId ?? "", governingBody: t?.governingBody ?? "", formatSummary: t?.formatSummary ?? "",
      startDate: t?.startDate ?? "", endDate: t?.endDate ?? "", registrationOpensAt: toLocalInZone(t?.registrationOpensAt, tz), registrationClosesAt: toLocalInZone(t?.registrationClosesAt, tz), timezone: tz, hasRegistration: t?.hasRegistration ?? true,
      primaryVenueId: t?.venues.find((v) => v.isPrimary)?.venueId ?? "", additionalVenueIds: t?.venues.filter((v) => !v.isPrimary).map((v) => v.venueId) ?? [], venueDetails: t?.venues.find((v) => v.isPrimary)?.details ?? "", venueText: t?.venueText ?? "",
      visibility: t?.visibility ?? "PRIVATE", requiresApproval: t?.requiresApproval ?? false, participantLimit: t?.participantLimit != null ? String(t.participantLimit) : "", teamLimit: t?.teamLimit != null ? String(t.teamLimit) : "",
    },
    sports: sports.map((s) => ({ value: s.id, label: s.name })), venues: venues.map((v) => ({ value: v.id, label: v.name })),
    institutions: institutions.map((i) => ({ value: i.id, label: `${i.officialName}${i.status !== "VERIFIED" ? ` (${i.status.toLowerCase().replace("_", " ")})` : ""}` })),
    categories: TOURNAMENT_CATEGORIES.map((c) => ({ value: c, label: CATEGORY_LABEL[c] })), competitionTypes: COMPETITION_TYPES.map((c) => ({ value: c, label: COMPETITION_TYPE_LABEL[c] })),
    scopes: TOURNAMENT_SCOPES.map((s) => ({ value: s, label: SCOPE_LABEL[s] })), visibilities: VISIBILITIES.map((v) => ({ value: v, label: VISIBILITY_INFO[v].label, hint: VISIBILITY_INFO[v].description })),
    staff: staff.map((s) => ({ value: s.id, label: `${s.name} (${s.role.toLowerCase().replace("_", " ")})` })), roles: TOURNAMENT_ROLES.map((r) => ({ value: r, label: ROLE_INFO[r].label })),
    assignments: assignments.map((a) => ({ id: a.id, label: `${a.staffName} · ${a.roleLabel}${a.scopeType === "COURT" ? ` · ${a.scopeLabel}` : ""}` })),
    events: t?.events.map((e) => ({ id: e.id, label: `${e.sport.name} · ${e.name}` })) ?? [],
    config: { requiredDocs: t?.requiredDocs ?? "", rulesText: t?.rulesText ?? "", contactName: t?.contactName ?? "", contactEmail: t?.contactEmail ?? "", organisingCommittee: t?.organisingCommittee ?? "" },
    problems: t ? await publishProblems(t.id) : ["save the basic information"],
    canPublish: !!t && (stage === "APPROVED" || (stage === "DRAFT" && !t.requiresApproval)) && (await can(viewer, "tournaments.publish", { tournamentId: t.id })),
    canSubmit: !!t && stage === "DRAFT" && t.requiresApproval && (await can(viewer, "tournaments.submit_approval", { tournamentId: t.id })),
  };
}

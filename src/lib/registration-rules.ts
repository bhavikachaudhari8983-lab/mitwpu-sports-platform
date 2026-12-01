// What a tournament allows (Part 5), read from its Part 4 settings — never hardcoded: registration methods, the window
// and late registration, which institutions may take part, and capacity. Capacity is checked inside a transaction that
// first locks the tournament row, so two people can't take the last place at the same time.
// (Relative imports only.)
import type { Prisma, Tournament } from "@prisma/client";
import { prisma } from "./prisma";
import { ApiError } from "./api";
import { effectiveConfig, type ConfigSnapshot } from "./tournament-config-versions";
import { registrationWindowProblem, EXTERNAL_SCOPES } from "./tournaments";
import { fromLegacyStatus } from "./tournament-lifecycle";
import { parseLocalInZone } from "./tournament-workflows";
import { HOLDING, type Kind } from "./registration-workflow";

export type RegistrationSettings = ConfigSnapshot["sections"]["registration"];
export type Context = { t: Tournament; config: ConfigSnapshot; version: number | null; reg: RegistrationSettings; modes: string[] };

export async function contextOf(tournamentId: string): Promise<Context> {
  const t = await prisma.tournament.findUnique({ where: { id: tournamentId } });
  if (!t) throw new ApiError(404, "Tournament not found.");
  const { config, version } = await effectiveConfig(tournamentId);
  const reg = config.sections.registration;
  return { t, config: { ...config, formFields: config.formFields ?? [] }, version, reg, modes: effectiveModes(t, reg) };
}

/** Registration methods in force. Never configured = what tournaments allowed before Part 5: athletes and teams
 *  register directly, and external tournaments also take entries through institution delegations. */
export function effectiveModes(t: Pick<Tournament, "scope">, reg: RegistrationSettings): string[] {
  if (reg.modes?.length) return reg.modes;
  return (EXTERNAL_SCOPES as readonly string[]).includes(t.scope) ? ["INDIVIDUAL", "TEAM", "DELEGATION"] : ["INDIVIDUAL", "TEAM"];
}
export const MODE_REFUSAL: Record<string, string> = {
  INDIVIDUAL: "This tournament doesn't take individual registrations.",
  TEAM: "This tournament doesn't take team registrations.",
  DELEGATION: "This tournament doesn't take registrations through institution delegations.",
};
export function assertMode(ctx: Context, mode: "INDIVIDUAL" | "TEAM" | "DELEGATION") {
  // Invitation-only tournaments take registrations only through invited institutions (checked per institution).
  const ok = ctx.modes.includes(mode) || (mode === "DELEGATION" && ctx.modes.includes("INVITATION"));
  if (!ok) throw new ApiError(409, MODE_REFUSAL[mode]);
}

/** Is registration open now? `late` = inside the configured late-registration window after the normal deadline. */
export function windowState(ctx: Pick<Context, "t" | "reg">, now = new Date()): { problem: string | null; late: boolean; lateUntil: Date | null } {
  const { t, reg } = ctx;
  if (!t.hasRegistration) return { problem: `${t.name} has no registration stage.`, late: false, lateUntil: null };
  const problem = registrationWindowProblem(t, now);
  let lateUntil: Date | null = null;
  try { lateUntil = reg.lateRegistrationAllowed ? parseLocalInZone(reg.lateRegistrationDeadline ?? null, t.timezone) : null; } catch { lateUntil = null; }
  if (!problem) return { problem: null, late: false, lateUntil };
  // Late registration: only after the normal deadline has passed, only before the late deadline, and only while the
  // tournament is otherwise taking or has just closed registrations (never when cancelled, paused or finished).
  const stage = fromLegacyStatus(t.status, t.registrationClosesAt, now);
  if (lateUntil && t.registrationClosesAt && now > t.registrationClosesAt && now <= lateUntil && ["REGISTRATION_OPEN", "REGISTRATION_CLOSED"].includes(stage) && t.visibility !== "PRIVATE") {
    return { problem: null, late: true, lateUntil };
  }
  return { problem, late: false, lateUntil };
}
export function assertOpen(ctx: Context, now = new Date()) {
  const w = windowState(ctx, now);
  if (w.problem) throw new ApiError(409, w.problem);
  return w;
}

/** Tournament closed for any registration activity (applicant or reviewer). */
export function tournamentClosedProblem(t: Pick<Tournament, "status" | "registrationClosesAt" | "name">): string | null {
  const stage = fromLegacyStatus(t.status, t.registrationClosesAt);
  if (stage === "CANCELLED") return `${t.name} has been cancelled.`;
  if (stage === "ARCHIVED") return `${t.name} is archived; its registrations are kept as they were.`;
  return null;
}

/**
 * May this institution take part? Returns the active delegation to link when there is one.
 * `host` = the athlete/team belongs to the host university. Every check reads the tournament's settings.
 */
export async function institutionCheck(ctx: Context, institutionId: string | null, host: boolean): Promise<{ problem: string | null; delegationId: string | null }> {
  const { t, config, modes } = ctx;
  const p = config.sections.participation;
  const internal = !(EXTERNAL_SCOPES as readonly string[]).includes(t.scope);
  const isHost = host || (!!institutionId && institutionId === t.hostInstitutionId);
  if (internal) return { problem: isHost ? null : `${t.name} is for MIT-WPU students only.`, delegationId: null };
  if (isHost) return { problem: null, delegationId: institutionId ? (await activeDelegation(t.id, institutionId))?.id ?? null : null };
  const restricted = p.invitationRequired || p.delegationRequired || p.institutionApprovalRequired || p.allowedInstitutionIds.length > 0 || p.eligibleInstitutionTypes.length > 0 || modes.includes("INVITATION");
  if (!institutionId) return { problem: restricted ? "Your institution isn't linked to the institution registry yet, so this tournament can't check it. Ask your sports office." : null, delegationId: null };
  const inst = await prisma.institution.findUnique({ where: { id: institutionId }, select: { status: true, type: true, officialName: true } });
  if (!inst) return { problem: "Your institution isn't in the registry.", delegationId: null };
  if (["SUSPENDED", "ARCHIVED", "MERGED", "REJECTED"].includes(inst.status)) return { problem: `${inst.officialName} can't register right now (institution ${inst.status.toLowerCase()}).`, delegationId: null };
  if (p.institutionApprovalRequired && inst.status !== "VERIFIED") return { problem: `${inst.officialName} must be verified by the sports office before it can take part.`, delegationId: null };
  if (p.allowedInstitutionIds.length && !p.allowedInstitutionIds.includes(institutionId)) return { problem: `${inst.officialName} isn't one of the institutions taking part in ${t.name}.`, delegationId: null };
  if (p.eligibleInstitutionTypes.length && !p.eligibleInstitutionTypes.includes(inst.type as never)) return { problem: `${t.name} isn't open to this type of institution.`, delegationId: null };
  if (p.invitationRequired || modes.includes("INVITATION")) {
    const inv = await prisma.tournamentInvitation.findUnique({ where: { tournamentId_institutionId: { tournamentId: t.id, institutionId } }, select: { status: true } });
    if (inv?.status !== "ACCEPTED") return { problem: `${t.name} is by invitation: ${inst.officialName} needs an accepted invitation first.`, delegationId: null };
  }
  const d = await activeDelegation(t.id, institutionId);
  if (p.delegationRequired && !d) return { problem: `${inst.officialName} must start its delegation for ${t.name} before registrations can be made.`, delegationId: null };
  return { problem: null, delegationId: d?.id ?? null };
}
export async function activeDelegation(tournamentId: string, institutionId: string) {
  return prisma.delegation.findFirst({ where: { tournamentId, institutionId, status: { notIn: ["WITHDRAWN", "CANCELLED", "REJECTED", "SUSPENDED"] } }, select: { id: true, status: true } });
}

// ---------------------------------------------------------------- capacity (always inside a transaction)
/** Takes the tournament's row lock until the transaction ends. Every capacity-checked change calls this first. */
export async function lockTournament(tx: Prisma.TransactionClient, tournamentId: string) {
  await tx.tournament.update({ where: { id: tournamentId }, data: { registrationSeq: { increment: 1 } } });
}

/** The first configured limit this registration would exceed, or null. Counts only places held (submitted, in review,
 *  approved); `self` is excluded so re-checks of an existing registration don't count it twice. */
export async function capacityProblem(tx: Prisma.TransactionClient, ctx: Context, s: { kind: Kind; id: string; eventId: string; institutionId: string | null; studentId: string | null }, eventMax: number | null): Promise<string | null> {
  const { reg, t } = ctx;
  const holding = { in: [...HOLDING] };
  const entryWhere = { tournamentId: t.id, status: holding, ...(s.kind === "entry" ? { NOT: { id: s.id } } : {}) };
  const teamWhere = { tournamentId: t.id, status: holding, ...(s.kind === "team" ? { NOT: { id: s.id } } : {}) };
  if (eventMax != null) {
    const n = s.kind === "entry" ? await tx.registration.count({ where: { ...entryWhere, eventId: s.eventId } }) : await tx.team.count({ where: { ...teamWhere, eventId: s.eventId } });
    if (n >= eventMax) return `This event is full (${eventMax} ${s.kind === "team" ? "teams" : "entries"}).`;
  }
  if (reg.registrationCapacity) {
    const n = (await tx.registration.count({ where: entryWhere })) + (await tx.team.count({ where: teamWhere }));
    if (n >= reg.registrationCapacity) return `The tournament has reached its registration limit (${reg.registrationCapacity}).`;
  }
  if (s.kind === "team" && reg.teamCapacity && (await tx.team.count({ where: teamWhere })) >= reg.teamCapacity) return `The tournament has reached its team limit (${reg.teamCapacity}).`;
  if (s.kind === "entry" && s.studentId && reg.participantCapacity) {
    const others = await tx.registration.findMany({ where: entryWhere, distinct: ["studentId"], select: { studentId: true } });
    if (!others.some((o) => o.studentId === s.studentId) && others.length >= reg.participantCapacity) return `The tournament has reached its participant limit (${reg.participantCapacity}).`;
  }
  if (s.institutionId) {
    if (s.kind === "entry" && s.studentId && reg.perInstitutionParticipants) {
      const others = await tx.registration.findMany({ where: { ...entryWhere, institutionId: s.institutionId }, distinct: ["studentId"], select: { studentId: true } });
      if (!others.some((o) => o.studentId === s.studentId) && others.length >= reg.perInstitutionParticipants) return `Your institution has reached its participant limit (${reg.perInstitutionParticipants}).`;
    }
    if (s.kind === "team" && reg.perInstitutionTeams && (await tx.team.count({ where: { ...teamWhere, institutionId: s.institutionId } })) >= reg.perInstitutionTeams) return `Your institution has reached its team limit (${reg.perInstitutionTeams}).`;
    if (reg.institutionCapacity) {
      const inst = new Set([
        ...(await tx.registration.findMany({ where: entryWhere, distinct: ["institutionId"], select: { institutionId: true } })).map((r) => r.institutionId),
        ...(await tx.team.findMany({ where: teamWhere, distinct: ["institutionId"], select: { institutionId: true } })).map((r) => r.institutionId),
      ].filter(Boolean));
      if (!inst.has(s.institutionId) && inst.size >= reg.institutionCapacity) return `The tournament has reached its limit of ${reg.institutionCapacity} institutions.`;
    }
  }
  return null;
}

/** Events per athlete in this tournament (drafts included, closed ones not), against the configured maximum. */
export async function eventsPerParticipantProblem(ctx: Context, studentId: string, excludeId?: string): Promise<string | null> {
  const max = ctx.reg.maxEventsPerParticipant;
  if (!max) return null;
  const n = await prisma.registration.count({ where: { tournamentId: ctx.t.id, studentId, status: { notIn: ["REJECTED", "WITHDRAWN", "CANCELLED", "DISQUALIFIED"] }, ...(excludeId ? { NOT: { id: excludeId } } : {}) } });
  return n >= max ? `You can enter at most ${max} event${max === 1 ? "" : "s"} in ${ctx.t.name}.` : null;
}

/** Waitlist position (1 = next in line) within the event. */
export async function waitlistPosition(s: { kind: Kind; id: string; eventId: string; waitlistPriority: number; waitlistedAt: Date | null }): Promise<number | null> {
  if (!s.waitlistedAt) return null;
  const where = { eventId: s.eventId, status: "WAITLISTED", NOT: { id: s.id }, OR: [{ waitlistPriority: { gt: s.waitlistPriority } }, { waitlistPriority: s.waitlistPriority, waitlistedAt: { lt: s.waitlistedAt } }] };
  const ahead = s.kind === "entry" ? await prisma.registration.count({ where }) : await prisma.team.count({ where });
  return ahead + 1;
}

// Tournament lifecycle: the stages a real tournament moves through, which moves are allowed, and the permanent
// history of every move. (Relative imports only: also used by the seed, scripts and tests.)
import { prisma } from "./prisma";
import { ApiError } from "./api";
import { audit, type Actor } from "./audit";

/** The main path, in order. A tournament normally moves one stage forward at a time. */
export const MAIN_PATH = [
  "DRAFT",
  "PUBLISHED",
  "REGISTRATION_OPEN",
  "REGISTRATION_CLOSED",
  "VERIFICATION",
  "PARTICIPANTS_CONFIRMED",
  "FIXTURES_GENERATED",
  "TOURNAMENT_IN_PROGRESS",
  "COMPLETED",
  "RESULTS_VERIFIED",
  "CERTIFICATES_ISSUED",
  "ARCHIVED",
] as const;

/** Side states. SUSPENDED and POSTPONED remember where to resume; CANCELLED is final (except un-cancel by an admin). */
export const SIDE_STATES = ["SUSPENDED", "POSTPONED", "CANCELLED"] as const;

export const LIFECYCLE_STATUSES = [...MAIN_PATH, ...SIDE_STATES] as const;
export type LifecycleStatus = (typeof LIFECYCLE_STATUSES)[number];
type MainStatus = (typeof MAIN_PATH)[number];

export const STATUS_LABEL: Record<LifecycleStatus, string> = {
  DRAFT: "Draft (being set up)",
  PUBLISHED: "Published",
  REGISTRATION_OPEN: "Registration open",
  REGISTRATION_CLOSED: "Registration closed",
  VERIFICATION: "Verifying entries",
  PARTICIPANTS_CONFIRMED: "Participants confirmed",
  FIXTURES_GENERATED: "Fixtures published",
  TOURNAMENT_IN_PROGRESS: "In progress",
  COMPLETED: "Matches completed",
  RESULTS_VERIFIED: "Results verified",
  CERTIFICATES_ISSUED: "Certificates issued",
  ARCHIVED: "Archived",
  SUSPENDED: "Suspended",
  POSTPONED: "Postponed",
  CANCELLED: "Cancelled",
};

/** Old three-value statuses from before the lifecycle existed, mapped onto it. */
export function fromLegacyStatus(status: string, registrationClosesAt: Date | null, now = new Date()): LifecycleStatus {
  if (isLifecycleStatus(status)) return status;
  if (status === "ACTIVE") return registrationClosesAt && now > registrationClosesAt ? "TOURNAMENT_IN_PROGRESS" : "REGISTRATION_OPEN";
  return "DRAFT";
}

export function isLifecycleStatus(v: string): v is LifecycleStatus {
  return (LIFECYCLE_STATUSES as readonly string[]).includes(v);
}
const isMain = (v: string): v is MainStatus => (MAIN_PATH as readonly string[]).includes(v);
const stageIndex = (s: MainStatus) => MAIN_PATH.indexOf(s);

/** Stages in which students may enter (the registration window dates still apply on top). */
export const ACCEPTS_REGISTRATIONS: readonly LifecycleStatus[] = ["REGISTRATION_OPEN"];
/** Stages shown on public pages (tournament visible to spectators). */
export const PUBLIC_STATUSES: readonly LifecycleStatus[] = LIFECYCLE_STATUSES.filter((s) => s !== "DRAFT");
/** Stages where the tournament is "running" in the broad sense (home page, live lists). */
export const ACTIVE_STATUSES: readonly LifecycleStatus[] = ["PUBLISHED", "REGISTRATION_OPEN", "REGISTRATION_CLOSED", "VERIFICATION", "PARTICIPANTS_CONFIRMED", "FIXTURES_GENERATED", "TOURNAMENT_IN_PROGRESS", "COMPLETED", "SUSPENDED", "POSTPONED"];

export type TransitionKind = "NEXT" | "BACK" | "SKIP" | "SUSPEND" | "POSTPONE" | "RESUME" | "CANCEL" | "UNCANCEL";

export type TransitionCheck =
  | { ok: true; kind: TransitionKind; needsReason: boolean; adminOnly: boolean; skipped: boolean; resumeTo?: LifecycleStatus | null }
  | { ok: false; error: string };

/**
 * Whether a move is allowed, and what it needs. Pure: no database. Rules:
 * - one stage forward: anyone allowed to manage tournaments, no reason needed;
 * - one stage back (e.g. re-open registration): reason required;
 * - jumping forward over stages: ADMIN/SUPER_ADMIN only, reason required, recorded as skipped;
 * - suspend / postpone from any active stage: reason required; resume returns to the stage it left;
 * - cancel from any stage before COMPLETED: reason required; un-cancel: ADMIN only, reason required;
 * - ARCHIVED and CERTIFICATES_ISSUED can't go back except by an admin with a reason.
 */
export function checkTransition(from: string, to: string, resumeStatus: string | null = null): TransitionCheck {
  if (!isLifecycleStatus(to)) return { ok: false, error: `Unknown stage: ${to}` };
  if (from === to) return { ok: false, error: "The tournament is already at this stage." };

  if (from === "CANCELLED") {
    if (!resumeStatus || !isMain(resumeStatus) || to !== resumeStatus) return { ok: false, error: "A cancelled tournament can only be restored to the stage it was cancelled from." };
    return { ok: true, kind: "UNCANCEL", needsReason: true, adminOnly: true, skipped: false, resumeTo: null };
  }
  if (from === "SUSPENDED" || from === "POSTPONED") {
    if (to === "CANCELLED") return { ok: true, kind: "CANCEL", needsReason: true, adminOnly: false, skipped: false, resumeTo: resumeStatus as LifecycleStatus | null };
    if (to === "SUSPENDED" || to === "POSTPONED") return { ok: true, kind: to === "SUSPENDED" ? "SUSPEND" : "POSTPONE", needsReason: true, adminOnly: false, skipped: false, resumeTo: resumeStatus as LifecycleStatus | null };
    if (!resumeStatus || to !== resumeStatus) return { ok: false, error: `Resume to ${resumeStatus ? STATUS_LABEL[resumeStatus as LifecycleStatus] ?? resumeStatus : "the previous stage"} first, then move on.` };
    return { ok: true, kind: "RESUME", needsReason: false, adminOnly: false, skipped: false, resumeTo: null };
  }
  if (!isMain(from)) return { ok: false, error: `Unknown current stage: ${from}` };

  const fi = stageIndex(from);
  if (to === "SUSPENDED" || to === "POSTPONED") {
    if (from === "DRAFT" || fi >= stageIndex("COMPLETED")) return { ok: false, error: "Only a published tournament that hasn't finished can be suspended or postponed." };
    return { ok: true, kind: to === "SUSPENDED" ? "SUSPEND" : "POSTPONE", needsReason: true, adminOnly: false, skipped: false, resumeTo: from };
  }
  if (to === "CANCELLED") {
    if (fi >= stageIndex("COMPLETED")) return { ok: false, error: "A tournament whose matches are completed can't be cancelled. Archive it instead." };
    return { ok: true, kind: "CANCEL", needsReason: true, adminOnly: false, skipped: false, resumeTo: from };
  }
  if (!isMain(to)) return { ok: false, error: `Unknown stage: ${to}` };
  const ti = stageIndex(to);
  if (ti === fi + 1) return { ok: true, kind: "NEXT", needsReason: false, adminOnly: false, skipped: false };
  if (ti > fi + 1) return { ok: true, kind: "SKIP", needsReason: true, adminOnly: true, skipped: true };
  // backwards
  const lockedBack = fi >= stageIndex("CERTIFICATES_ISSUED");
  return { ok: true, kind: "BACK", needsReason: true, adminOnly: lockedBack || ti < fi - 1, skipped: false };
}

/** Stages a user can move to from here (for buttons). Admin-only moves are included only for admins. */
export function availableMoves(from: string, resumeStatus: string | null, isAdmin: boolean): Array<{ to: LifecycleStatus; kind: TransitionKind; needsReason: boolean }> {
  const out: Array<{ to: LifecycleStatus; kind: TransitionKind; needsReason: boolean }> = [];
  for (const to of LIFECYCLE_STATUSES) {
    const c = checkTransition(from, to, resumeStatus);
    if (!c.ok || (c.adminOnly && !isAdmin)) continue;
    if (c.kind === "SKIP" || (c.kind === "BACK" && c.adminOnly)) continue; // offered separately as "move to…" for admins
    out.push({ to, kind: c.kind, needsReason: c.needsReason });
  }
  return out;
}

const ADMIN_ROLES = ["ADMIN", "SUPER_ADMIN"];

/**
 * What still blocks a normal step forward into `to` (null if nothing). Organisers fix these first; an administrator
 * can still jump ahead with a reason (recorded as skipped), e.g. when work was done on paper.
 */
export async function stageBlocker(tournamentId: string, to: string): Promise<string | null> {
  const inT = { event: { tournamentId } };
  switch (to) {
    case "PUBLISHED": {
      const t = await prisma.tournament.findUnique({ where: { id: tournamentId }, select: { startDate: true, _count: { select: { events: true } } } });
      if (!t?._count.events) return "Add at least one event before publishing.";
      if (!t.startDate) return "Set the tournament dates before publishing.";
      return null;
    }
    case "PARTICIPANTS_CONFIRMED": {
      const pending = await prisma.registration.count({ where: { ...inT, status: { in: ["SUBMITTED", "PENDING_VERIFICATION", "INCOMPLETE"] } } });
      const teams = await prisma.team.count({ where: { ...inT, status: { in: ["PENDING_VERIFICATION", "INCOMPLETE"] } } });
      if (pending || teams) return `${pending} entr${pending === 1 ? "y" : "ies"} and ${teams} team(s) are still waiting for a decision.`;
      return null;
    }
    case "FIXTURES_GENERATED": {
      const events = await prisma.event.findMany({ where: { tournamentId, active: true, format: { not: null } }, select: { name: true, format: true, _count: { select: { matches: true } } } });
      const missing = events.filter((e) => e.format !== "RACE" && e._count.matches === 0).map((e) => e.name);
      if (missing.length) return `No fixtures yet for: ${missing.slice(0, 5).join(", ")}${missing.length > 5 ? "…" : ""}.`;
      return null;
    }
    case "COMPLETED": {
      const open = await prisma.match.count({ where: { ...inT, bye: false, status: { in: ["SCHEDULED", "LIVE", "POSTPONED"] } } });
      if (open) return `${open} match(es) haven't been played (or cancelled) yet.`;
      return null;
    }
    case "RESULTS_VERIFIED": {
      const unconfirmed = await prisma.match.count({ where: { ...inT, bye: false, status: { in: ["COMPLETED", "WALKOVER"] }, resultStatus: { in: ["PENDING_CONFIRMATION", "DISPUTED", "UNDER_REVIEW", "LIVE"] } } });
      if (unconfirmed) return `${unconfirmed} result(s) aren't confirmed yet (pending, disputed or under review).`;
      const notFinal = await prisma.event.count({ where: { tournamentId, active: true, resultsFinal: false, OR: [{ matches: { some: {} } }, { format: "RACE" }] } });
      if (notFinal) return `${notFinal} event(s) don't have final positions confirmed.`;
      return null;
    }
    case "CERTIFICATES_ISSUED": {
      const events = await prisma.event.findMany({ where: { tournamentId, resultsFinal: true }, select: { name: true, _count: { select: { certificates: true } } } });
      const none = events.filter((e) => e._count.certificates === 0).map((e) => e.name);
      if (none.length) return `No certificates issued yet for: ${none.slice(0, 5).join(", ")}.`;
      return null;
    }
    default:
      return null;
  }
}

/**
 * Moves a tournament to a new stage, checking the rules and the actor's role, and records the move permanently
 * (TournamentStatusChange + audit log) in the same transaction as the status update.
 * `expectedFrom` guards against two organisers moving the same tournament at once.
 */
export async function transitionTournament(
  tournamentId: string,
  to: string,
  opts: { reason?: string | null; expectedFrom?: string; actor: Actor; ip?: string | null },
) {
  const t = await prisma.tournament.findUnique({ where: { id: tournamentId } });
  if (!t) throw new ApiError(404, "Tournament not found");
  const from = fromLegacyStatus(t.status, t.registrationClosesAt);
  if (opts.expectedFrom && opts.expectedFrom !== from) throw new ApiError(409, "Someone else changed this tournament's stage. Refresh and check before trying again.");
  const c = checkTransition(from, to, t.resumeStatus);
  if (!c.ok) throw new ApiError(409, c.error);
  const role = opts.actor.type === "STAFF" ? opts.actor.role : opts.actor.type === "SYSTEM" ? "SYSTEM" : "STUDENT";
  if (opts.actor.type === "STUDENT") throw new ApiError(403, "You do not have permission to do this.");
  if (c.adminOnly && opts.actor.type === "STAFF" && !ADMIN_ROLES.includes(role)) throw new ApiError(403, "Only an administrator can make this change.");
  const reason = opts.reason?.trim() || null;
  if (c.kind === "NEXT") {
    const blocker = await stageBlocker(t.id, to);
    if (blocker) throw new ApiError(409, `${blocker} An administrator can move ahead anyway with "Other change", giving a reason.`);
  }
  if (c.needsReason && (!reason || reason.length < 5)) throw new ApiError(400, "Give a reason (at least 5 characters). It is kept in the tournament's history.", { reason: "Required" });

  const resumeStatus = c.kind === "SUSPEND" || c.kind === "POSTPONE" || c.kind === "CANCEL" ? (c.resumeTo ?? null) : null;
  const actorName = opts.actor.type === "SYSTEM" ? "System" : opts.actor.name;
  const actorId = opts.actor.type === "SYSTEM" ? null : opts.actor.id;

  await prisma.$transaction(async (tx) => {
    // Conditional on the old status: if another organiser moved it meanwhile, nothing is written at all.
    const updated = await tx.tournament.updateMany({ where: { id: t.id, status: t.status }, data: { status: to, resumeStatus } });
    if (updated.count !== 1) throw new ApiError(409, "Someone else changed this tournament's stage. Refresh and check before trying again.");
    await tx.tournamentStatusChange.create({
      data: { tournamentId: t.id, fromStatus: from, toStatus: to, reason, skipped: c.skipped, actorId, actorName, actorRole: role },
    });
  });
  await audit({
    actor: opts.actor, action: "TOURNAMENT_CHANGED", entityType: "Tournament", entityId: t.id,
    summary: `${t.name}: ${STATUS_LABEL[from as LifecycleStatus] ?? from} → ${STATUS_LABEL[to as LifecycleStatus]}${c.skipped ? " (stages skipped)" : ""}${reason ? ` — ${reason}` : ""}`,
    details: { from, to, kind: c.kind, reason, skipped: c.skipped }, ip: opts.ip ?? null,
  });
  // Institutions & Delegations: a cancelled tournament closes its open invitations and live delegations (recorded).
  if (to === "CANCELLED") await (await import("./delegations")).closeForCancelledTournament(t.id, opts.actor);
  return prisma.tournament.findUniqueOrThrow({ where: { id: t.id } });
}

/** The full stage history of a tournament, oldest first. */
export function tournamentHistory(tournamentId: string) {
  return prisma.tournamentStatusChange.findMany({ where: { tournamentId }, orderBy: { createdAt: "asc" } });
}

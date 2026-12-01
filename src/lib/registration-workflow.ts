// Registration workflow (Part 5): one state machine for every registration — an athlete's entry in an event
// (`Registration`) and a team's entry in an event (`Team`). Delegations keep their own Part 2 workflow; entries and
// teams link to them. Every status change goes through `transition`, which checks the move, requires a reason where
// one is needed and writes the history row in the same transaction. Nothing edits a status directly.
// (Relative imports only.)
import type { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { ApiError } from "./api";
import { audit, type Actor } from "./audit";
import { can, type Permission } from "./permissions";
import { notifyStudent } from "./notifications";
import { notifyStaff, representativesOf, reviewersOf } from "./staff-notifications";

export const REG_STATUSES = ["DRAFT", "STARTED", "SUBMITTED", "PENDING_REVIEW", "PENDING_DOCUMENTS", "CORRECTION_REQUESTED", "RESUBMITTED", "APPROVED", "REJECTED", "WAITLISTED", "WITHDRAWN", "CANCELLED", "DISQUALIFIED"] as const;
export type RegStatus = (typeof REG_STATUSES)[number];
export const REG_LABEL: Record<RegStatus, string> = {
  DRAFT: "Draft", STARTED: "Started", SUBMITTED: "Submitted", PENDING_REVIEW: "Pending review", PENDING_DOCUMENTS: "Pending documents",
  CORRECTION_REQUESTED: "Correction required", RESUBMITTED: "Resubmitted", APPROVED: "Approved", REJECTED: "Rejected", WAITLISTED: "Waitlisted",
  WITHDRAWN: "Withdrawn", CANCELLED: "Cancelled", DISQUALIFIED: "Disqualified",
};
export const REG_TONE: Record<RegStatus, "success" | "info" | "warning" | "danger" | "neutral"> = {
  DRAFT: "neutral", STARTED: "neutral", SUBMITTED: "info", PENDING_REVIEW: "info", PENDING_DOCUMENTS: "warning", CORRECTION_REQUESTED: "warning",
  RESUBMITTED: "info", APPROVED: "success", REJECTED: "danger", WAITLISTED: "warning", WITHDRAWN: "neutral", CANCELLED: "neutral", DISQUALIFIED: "danger",
};
export const label = (s: string) => REG_LABEL[s as RegStatus] ?? s;

/** Statuses that hold a place (count against capacity). */
export const HOLDING: readonly RegStatus[] = ["SUBMITTED", "PENDING_REVIEW", "PENDING_DOCUMENTS", "CORRECTION_REQUESTED", "RESUBMITTED", "APPROVED"];
/** Submitted and waiting for a decision. */
export const IN_REVIEW: readonly RegStatus[] = ["SUBMITTED", "PENDING_REVIEW", "PENDING_DOCUMENTS", "CORRECTION_REQUESTED", "RESUBMITTED"];
/** Reviewers can decide these now (not waiting on the applicant). */
export const DECIDABLE: readonly RegStatus[] = ["SUBMITTED", "PENDING_REVIEW", "RESUBMITTED"];
export const DRAFTS: readonly RegStatus[] = ["DRAFT", "STARTED"];
export const CLOSED: readonly RegStatus[] = ["REJECTED", "WITHDRAWN", "CANCELLED", "DISQUALIFIED"];
/** Not a live registration (excluded from fixtures, attendance, counts of participants). */
export const NOT_TAKING_PART: readonly string[] = ["DRAFT", "STARTED", "REJECTED", "WITHDRAWN", "CANCELLED", "DISQUALIFIED", "WAITLISTED"];

const MOVES: Record<RegStatus, readonly RegStatus[]> = {
  DRAFT: ["STARTED", "SUBMITTED", "WAITLISTED", "CANCELLED"],
  STARTED: ["SUBMITTED", "WAITLISTED", "CANCELLED"],
  SUBMITTED: ["PENDING_REVIEW", "PENDING_DOCUMENTS", "CORRECTION_REQUESTED", "APPROVED", "REJECTED", "WAITLISTED", "WITHDRAWN", "CANCELLED"],
  PENDING_REVIEW: ["APPROVED", "REJECTED", "CORRECTION_REQUESTED", "PENDING_DOCUMENTS", "WAITLISTED", "WITHDRAWN", "CANCELLED"],
  PENDING_DOCUMENTS: ["PENDING_REVIEW", "CORRECTION_REQUESTED", "REJECTED", "WITHDRAWN", "CANCELLED"],
  CORRECTION_REQUESTED: ["RESUBMITTED", "REJECTED", "WITHDRAWN", "CANCELLED"],
  RESUBMITTED: ["PENDING_REVIEW", "APPROVED", "REJECTED", "CORRECTION_REQUESTED", "PENDING_DOCUMENTS", "WAITLISTED", "WITHDRAWN", "CANCELLED"],
  WAITLISTED: ["PENDING_REVIEW", "APPROVED", "REJECTED", "WITHDRAWN", "CANCELLED"],
  APPROVED: ["WITHDRAWN", "CANCELLED", "DISQUALIFIED"],
  REJECTED: ["PENDING_REVIEW"], // reopened by an approver, with a reason
  WITHDRAWN: [],
  CANCELLED: [],
  DISQUALIFIED: [],
};
export function canMove(from: string, to: string): boolean {
  return (MOVES[from as RegStatus] ?? []).includes(to as RegStatus);
}
const REASON_REQUIRED: readonly RegStatus[] = ["REJECTED", "WITHDRAWN", "CANCELLED", "CORRECTION_REQUESTED", "WAITLISTED", "PENDING_DOCUMENTS", "DISQUALIFIED"];

/** Pre-Part 5 stored values → current ones (used by the upgrade, and to read old rows safely). */
export function currentStatus(kind: Kind, s: string, submitted = true): RegStatus {
  if (s === "PENDING_VERIFICATION") return "PENDING_REVIEW";
  if (s === "INCOMPLETE") return kind === "team" ? "DRAFT" : "PENDING_DOCUMENTS";
  if (s === "SUBMITTED" && !submitted) return "DRAFT";
  return (REG_STATUSES as readonly string[]).includes(s) ? (s as RegStatus) : "PENDING_REVIEW";
}

// ---------------------------------------------------------------- subjects
export type Kind = "entry" | "team";
export const KINDS: readonly Kind[] = ["entry", "team"];
type Db = Prisma.TransactionClient | typeof prisma;

const entryInclude = {
  student: { select: { id: true, fullName: true, status: true, institutionId: true, isOurUniversity: true, gender: true, dob: true, studentType: true, email: true, mobile: true, prn: true, aiuStudentId: true, nsrsId: true, apaarId: true, sportsId: true, universityName: true } },
  event: { include: { sport: true, tournament: true, ageCategory: true } },
  institution: { select: { id: true, officialName: true, status: true, type: true } },
} satisfies Prisma.RegistrationInclude;
const teamInclude = {
  event: { include: { sport: true, tournament: true, ageCategory: true } },
  institution: { select: { id: true, officialName: true, status: true, type: true } },
  members: { include: { student: { select: { id: true, fullName: true, status: true, institutionId: true, sportsId: true, gender: true, dob: true } } }, orderBy: { createdAt: "asc" } },
} satisfies Prisma.TeamInclude;
type EntryRow = Prisma.RegistrationGetPayload<{ include: typeof entryInclude }>;
type TeamRow = Prisma.TeamGetPayload<{ include: typeof teamInclude }>;

export type Subject = {
  kind: Kind; id: string; status: RegStatus; rawStatus: string; statusReason: string | null; regNumber: string | null; name: string;
  tournamentId: string | null; eventId: string; event: EntryRow["event"]; type: string;
  institutionId: string | null; institution: EntryRow["institution"]; delegationId: string | null;
  studentId: string | null; student: EntryRow["student"] | null; managerId: string | null; createdById: string | null;
  members: TeamRow["members"]; captainId: string | null; lockedAt: Date | null; coachName: string | null; contactPhone: string | null; shortName: string | null;
  submittedAt: Date | null; late: boolean; configVersion: number | null; reviewerId: string | null; priority: number;
  waitlistedAt: Date | null; waitlistPriority: number; waitlistExpiresAt: Date | null; withdrawalRequestedAt: Date | null; withdrawalReason: string | null;
  createdAt: Date; updatedAt: Date;
};
function fromEntry(r: EntryRow): Subject {
  return {
    kind: "entry", id: r.id, status: currentStatus("entry", r.status), rawStatus: r.status, statusReason: r.statusReason, regNumber: r.regNumber, name: r.student.fullName ?? "Athlete",
    tournamentId: r.tournamentId ?? r.event.tournamentId, eventId: r.eventId, event: r.event, type: r.type, institutionId: r.institutionId, institution: r.institution, delegationId: r.delegationId,
    studentId: r.studentId, student: r.student, managerId: null, createdById: r.createdById, members: [], captainId: null, lockedAt: null, coachName: null, contactPhone: null, shortName: null,
    submittedAt: r.submittedAt, late: r.late, configVersion: r.configVersion, reviewerId: r.reviewerId, priority: r.priority, waitlistedAt: r.waitlistedAt, waitlistPriority: r.waitlistPriority,
    waitlistExpiresAt: r.waitlistExpiresAt, withdrawalRequestedAt: r.withdrawalRequestedAt, withdrawalReason: r.withdrawalReason, createdAt: r.createdAt, updatedAt: r.updatedAt,
  };
}
function fromTeam(t: TeamRow): Subject {
  return {
    kind: "team", id: t.id, status: currentStatus("team", t.status), rawStatus: t.status, statusReason: t.statusReason, regNumber: t.regNumber, name: t.name,
    tournamentId: t.tournamentId ?? t.event.tournamentId, eventId: t.eventId, event: t.event, type: "TEAM", institutionId: t.institutionId, institution: t.institution, delegationId: t.delegationId,
    studentId: null, student: null, managerId: t.managerId, createdById: t.createdById, members: t.members, captainId: t.captainId, lockedAt: t.lockedAt, coachName: t.coachName, contactPhone: t.contactPhone, shortName: t.shortName,
    submittedAt: t.submittedAt, late: t.late, configVersion: t.configVersion, reviewerId: t.reviewerId, priority: t.priority, waitlistedAt: t.waitlistedAt, waitlistPriority: t.waitlistPriority,
    waitlistExpiresAt: t.waitlistExpiresAt, withdrawalRequestedAt: t.withdrawalRequestedAt, withdrawalReason: t.withdrawalReason, createdAt: t.createdAt, updatedAt: t.updatedAt,
  };
}
export async function findSubject(kind: Kind, id: string, db: Db = prisma): Promise<Subject | null> {
  if (kind === "entry") {
    const r = await db.registration.findUnique({ where: { id }, include: entryInclude });
    return r ? fromEntry(r) : null;
  }
  const t = await db.team.findUnique({ where: { id }, include: teamInclude });
  return t ? fromTeam(t) : null;
}
export async function loadSubject(kind: Kind, id: string, db: Db = prisma): Promise<Subject> {
  if (!KINDS.includes(kind)) throw new ApiError(404, "Registration not found.");
  const s = await findSubject(kind, id, db);
  if (!s) throw new ApiError(404, "Registration not found.");
  return s;
}

export type SubjectData = {
  status?: string; statusReason?: string | null; regNumber?: string; submittedAt?: Date | null; late?: boolean; configVersion?: number | null; reviewerId?: string | null; priority?: number;
  waitlistedAt?: Date | null; waitlistPriority?: number; waitlistExpiresAt?: Date | null; withdrawalRequestedAt?: Date | null; withdrawalReason?: string | null; closedAt?: Date | null; closedById?: string | null;
  lockedAt?: Date | null; delegationId?: string | null;
};
export async function updateSubject(s: Pick<Subject, "kind" | "id">, data: SubjectData, db: Db = prisma) {
  if (s.kind === "entry") {
    const { lockedAt: _l, ...rest } = data;
    void _l;
    await db.registration.update({ where: { id: s.id }, data: rest });
  } else await db.team.update({ where: { id: s.id }, data });
}
export const subjectKey = (s: Pick<Subject, "kind" | "id">) => (s.kind === "entry" ? { registrationId: s.id } : { teamId: s.id });

// ---------------------------------------------------------------- actors
export type RegActor = Actor;
export const actorName = (a: Actor) => (a.type === "SYSTEM" ? "System" : a.name);
export const actorId = (a: Actor) => (a.type === "SYSTEM" ? null : a.id);
export const actorKind = (a: Actor) => a.type;

// ---------------------------------------------------------------- transitions
export type TransitionOpts = { actor: Actor; reason?: string | null; notes?: string | null; data?: SubjectData; ip?: string | null; tx?: Prisma.TransactionClient; quiet?: boolean };

/** The only way a registration's status changes. Throws 409 for a move the state machine doesn't allow. */
export async function transition(s: Subject, to: RegStatus, o: TransitionOpts): Promise<{ from: RegStatus; to: RegStatus } | undefined> {
  if (s.status === to && s.rawStatus === to) return;
  if (s.status !== to && !canMove(s.status, to)) throw new ApiError(409, `A registration that is ${label(s.status).toLowerCase()} can't become ${label(to).toLowerCase()}.`);
  const why = o.reason?.trim() || null;
  if (REASON_REQUIRED.includes(to) && (!why || why.length < 5)) throw new ApiError(400, "Give a reason (at least 5 characters). The applicant sees it.", { reason: "Required" });
  const closing = CLOSED.includes(to);
  const data: SubjectData = { status: to, statusReason: why, ...(closing ? { closedAt: new Date(), closedById: actorId(o.actor) } : {}), ...(to !== "WAITLISTED" && s.status === "WAITLISTED" ? { waitlistExpiresAt: null } : {}), ...o.data };
  const write = async (db: Prisma.TransactionClient) => {
    await updateSubject(s, data, db);
    await db.registrationHistory.create({ data: { ...subjectKey(s), fromStatus: s.rawStatus, toStatus: to, reason: why, notes: o.notes?.trim() || null, actorId: actorId(o.actor), actorName: actorName(o.actor), actorType: actorKind(o.actor) } });
  };
  if (o.tx) await write(o.tx);
  else await prisma.$transaction(write);
  const from = s.status;
  s.status = to;
  s.rawStatus = to;
  s.statusReason = why;
  // Inside a caller's transaction, side effects wait until it commits (SQLite has one writer): the caller calls announce().
  if (o.quiet || o.tx) return { from, to };
  await announce(s, from, to, o);
  return { from, to };
}

/** Audit entry, notices and waitlist promotion for a status change that has been committed. */
export async function announce(s: Subject, from: RegStatus, to: RegStatus, o: Pick<TransitionOpts, "actor" | "ip">) {
  const why = s.statusReason;
  await audit({ actor: o.actor, action: "STATUS_CHANGED", studentId: s.studentId, entityType: s.kind === "entry" ? "Registration" : "Team", entityId: s.id, summary: `${s.regNumber ?? s.name} · ${s.event.name}: ${label(from)} → ${label(to)}`, before: { status: from }, after: { status: to }, reason: why ?? undefined, ip: o.ip ?? null }).catch(() => {});
  await notifyParties(s, `${s.event.sport.name} · ${s.event.name}: ${label(to)}`, `Registration ${s.regNumber ?? ""} (${s.name}) is now ${label(to).toLowerCase()}.${why ? ` Reason: ${why}` : ""}`);
  // Part 7: a team that leaves the competition takes its squad with it (history kept).
  if (s.kind === "team" && CLOSED.includes(to)) await (await import("./squad-management")).onTeamClosed(s.id, to, s.statusReason).catch((e) => console.error("[squads] close failed", e));
  // Part 6: the athlete's (or every team member's) verification case follows registration changes.
  await (await import("./verification")).syncForRegistration(s.kind, s.id, { actor: o.actor }).catch((e) => console.error("[verification] sync failed", e));
  if (HOLDING.includes(from) && !HOLDING.includes(to) && s.tournamentId) {
    const { placeFreed } = await import("./registration-review");
    await placeFreed(s, o.actor).catch((e) => console.error("[registrations] waitlist promotion failed", e));
  }
}

/** Tells the applicant side: the athlete (entries), the team manager, and the institution's representatives. */
export async function notifyParties(s: Subject, title: string, body: string) {
  const link = s.kind === "entry" ? `/registrations/${s.id}` : `/portal/registrations/team/${s.id}`;
  if (s.studentId) await notifyStudent(s.studentId, "ENTRY_STATUS", { title, body, link: `/registrations/${s.id}`, tournamentId: s.tournamentId });
  const staff = new Set<string>();
  if (s.managerId) staff.add(s.managerId);
  if (s.institutionId && (s.kind === "team" || s.type === "DELEGATION")) for (const id of await representativesOf(s.institutionId)) staff.add(id);
  if (staff.size) await notifyStaff(staff, { kind: "REGISTRATION", title, body, link: s.kind === "entry" ? `/portal/registrations/entry/${s.id}` : link, tournamentId: s.tournamentId });
}
/** Tells the tournament's reviewers (and the assigned reviewer). */
export async function notifyReviewers(s: Subject, title: string, body: string) {
  if (!s.tournamentId) return;
  const ids = new Set(await reviewersOf(s.tournamentId));
  if (s.reviewerId) ids.add(s.reviewerId);
  await notifyStaff(ids, { kind: "REGISTRATION_REVIEW", title, body, link: `/admin/tournaments/${s.tournamentId}/registrations/${s.kind}/${s.id}`, tournamentId: s.tournamentId });
}

// ---------------------------------------------------------------- access
export type Viewer = { type: "STUDENT"; id: string; name: string } | { type: "STAFF"; id: string; name: string; role: string };
export function viewerActor(v: Viewer): Actor {
  return v.type === "STUDENT" ? { type: "STUDENT", id: v.id, name: v.name } : ({ type: "STAFF", id: v.id, name: v.name, role: v.role } as Actor);
}
/** Who the viewer is to this registration on the APPLICANT side: OWNER (the athlete), MANAGER (the team's manager),
 *  INSTITUTION (a representative of the registration's institution), or null. */
export async function applicantRole(s: Subject, v: Viewer, perm: Permission): Promise<"OWNER" | "MANAGER" | "INSTITUTION" | null> {
  if (v.type === "STUDENT") {
    if (s.kind !== "entry" || s.studentId !== v.id) return null;
    // Entries made by the institution are run by the institution; the athlete can see them but not change them.
    return s.type === "INDIVIDUAL" || perm === "registrations.view" ? "OWNER" : null;
  }
  if (s.kind === "team" && s.managerId === v.id && v.role === "TEAM_MANAGER") return "MANAGER";
  if (s.institutionId && (s.kind === "team" || s.type === "DELEGATION" || perm === "registrations.view") && (await can({ id: v.id, role: v.role }, perm, { institutionId: s.institutionId }))) return "INSTITUTION";
  return null;
}
/** For applicant-side actions. 404 when the viewer can't even see it (no hint that it exists), 403 when they can see but not act. */
export async function assertApplicant(s: Subject, v: Viewer, perm: Permission) {
  const role = await applicantRole(s, v, perm);
  if (role) return role;
  if (await applicantRole(s, v, "registrations.view")) throw new ApiError(403, "You can't do this for this registration.");
  if (v.type === "STAFF" && s.tournamentId && (await can({ id: v.id, role: v.role }, "registrations.view", { tournamentId: s.tournamentId }))) throw new ApiError(403, "Tournament staff review registrations; the applicant makes these changes.");
  throw new ApiError(404, "Registration not found.");
}
/** For reviewer actions: the permission in THIS registration's tournament. */
export async function assertReviewer(s: Subject, v: Viewer, perm: Permission) {
  if (v.type !== "STAFF" || !s.tournamentId) throw new ApiError(404, "Registration not found.");
  const staff = { id: v.id, role: v.role, name: v.name };
  if (!(await can(staff, "registrations.view", { tournamentId: s.tournamentId }))) throw new ApiError(404, "Registration not found.");
  if (!(await can(staff, perm, { tournamentId: s.tournamentId }))) {
    await audit({ actor: viewerActor(v), action: "ACCESS_DENIED", outcome: "DENIED", entityType: s.kind === "entry" ? "Registration" : "Team", entityId: s.id, summary: `Access denied: ${perm}`, details: { permission: perm } }).catch(() => {});
    throw new ApiError(403, "You do not have permission to do this.");
  }
}
/** Can the viewer see this registration at all (applicant side or tournament staff)? */
export async function canSee(s: Subject, v: Viewer): Promise<"APPLICANT" | "STAFF" | null> {
  if (await applicantRole(s, v, "registrations.view")) return "APPLICANT";
  if (v.type === "STAFF" && s.tournamentId && (await can({ id: v.id, role: v.role }, "registrations.view", { tournamentId: s.tournamentId }))) return "STAFF";
  return null;
}

// ---------------------------------------------------------------- review steps
export const STEP_LABEL: Record<string, string> = { DOCUMENTS: "Document review", INSTITUTION: "Institution confirmation", ELIGIBILITY: "Eligibility verification", ORGANISER: "Organiser approval" };
type RegSettings = { approvalSteps?: string[] };
/** The review steps for this tournament. Not configured = the behaviour before Part 5: athletes are approved once the
 *  desk has verified their profile; teams need the organiser's approval. */
export function stepsFor(reg: RegSettings | undefined, kind: Kind): string[] {
  const configured = reg?.approvalSteps ?? [];
  if (configured.length) return configured;
  return kind === "entry" ? ["ELIGIBILITY"] : ["ORGANISER"];
}
/** Eligibility comes from the athlete's verification case for this tournament (Part 6); athletes without a case yet
 *  fall back to the profile verification at the desk. A team needs every member eligible. */
export async function eligibilityPassed(s: Subject): Promise<boolean> {
  const { isEligible } = await import("./verification");
  if (s.kind === "entry") return !!s.studentId && isEligible(s.tournamentId, s.studentId, s.student?.status);
  if (!s.members.length) return false;
  for (const m of s.members) if (!(await isEligible(s.tournamentId, m.studentId, m.student.status))) return false;
  return true;
}
async function hostInstitutionOf(s: Subject) {
  return s.event.tournament?.hostInstitutionId ?? null;
}
/** Which steps are done (since the latest submission) and which one is next. */
export async function stepState(s: Subject, steps: string[]) {
  const since = s.submittedAt ?? new Date(0);
  const rows = await prisma.registrationReview.findMany({ where: { ...subjectKey(s), stage: { in: ["DOCUMENTS", "INSTITUTION"] }, createdAt: { gte: since } }, orderBy: { createdAt: "asc" } });
  const latest = new Map<string, string>();
  for (const r of rows) latest.set(r.stage, r.decision);
  const host = await hostInstitutionOf(s);
  const passed = new Set<string>();
  const notApplicable = new Set<string>();
  for (const st of steps) {
    if (st === "ELIGIBILITY" && (await eligibilityPassed(s))) passed.add(st);
    if (st === "DOCUMENTS" && latest.get(st) === "PASSED") passed.add(st);
    if (st === "INSTITUTION") {
      if (!s.institutionId || s.institutionId === host || (s.kind === "entry" && s.student?.isOurUniversity)) notApplicable.add(st);
      else if (latest.get(st) === "PASSED") passed.add(st);
    }
  }
  const pending = steps.filter((st) => st !== "ORGANISER" && !passed.has(st) && !notApplicable.has(st));
  const current = steps.find((st) => !passed.has(st) && !notApplicable.has(st)) ?? null;
  return { steps, passed, notApplicable, pending, current };
}

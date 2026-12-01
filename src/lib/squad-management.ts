// Team & squad management (Part 7). The team is the existing Team record (registration in Part 5); this adds the squad:
// placement (starter / bench / substitute / reserve), positions, captaincy, a squad status with controlled moves,
// organiser review, lock, replacements, versions and history. Squad rules come only from the tournament's settings
// (Part 4) and the event; when nothing is configured the squad says so instead of inventing limits. Player eligibility
// comes from verification (Part 6). The live roster stays in TeamMember so every module that reads it (fixtures,
// scoring, attendance, certificates) follows changes; removed and replaced players are kept in versions and events.
// (Relative imports only.)
import { createHash } from "node:crypto";
import { prisma } from "./prisma";
import { ApiError } from "./api";
import { audit } from "./audit";
import { can } from "./permissions";
import { getSettings } from "./settings";
import { eventIneligibility } from "./eligibility";
import { notifyStaff, reviewersOf } from "./staff-notifications";
import { contextOf, institutionCheck, tournamentClosedProblem, type Context } from "./registration-rules";
import { CLOSED, applicantRole, label as regLabel, loadSubject, notifyParties, viewerActor, type Subject, type Viewer } from "./registration-workflow";

// ---------------------------------------------------------------- statuses
export const SQUAD_STATUSES = ["NOT_STARTED", "DRAFT", "INCOMPLETE", "READY", "SUBMITTED", "PENDING_REVIEW", "CORRECTION_REQUESTED", "RESUBMITTED", "APPROVED", "REJECTED", "LOCKED", "WITHDRAWN"] as const;
export type SquadStatus = (typeof SQUAD_STATUSES)[number];
export const SQUAD_LABEL: Record<string, string> = {
  NOT_STARTED: "Not started", DRAFT: "Draft", INCOMPLETE: "Incomplete", READY: "Ready for submission", SUBMITTED: "Submitted", PENDING_REVIEW: "Pending review",
  CORRECTION_REQUESTED: "Correction required", RESUBMITTED: "Resubmitted", APPROVED: "Approved", REJECTED: "Rejected", LOCKED: "Locked", WITHDRAWN: "Withdrawn",
};
export const SQUAD_TONE: Record<string, "success" | "info" | "warning" | "danger" | "neutral"> = {
  NOT_STARTED: "neutral", DRAFT: "neutral", INCOMPLETE: "warning", READY: "info", SUBMITTED: "info", PENDING_REVIEW: "info", CORRECTION_REQUESTED: "warning",
  RESUBMITTED: "info", APPROVED: "success", REJECTED: "danger", LOCKED: "success", WITHDRAWN: "neutral",
};
const EDITING: readonly string[] = ["NOT_STARTED", "DRAFT", "INCOMPLETE", "READY"];
const MOVES: Record<string, readonly string[]> = {
  NOT_STARTED: ["DRAFT", "INCOMPLETE", "READY", "WITHDRAWN"],
  DRAFT: ["INCOMPLETE", "READY", "SUBMITTED", "WITHDRAWN", "NOT_STARTED"],
  INCOMPLETE: ["DRAFT", "READY", "SUBMITTED", "WITHDRAWN"],
  READY: ["DRAFT", "INCOMPLETE", "SUBMITTED", "WITHDRAWN"],
  SUBMITTED: ["PENDING_REVIEW", "WITHDRAWN"],
  PENDING_REVIEW: ["APPROVED", "REJECTED", "CORRECTION_REQUESTED", "WITHDRAWN"],
  CORRECTION_REQUESTED: ["RESUBMITTED", "REJECTED", "WITHDRAWN"],
  RESUBMITTED: ["PENDING_REVIEW", "WITHDRAWN"],
  APPROVED: ["LOCKED", "DRAFT", "INCOMPLETE", "READY", "WITHDRAWN"],
  LOCKED: ["APPROVED", "WITHDRAWN"],
  REJECTED: ["CORRECTION_REQUESTED", "WITHDRAWN"],
  WITHDRAWN: [],
};
export const canMoveSquad = (from: string, to: string) => (MOVES[from] ?? []).includes(to);
export const SQUAD_ROLES = { SQUAD: "Squad (not placed)", STARTER: "Starting player", BENCH: "Bench", SUBSTITUTE: "Substitute", RESERVE: "Reserve" } as const;
export type SquadRole = keyof typeof SQUAD_ROLES;
export const REPLACEMENT_REASONS = { INJURY: "Injury", ILLNESS: "Illness", UNAVAILABLE: "Unavailability", INCORRECT_REGISTRATION: "Incorrect registration", WITHDRAWAL: "Player withdrew", ELIGIBILITY: "Eligibility issue", OTHER: "Other (organiser-approved circumstances)" } as const;
export const REPLACEMENT_LABEL: Record<string, string> = { DRAFT: "Draft", SUBMITTED: "Submitted", PENDING: "Pending review", PENDING_REVIEW: "Pending review", APPROVED: "Approved", REJECTED: "Rejected", CORRECTION_REQUESTED: "Correction required", WITHDRAWN: "Withdrawn" };

type Actorish = { id: string | null; name: string; type: string };
const actorOf = (v: Viewer | null): Actorish => (v ? { id: v.id, name: v.name, type: v.type } : { id: null, name: "System", type: "SYSTEM" });
async function event(teamId: string, action: string, a: Actorish, o: { from?: string | null; to?: string | null; studentId?: string | null; details?: unknown; reason?: string | null } = {}) {
  await prisma.squadEvent.create({ data: { teamId, action, fromValue: o.from ?? null, toValue: o.to ?? null, studentId: o.studentId ?? null, details: JSON.stringify(o.details ?? {}), reason: o.reason ?? null, actorId: a.id, actorName: a.name, actorType: a.type } });
}
/** The only way a squad status changes; every move is recorded. */
async function setStatus(teamId: string, from: string, to: string, a: Actorish, reason?: string | null, data: Record<string, unknown> = {}) {
  if (from === to && !Object.keys(data).length) return;
  if (from !== to && !canMoveSquad(from, to)) throw new ApiError(409, `A squad that is ${SQUAD_LABEL[from]?.toLowerCase() ?? from} can't become ${SQUAD_LABEL[to]?.toLowerCase() ?? to}.`);
  const done = await prisma.team.updateMany({ where: { id: teamId, squadStatus: from }, data: { squadStatus: to, ...data } });
  if (done.count !== 1) throw new ApiError(409, "The squad changed just now. Reload and try again.");
  if (from !== to) await event(teamId, "STATUS", a, { from, to, reason });
}

// ---------------------------------------------------------------- rules
export type SquadRules = ReturnType<typeof rulesFor>;
const list = (x: string | null | undefined) => (x ?? "").split(",").map((s) => s.trim()).filter(Boolean);
/** The squad rules for this team: the tournament's team settings combined with the event's own limits. */
export function rulesFor(ctx: Context, ev: { rosterMin: number | null; rosterMax: number | null; substitutesMax: number | null; gender: string }) {
  const ts = ctx.config.sections.teams;
  const maxes = [ts.maxTeamSize, ts.squadSize, ev.rosterMax].filter((n): n is number => typeof n === "number" && n > 0);
  const min = Math.max(ts.minTeamSize ?? 0, ev.rosterMin ?? 0) || null;
  const max = maxes.length ? Math.min(...maxes) : null;
  const subs = ts.substitutes ?? ev.substitutesMax ?? null;
  const r = {
    min, max, startersExact: ts.starters ?? null, minStarters: ts.minStarters ?? null, maxStarters: ts.maxStarters ?? null, maxSubstitutes: subs, maxReserves: ts.maxReserves ?? null,
    matchSheetMax: ts.matchSheetMax ?? null, captainRequired: ts.captainRequired, viceCaptainRequired: ts.viceCaptainRequired ?? false, managerRequired: ts.managerRequired,
    positions: list(ts.positions), mandatoryPositions: list(ts.mandatoryPositions), minPerGender: ev.gender === "MIXED" ? ts.minPerGender ?? null : null,
    sameInstitution: ts.sameInstitution !== false, multipleTeamsPerEvent: !!ts.multipleTeamsPerEvent, replacementLimit: ts.replacementLimit ?? null,
    replacementsAfterLock: ts.replacementsAfterLock !== false, changesAfterApproval: ts.changesAfterApproval ?? "NONE", overridesAllowed: !!ts.overridesAllowed,
    compositionRules: ts.compositionRules ?? null, replacementRules: ts.replacementRules ?? null,
  };
  const placementRules = r.startersExact != null || r.minStarters != null || r.maxStarters != null || r.maxSubstitutes != null || r.maxReserves != null;
  return { ...r, placementRules, configured: r.min != null || r.max != null || placementRules };
}
/** A configured deadline of this kind (event-specific first), or null. */
function deadline(ctx: Context, kind: string, eventId: string): Date | null {
  const d = ctx.config.deadlines.filter((x) => x.kind === kind && (!x.eventId || x.eventId === eventId)).sort((a, b) => (a.eventId ? -1 : 1) - (b.eventId ? -1 : 1))[0];
  return d ? new Date(d.at) : null;
}
export const deadlinesFor = (ctx: Context, eventId: string) => ({ submission: deadline(ctx, "TEAM_SUBMISSION", eventId), final: deadline(ctx, "SQUAD_FINAL", eventId), replacement: deadline(ctx, "REPLACEMENT", eventId), captain: deadline(ctx, "CAPTAIN_SELECTION", eventId), lineup: deadline(ctx, "MATCH_LINEUP", eventId) });

// ---------------------------------------------------------------- loading and access
async function loadTeam(teamId: string) {
  const t = await prisma.team.findUnique({ where: { id: teamId }, include: { event: { include: { sport: true, tournament: true, ageCategory: true } }, institution: { select: { id: true, officialName: true, status: true } }, members: { include: { student: { select: { id: true, fullName: true, sportsId: true, status: true, gender: true, dob: true, institutionId: true } } }, orderBy: { createdAt: "asc" } }, manager: { select: { id: true, name: true, email: true } } } });
  if (!t || !t.tournamentId) throw new ApiError(404, "Team not found.");
  return t as typeof t & { tournamentId: string };
}
type Team = Awaited<ReturnType<typeof loadTeam>>;
/** MANAGER / INSTITUTION (they run the squad), ORGANISER (reviews), VIEWER (tournament staff who may only look). */
export async function squadRole(t: Pick<Team, "id" | "tournamentId">, v: Viewer): Promise<"MANAGER" | "INSTITUTION" | "ORGANISER" | "VIEWER" | null> {
  const s = await loadSubject("team", t.id);
  if (v.type !== "STAFF") return null;
  // The team's own manager first; then organisers (platform administrators hold every permission and must act as
  // organisers here, not as the team's institution); then the institution's representatives.
  if (s.managerId === v.id && v.role === "TEAM_MANAGER") return "MANAGER";
  if (await can({ id: v.id, role: v.role }, "teams.manage", { tournamentId: t.tournamentId })) return "ORGANISER";
  const ap = await applicantRole(s, v, "registrations.edit");
  if (ap === "MANAGER" || ap === "INSTITUTION") return ap;
  if (await can({ id: v.id, role: v.role }, "teams.view", { tournamentId: t.tournamentId })) return "VIEWER";
  if (await applicantRole(s, v, "registrations.view")) return "VIEWER";
  return null;
}
async function assertRunner(t: Team, v: Viewer) {
  const r = await squadRole(t, v);
  if (r === "MANAGER" || r === "INSTITUTION") return r;
  if (!r) throw new ApiError(404, "Team not found.");
  throw new ApiError(403, "The team's manager or institution manages the squad; organisers review it.");
}
async function assertOrganiser(t: Team, v: Viewer, perm: "teams.manage" | "teams.unlock" | "teams.override" = "teams.manage") {
  if (v.type !== "STAFF" || !(await squadRole(t, v))) throw new ApiError(404, "Team not found.");
  if (!(await can({ id: v.id, role: v.role }, perm, { tournamentId: t.tournamentId }))) {
    await audit({ actor: viewerActor(v), action: "ACCESS_DENIED", outcome: "DENIED", entityType: "Team", entityId: t.id, summary: `Access denied: ${perm}`, details: { permission: perm } }).catch(() => {});
    throw new ApiError(403, "You do not have permission to do this.");
  }
}
function assertOpen(t: Team) {
  const p = t.event.tournament ? tournamentClosedProblem(t.event.tournament) : null;
  if (p) throw new ApiError(409, p);
  if ((CLOSED as readonly string[]).includes(t.status) || t.squadStatus === "WITHDRAWN") throw new ApiError(409, `This team is ${regLabel(t.status).toLowerCase()}; its squad is kept as it was.`);
}

// ---------------------------------------------------------------- players
export type Candidate = { id: string; name: string; sportsId: string | null; gender: string | null; profile: string; eligibility: string | null; registrations: string[]; inTeam: string | null; blocking: string[]; warnings: string[] };
/** Why an athlete can't join this team (blocking) or what still needs doing (warnings). Shared by selection,
 *  validation and replacements. */
async function playerProblems(t: Team, ctx: Context, st: { id: string; fullName: string | null; status: string; gender: string | null; dob: string | null; institutionId: string | null }, opts: { ignoreTeamMembership?: boolean } = {}) {
  const blocking: string[] = [], warnings: string[] = [];
  const rules = rulesFor(ctx, t.event);
  if (st.status === "DRAFT") blocking.push("Registration not submitted: the athlete profile is still a draft");
  if (st.status === "REJECTED") blocking.push("Registration rejected: the athlete profile was rejected");
  if (rules.sameInstitution && (!t.institutionId || st.institutionId !== t.institutionId)) blocking.push("Belongs to another institution (or isn't linked to this team's institution)");
  const why = eventIneligibility(t.event, { gender: st.gender, dob: st.dob, cutoff: t.event.tournament?.ageCutoffDate || (await getSettings()).ageCutoffDate });
  if (why) blocking.push(`Doesn't meet the category or age requirement: ${why}`);
  const c = await prisma.verificationCase.findUnique({ where: { tournamentId_studentId: { tournamentId: t.tournamentId, studentId: st.id } }, select: { eligibility: true, reasons: true } });
  if (c?.eligibility === "INELIGIBLE") blocking.push(`Ineligible: ${(JSON.parse(c.reasons) as string[]).join("; ")}`);
  else if (c && c.eligibility !== "ELIGIBLE" && c.eligibility !== "EXEMPT") warnings.push(`Verification ${c.eligibility === "NEEDS_CORRECTION" ? "needs a correction" : "pending"}: needed before the squad can be approved`);
  else if (!c && st.status !== "APPROVED") warnings.push("Verification pending: needed before the squad can be approved");
  if (!opts.ignoreTeamMembership && !rules.multipleTeamsPerEvent) {
    const other = await prisma.teamMember.findFirst({ where: { studentId: st.id, team: { eventId: t.eventId, status: { notIn: [...CLOSED] }, NOT: { id: t.id } } }, include: { team: { select: { name: true } } } });
    if (other) blocking.push(`Already in ${other.team.name} for this event (the tournament allows one team per event)`);
  }
  const max = ctx.reg.maxEventsPerParticipant;
  if (max) {
    const entries = await prisma.registration.count({ where: { tournamentId: t.tournamentId, studentId: st.id, status: { notIn: ["REJECTED", "WITHDRAWN", "CANCELLED", "DISQUALIFIED"] } } });
    const teams = await prisma.teamMember.count({ where: { studentId: st.id, team: { tournamentId: t.tournamentId, status: { notIn: [...CLOSED] }, NOT: { id: t.id } } } });
    if (entries + teams >= max) blocking.push(`Participation limit reached: at most ${max} event(s) per athlete in this tournament`);
  }
  return { blocking, warnings, eligibility: c?.eligibility ?? null };
}
/** Athletes who could join, with every reason someone can't (never just disabled). Only the team's institution's
 *  athletes are listed (or, where the rules allow players from elsewhere, those already registered in the tournament). */
export async function candidates(teamId: string, v: Viewer): Promise<Candidate[]> {
  const t = await loadTeam(teamId);
  const role = await squadRole(t, v);
  if (!role) throw new ApiError(404, "Team not found.");
  const ctx = await contextOf(t.tournamentId);
  const rules = rulesFor(ctx, t.event);
  const where = rules.sameInstitution ? { institutionId: t.institutionId ?? "__none__" } : { OR: [{ institutionId: t.institutionId ?? "__none__" }, { registrations: { some: { tournamentId: t.tournamentId } } }] };
  const students = await prisma.student.findMany({ where: { ...where, status: { not: "DELETED" } }, select: { id: true, fullName: true, sportsId: true, status: true, gender: true, dob: true, institutionId: true, registrations: { where: { tournamentId: t.tournamentId }, select: { status: true, event: { select: { name: true } } } }, teamMembers: { where: { team: { eventId: t.eventId, status: { notIn: [...CLOSED] } } }, select: { team: { select: { id: true, name: true } } } } }, orderBy: { fullName: "asc" }, take: 500 });
  const out: Candidate[] = [];
  for (const st of students) {
    const p = await playerProblems(t, ctx, st);
    const inThis = st.teamMembers.some((m) => m.team.id === t.id);
    out.push({ id: st.id, name: st.fullName ?? "Athlete", sportsId: st.sportsId, gender: st.gender, profile: st.status, eligibility: p.eligibility, registrations: st.registrations.map((r) => `${r.event.name}: ${regLabel(r.status)}`), inTeam: st.teamMembers[0]?.team.name ?? null, blocking: inThis ? ["Already in this squad"] : p.blocking, warnings: p.warnings });
  }
  return out;
}

// ---------------------------------------------------------------- validation summary
export type Check = { key: string; label: string; state: "OK" | "WARN" | "BLOCK" | "INFO"; detail: string };
/** Everything the manager must know before submitting, and the organiser before approving. */
export async function validateSquad(teamId: string) {
  const t = await loadTeam(teamId);
  const ctx = await contextOf(t.tournamentId);
  const r = rulesFor(ctx, t.event);
  const m = t.members;
  const n = m.length;
  const by = (role: string) => m.filter((x) => x.squadRole === role).length;
  const starters = by("STARTER"), subs = by("SUBSTITUTE") + by("BENCH"), reserves = by("RESERVE"), unplaced = by("SQUAD");
  const out: Check[] = [];
  const add = (key: string, label: string, ok: boolean, detail: string, fail: "BLOCK" | "WARN" = "BLOCK") => out.push({ key, label, state: ok ? "OK" : fail, detail });
  out.push(r.configured ? { key: "rules", label: "Squad rules", state: "OK", detail: "Configured by the organiser for this tournament and event" } : { key: "rules", label: "Squad rules", state: "WARN", detail: "The organiser hasn't configured squad sizes for this tournament or event, so sizes can't be checked. Ask the organiser before submitting." });
  add("players", "Players", n > 0, `${n} player(s) in the squad`);
  if (r.min != null) add("min", "Minimum players", n >= r.min, `${n} of at least ${r.min}`);
  if (r.max != null) add("max", "Maximum players", n <= r.max, `${n} of at most ${r.max}`);
  if (r.startersExact != null) add("starters", "Starting players", starters === r.startersExact, `${starters} of ${r.startersExact} selected`);
  if (r.minStarters != null) add("minStarters", "Minimum starting lineup", starters >= r.minStarters, `${starters} of at least ${r.minStarters}`);
  if (r.maxStarters != null) add("maxStarters", "Maximum starting lineup", starters <= r.maxStarters, `${starters} of at most ${r.maxStarters}`);
  if (r.maxSubstitutes != null) out.push({ key: "subs", label: "Substitutes", state: subs > r.maxSubstitutes ? "BLOCK" : subs < r.maxSubstitutes ? "INFO" : "OK", detail: `${subs}/${r.maxSubstitutes} selected` });
  if (r.maxReserves != null) add("reserves", "Reserves", reserves <= r.maxReserves, `${reserves} of at most ${r.maxReserves}`);
  if (r.matchSheetMax != null) add("sheet", "Match sheet", starters + subs <= r.matchSheetMax, `${starters + subs} named (starters + substitutes) of at most ${r.matchSheetMax}`);
  if (r.placementRules) add("placed", "Every player placed", unplaced === 0, unplaced ? `${unplaced} player(s) not yet placed as starter, substitute or reserve` : "All placed");
  const captainIn = !!t.captainId && m.some((x) => x.studentId === t.captainId);
  if (r.captainRequired || t.captainId) add("captain", "Captain", r.captainRequired ? captainIn : !t.captainId || captainIn, captainIn ? `Captain: ${m.find((x) => x.studentId === t.captainId)?.student.fullName}` : t.captainId ? "The captain is no longer in the squad" : "Choose a captain");
  const viceIn = !!t.viceCaptainId && m.some((x) => x.studentId === t.viceCaptainId);
  if (r.viceCaptainRequired || t.viceCaptainId) add("vice", "Vice-captain", (!r.viceCaptainRequired || viceIn) && (!t.viceCaptainId || (viceIn && t.viceCaptainId !== t.captainId)), t.viceCaptainId && t.viceCaptainId === t.captainId ? "The vice-captain can't also be the captain" : viceIn ? `Vice-captain: ${m.find((x) => x.studentId === t.viceCaptainId)?.student.fullName}` : r.viceCaptainRequired ? "Choose a vice-captain" : "The vice-captain is no longer in the squad");
  if (r.mandatoryPositions.length) { const missing = r.mandatoryPositions.filter((p) => !m.some((x) => x.position === p)); add("positions", "Mandatory positions", !missing.length, missing.length ? `Not filled: ${missing.join(", ")}` : "All filled"); }
  if (r.positions.length) { const bad = m.filter((x) => x.position && !r.positions.includes(x.position)); if (bad.length) add("posAllowed", "Positions", false, `Not an allowed position for: ${bad.map((x) => x.student.fullName).join(", ")}`); }
  if (r.minPerGender) { const g = (x: string) => m.filter((y) => y.student.gender === x).length; add("mixed", "Mixed-team composition", g("MALE") >= r.minPerGender && g("FEMALE") >= r.minPerGender, `${g("FEMALE")} women, ${g("MALE")} men; at least ${r.minPerGender} of each`); }
  if (r.managerRequired) add("manager", "Team manager", !!t.managerId || (!!t.delegationId && (await prisma.delegationManager.count({ where: { delegationId: t.delegationId } })) > 0), t.manager ? `Manager: ${t.manager.name}` : "Assign a team manager");
  const inst = await institutionCheck(ctx, t.institutionId, false);
  add("institution", "Institution permitted", !inst.problem, inst.problem ?? `${t.institution?.officialName ?? "—"} may take part`);
  let ok = 0, pending = 0;
  const playerIssues: string[] = [];
  for (const x of m) {
    const p = await playerProblems(t, ctx, x.student);
    if (p.blocking.length) playerIssues.push(`${x.student.fullName}: ${p.blocking.join("; ")}`);
    else if (p.warnings.length) pending++;
    else ok++;
  }
  if (playerIssues.length) out.push({ key: "playersValid", label: "Player eligibility and restrictions", state: "BLOCK", detail: playerIssues.join(" · ") });
  out.push({ key: "verified", label: "Eligibility verification", state: n && ok === n ? "OK" : pending ? "WARN" : n ? "OK" : "INFO", detail: `${ok}/${n} verified${pending ? `; ${pending} awaiting verification (needed before approval)` : ""}` });
  const { documentChecklist, missingDocs } = await import("./registration-service");
  const s = await loadSubject("team", t.id);
  const missing = missingDocs(await documentChecklist(s, ctx));
  add("documents", "Required team documents", !missing.length, missing.length ? `Missing: ${missing.map((d) => d.label).join(", ")}` : "Complete");
  const dl = deadlinesFor(ctx, t.eventId);
  if (dl.submission) out.push({ key: "deadline", label: "Squad submission deadline", state: dl.submission < new Date() && EDITING.includes(t.squadStatus) ? "BLOCK" : "INFO", detail: `${dl.submission.toISOString().slice(0, 16).replace("T", " ")} UTC${dl.submission < new Date() ? " — passed" : ""}` });
  const blocking = out.filter((c) => c.state === "BLOCK");
  return { t, ctx, rules: r, checks: out, blocking, pendingVerification: pending, ready: n > 0 && !blocking.length, approvable: n > 0 && !blocking.length && pending === 0, deadlines: dl, counts: { n, starters, subs, reserves, unplaced } };
}
/** While being built, the squad shows Draft / Incomplete / Ready automatically. */
async function refreshReadiness(teamId: string, a: Actorish) {
  const t = await prisma.team.findUniqueOrThrow({ where: { id: teamId }, select: { squadStatus: true, _count: { select: { members: true } } } });
  if (!EDITING.includes(t.squadStatus)) return;
  const v = await validateSquad(teamId);
  const to = t._count.members === 0 ? (t.squadStatus === "NOT_STARTED" ? "NOT_STARTED" : "DRAFT") : v.ready ? "READY" : "INCOMPLETE";
  if (to !== t.squadStatus) await setStatus(teamId, t.squadStatus, to, a, "Recalculated from the squad rules");
}
/** Edits are allowed while the squad is being built or a correction was asked for, before the final roster deadline. */
async function assertEditable(t: Team, ctx: Context) {
  assertOpen(t);
  if (!EDITING.includes(t.squadStatus) && t.squadStatus !== "CORRECTION_REQUESTED") {
    throw new ApiError(409, t.squadStatus === "LOCKED" ? "The squad is locked. Changes need a replacement request (or an organiser's authorised unlock)." : t.squadStatus === "APPROVED" ? "The squad is approved. Changes need a replacement request" + (rulesFor(ctx, t.event).changesAfterApproval === "REOPEN" ? ", or reopen the squad for changes (it will need approval again)." : ".") : `The squad is ${SQUAD_LABEL[t.squadStatus]?.toLowerCase()}; it can't be changed now.`);
  }
  const fin = deadlinesFor(ctx, t.eventId).final;
  if (fin && fin < new Date()) throw new ApiError(409, `The final roster deadline (${fin.toISOString().slice(0, 16).replace("T", " ")} UTC) has passed. Only authorised exceptions are possible.`);
}

// ---------------------------------------------------------------- manager actions
export async function addPlayer(teamId: string, who: { studentId?: string; sportsId?: string }, place: { squadRole?: string; position?: string | null; shirt?: number | null }, v: Viewer, ip: string | null) {
  const t = await loadTeam(teamId);
  await assertRunner(t, v);
  const ctx = await contextOf(t.tournamentId);
  await assertEditable(t, ctx);
  const st = who.studentId ? await prisma.student.findUnique({ where: { id: who.studentId }, select: { id: true, fullName: true, status: true, gender: true, dob: true, institutionId: true } })
    : who.sportsId ? await prisma.student.findUnique({ where: { sportsId: who.sportsId.trim().toUpperCase() }, select: { id: true, fullName: true, status: true, gender: true, dob: true, institutionId: true } }) : null;
  if (!st) throw new ApiError(404, "No registered athlete has this record. Players must register first.", { sportsId: "Not found" });
  if (t.members.some((m) => m.studentId === st.id)) throw new ApiError(409, `${st.fullName} is already in the squad.`);
  const rules = rulesFor(ctx, t.event);
  if (rules.max != null && t.members.length >= rules.max) throw new ApiError(409, `The squad is full (${rules.max}).`);
  const p = await playerProblems(t, ctx, st);
  if (p.blocking.length) throw new ApiError(409, `${st.fullName} can't be added: ${p.blocking.join("; ")}.`);
  const placed = checkPlacement(rules, place, t.members);
  // Two managers adding the same athlete to two teams of one event at the same moment: the tournament row lock
  // serialises the writes and the "already in another team" rule is checked again inside the transaction.
  const { lockTournament } = await import("./registration-rules");
  await prisma.$transaction(async (tx) => {
    await lockTournament(tx, t.tournamentId);
    if (!rules.multipleTeamsPerEvent) {
      const other = await tx.teamMember.findFirst({ where: { studentId: st.id, team: { eventId: t.eventId, status: { notIn: [...CLOSED] }, NOT: { id: t.id } } }, include: { team: { select: { name: true } } } });
      if (other) throw new ApiError(409, `${st.fullName} can't be added: already in ${other.team.name} for this event.`);
    }
    if (rules.max != null && (await tx.teamMember.count({ where: { teamId } })) >= rules.max) throw new ApiError(409, `The squad is full (${rules.max}).`);
    if (await tx.teamMember.findUnique({ where: { teamId_studentId: { teamId, studentId: st.id } } })) throw new ApiError(409, `${st.fullName} is already in the squad.`);
    await tx.teamMember.create({ data: { teamId, studentId: st.id, addedById: v.id, ...placed } });
  }, { timeout: 15_000 });
  await event(teamId, "PLAYER_ADDED", actorOf(v), { studentId: st.id, to: st.fullName, details: placed });
  await afterRosterEdit(t, v, `${st.fullName} added`, ip);
  return { warnings: p.warnings };
}
export async function removePlayer(teamId: string, studentId: string, reason: string | null, v: Viewer, ip: string | null) {
  const t = await loadTeam(teamId);
  await assertRunner(t, v);
  await assertEditable(t, await contextOf(t.tournamentId));
  const m = t.members.find((x) => x.studentId === studentId);
  if (!m) throw new ApiError(404, "That player isn't in the squad.");
  await prisma.teamMember.delete({ where: { id: m.id } });
  if (t.captainId === studentId || t.viceCaptainId === studentId) await prisma.team.update({ where: { id: teamId }, data: { ...(t.captainId === studentId ? { captainId: null } : {}), ...(t.viceCaptainId === studentId ? { viceCaptainId: null } : {}) } });
  await event(teamId, "PLAYER_REMOVED", actorOf(v), { studentId, from: m.student.fullName, reason, details: { squadRole: m.squadRole, position: m.position, wasCaptain: t.captainId === studentId, wasVice: t.viceCaptainId === studentId } });
  await afterRosterEdit(t, v, `${m.student.fullName} removed`, ip);
}
function checkPlacement(rules: SquadRules, place: { squadRole?: string; position?: string | null; shirt?: number | null }, members: Team["members"], self?: string) {
  const squadRole = place.squadRole ?? "SQUAD";
  if (!(squadRole in SQUAD_ROLES)) throw new ApiError(400, "Choose starter, bench, substitute or reserve.", { squadRole: "Invalid" });
  const position = place.position?.trim() || null;
  if (position && position.length > 40) throw new ApiError(400, "Position: at most 40 characters.", { position: "Too long" });
  if (position && rules.positions.length && !rules.positions.includes(position)) throw new ApiError(400, `Position must be one of: ${rules.positions.join(", ")}.`, { position: "Not allowed" });
  const shirt = place.shirt ?? null;
  if (shirt != null && (!Number.isInteger(shirt) || shirt < 0 || shirt > 999)) throw new ApiError(400, "Shirt number: 0–999.", { shirt: "Invalid" });
  if (shirt != null && members.some((m) => m.shirt === shirt && m.studentId !== self)) throw new ApiError(409, `Shirt ${shirt} is already taken in this squad.`, { shirt: "Taken" });
  return { squadRole, position, shirt };
}
export async function updatePlayer(teamId: string, studentId: string, place: { squadRole?: string; position?: string | null; shirt?: number | null }, v: Viewer, ip: string | null) {
  const t = await loadTeam(teamId);
  await assertRunner(t, v);
  const ctx = await contextOf(t.tournamentId);
  await assertEditable(t, ctx);
  const m = t.members.find((x) => x.studentId === studentId);
  if (!m) throw new ApiError(404, "That player isn't in the squad.");
  const placed = checkPlacement(rulesFor(ctx, t.event), { squadRole: place.squadRole ?? m.squadRole, position: place.position === undefined ? m.position : place.position, shirt: place.shirt === undefined ? m.shirt : place.shirt }, t.members, studentId);
  await prisma.teamMember.update({ where: { id: m.id }, data: placed });
  await event(teamId, "PLAYER_UPDATED", actorOf(v), { studentId, from: JSON.stringify({ squadRole: m.squadRole, position: m.position, shirt: m.shirt }), to: JSON.stringify(placed) });
  await afterRosterEdit(t, v, `${m.student.fullName} updated`, ip);
}
/** Captain / vice-captain: an eligible member of the squad; only one of each; changes recorded. */
export async function setLeader(teamId: string, which: "CAPTAIN" | "VICE", studentId: string | null, v: Viewer, ip: string | null, reason?: string | null) {
  const t = await loadTeam(teamId);
  const role = await squadRole(t, v);
  const ctx = await contextOf(t.tournamentId);
  const capDl = deadlinesFor(ctx, t.eventId).captain;
  if (role === "ORGANISER") {
    // The organiser may designate leaders (e.g. after a replacement); a locked squad must be unlocked first.
    assertOpen(t);
    if (t.squadStatus === "LOCKED") throw new ApiError(409, "The squad is locked. Unlock it (authorised exception) first.");
    if (!reason || reason.trim().length < 5) throw new ApiError(400, "Give the reason for the organiser's designation.", { reason: "Required" });
  } else {
    if (role !== "MANAGER" && role !== "INSTITUTION") await assertRunner(t, v);
    await assertEditable(t, ctx);
    if (capDl && capDl < new Date()) throw new ApiError(409, `The captain selection deadline (${capDl.toISOString().slice(0, 16).replace("T", " ")} UTC) has passed. Ask the organiser.`);
  }
  if (studentId && !t.members.some((m) => m.studentId === studentId)) throw new ApiError(400, "The captain and vice-captain must be in the squad.");
  if (which === "VICE" && studentId && studentId === t.captainId) throw new ApiError(400, "The captain can't also be the vice-captain.");
  if (which === "CAPTAIN" && studentId && studentId === t.viceCaptainId) await prisma.team.update({ where: { id: teamId }, data: { viceCaptainId: null } });
  const before = which === "CAPTAIN" ? t.captainId : t.viceCaptainId;
  await prisma.team.update({ where: { id: teamId }, data: which === "CAPTAIN" ? { captainId: studentId } : { viceCaptainId: studentId } });
  const name = (id: string | null) => (id ? t.members.find((m) => m.studentId === id)?.student.fullName ?? id : null);
  await event(teamId, which === "CAPTAIN" ? "CAPTAIN" : "VICE_CAPTAIN", actorOf(v), { studentId, from: name(before), to: name(studentId), reason: reason ?? null, details: role === "ORGANISER" ? { byOrganiser: true, afterDeadline: !!capDl && capDl < new Date() } : {} });
  await afterRosterEdit(t, v, `${which === "CAPTAIN" ? "Captain" : "Vice-captain"}: ${name(studentId) ?? "none"}`, ip);
}
export async function setTeamDetails(teamId: string, input: { description?: string | null }, v: Viewer) {
  const t = await loadTeam(teamId);
  await assertRunner(t, v);
  assertOpen(t);
  const d = input.description?.trim().slice(0, 1000) || null;
  await prisma.team.update({ where: { id: teamId }, data: { description: d } });
  await event(teamId, "DETAILS", actorOf(v), { to: d });
}
/** Team logo / photo: an image only (checked from its bytes), at most 2 MB. Shown publicly with the team. */
export async function uploadLogo(teamId: string, file: { data: Uint8Array }, v: Viewer) {
  const t = await loadTeam(teamId);
  await assertRunner(t, v);
  assertOpen(t);
  if (file.data.length > 2 * 1024 * 1024) throw new ApiError(413, "The image is larger than 2 MB.");
  const { saveFile, sniffMime } = await import("./storage");
  const mime = sniffMime(file.data);
  if (!mime || !["image/jpeg", "image/png", "image/webp"].includes(mime)) throw new ApiError(415, "Upload a JPG, PNG or WEBP image.");
  const key = await saveFile(file.data, mime);
  await prisma.team.update({ where: { id: teamId }, data: { logoKey: key, logoMime: mime } });
  await event(teamId, "LOGO", actorOf(v), { details: { sha256: createHash("sha256").update(file.data).digest("hex").slice(0, 16) } });
}
/** Assign or change the team manager: an active team-manager account of the team's own institution. */
export async function assignManager(teamId: string, staffId: string | null, v: Viewer, ip: string | null) {
  const t = await loadTeam(teamId);
  const role = await squadRole(t, v);
  if (role !== "INSTITUTION" && role !== "ORGANISER") { if (!role) throw new ApiError(404, "Team not found."); throw new ApiError(403, "The institution's representative or the organiser assigns the team manager."); }
  assertOpen(t);
  let name: string | null = null;
  if (staffId) {
    const u = await prisma.staffUser.findUnique({ where: { id: staffId }, select: { id: true, name: true, role: true, active: true, institutionId: true } });
    if (!u || !u.active || u.role !== "TEAM_MANAGER") throw new ApiError(400, "Choose an active team-manager account.", { staffId: "Not a team manager" });
    if (!t.institutionId || u.institutionId !== t.institutionId) throw new ApiError(400, "The manager must belong to the team's institution.", { staffId: "Other institution" });
    name = u.name;
  }
  await prisma.team.update({ where: { id: teamId }, data: { managerId: staffId } });
  await event(teamId, "MANAGER", actorOf(v), { from: t.manager?.name ?? null, to: name });
  await audit({ actor: viewerActor(v), action: "TEAM_CHANGED", entityType: "Team", entityId: teamId, summary: `${t.name}: manager ${t.manager?.name ?? "none"} → ${name ?? "none"}`, ip });
  if (staffId) await notifyStaff([staffId], { kind: "TEAM", title: `You manage ${t.name}`, body: `${t.event.sport.name} · ${t.event.name}`, link: `/portal/teams/${teamId}`, tournamentId: t.tournamentId });
}
async function afterRosterEdit(t: Team, v: Viewer, summary: string, ip: string | null) {
  await audit({ actor: viewerActor(v), action: "TEAM_CHANGED", entityType: "Team", entityId: t.id, summary: `${t.name}: ${summary}`, ip });
  if (t.status === "DRAFT") { const s = await loadSubject("team", t.id); const { transition } = await import("./registration-workflow"); await transition(s, "STARTED", { actor: viewerActor(v), notes: "Squad changed", quiet: true }); }
  if (t.squadStatus === "NOT_STARTED") await setStatus(t.id, "NOT_STARTED", "DRAFT", actorOf(v), "Squad started");
  await refreshReadiness(t.id, actorOf(v));
}

// ---------------------------------------------------------------- submission / resubmission
async function snapshot(teamId: string) {
  const t = await prisma.team.findUniqueOrThrow({ where: { id: teamId }, include: { members: { include: { student: { select: { id: true, fullName: true, sportsId: true } } }, orderBy: { createdAt: "asc" } } } });
  return { captainId: t.captainId, viceCaptainId: t.viceCaptainId, players: t.members.map((m) => ({ studentId: m.studentId, name: m.student.fullName, sportsId: m.student.sportsId, squadRole: m.squadRole, position: m.position, shirt: m.shirt })) };
}
async function freeze(teamId: string, kind: string, a: Actorish, note?: string | null) {
  const snap = await snapshot(teamId);
  const t = await prisma.team.update({ where: { id: teamId }, data: { squadVersion: { increment: 1 } }, select: { squadVersion: true } });
  await prisma.squadVersion.create({ data: { teamId, version: t.squadVersion, kind, snapshot: JSON.stringify(snap), note: note ?? null, createdById: a.id, createdByName: a.name } });
  return t.squadVersion;
}
/** Called when the team registration is submitted (Part 5): the squad goes for review with it. */
export async function onTeamSubmitted(teamId: string, v: Viewer) {
  const t = await prisma.team.findUniqueOrThrow({ where: { id: teamId }, select: { squadStatus: true } });
  if (!EDITING.includes(t.squadStatus)) return;
  const a = actorOf(v);
  await setStatus(teamId, t.squadStatus, "SUBMITTED", a, "Submitted with the team registration", { squadSubmittedAt: new Date() });
  await setStatus(teamId, "SUBMITTED", "PENDING_REVIEW", { id: null, name: "System", type: "SYSTEM" }, "Waiting for the organiser's review");
  await freeze(teamId, "SUBMITTED", a);
}
/** After a squad correction: back to the organiser. The previous version stays. */
export async function resubmitSquad(teamId: string, response: string, v: Viewer, ip: string | null) {
  const t = await loadTeam(teamId);
  await assertRunner(t, v);
  assertOpen(t);
  if (t.squadStatus !== "CORRECTION_REQUESTED") throw new ApiError(409, "Only a squad sent back for correction can be resubmitted.");
  if (t.squadCorrectionDeadline && t.squadCorrectionDeadline < new Date()) throw new ApiError(409, "The correction deadline has passed. Ask the organiser to extend it.");
  if (response.trim().length < 2) throw new ApiError(400, "Say what you changed.", { response: "Required" });
  const val = await validateSquad(teamId);
  if (!val.ready) throw new ApiError(400, "The squad still has problems.", Object.fromEntries(val.blocking.map((b) => [b.key, `${b.label}: ${b.detail}`])));
  const a = actorOf(v);
  await setStatus(teamId, "CORRECTION_REQUESTED", "RESUBMITTED", a, response.trim(), { lockedAt: new Date(), squadSubmittedAt: new Date() });
  await setStatus(teamId, "RESUBMITTED", "PENDING_REVIEW", { id: null, name: "System", type: "SYSTEM" });
  await freeze(teamId, "RESUBMITTED", a, response.trim());
  await audit({ actor: viewerActor(v), action: "TEAM_CHANGED", entityType: "Team", entityId: teamId, summary: `${t.name}: squad resubmitted`, ip });
  await notifyStaff(await reviewersOf(t.tournamentId), { kind: "TEAM", title: `Squad resubmitted: ${t.name}`, body: response.trim().slice(0, 300), link: `/admin/tournaments/${t.tournamentId}/teams/${teamId}`, tournamentId: t.tournamentId });
}
/** An approved (not locked) squad reopened for changes, where the tournament allows it. It must be approved again. */
export async function reopenSquad(teamId: string, reason: string, v: Viewer, ip: string | null) {
  const t = await loadTeam(teamId);
  await assertRunner(t, v);
  assertOpen(t);
  const ctx = await contextOf(t.tournamentId);
  if (t.squadStatus !== "APPROVED") throw new ApiError(409, t.squadStatus === "LOCKED" ? "A locked squad can't be reopened; use a replacement request." : "Only an approved squad can be reopened.");
  if (rulesFor(ctx, t.event).changesAfterApproval !== "REOPEN") throw new ApiError(409, "This tournament doesn't allow changes after approval except by replacement.");
  const fin = deadlinesFor(ctx, t.eventId).final;
  if (fin && fin < new Date()) throw new ApiError(409, "The final roster deadline has passed.");
  if (reason.trim().length < 5) throw new ApiError(400, "Say why the squad needs changing.", { reason: "Required" });
  await setStatus(teamId, "APPROVED", "DRAFT", actorOf(v), `Reopened for changes: ${reason.trim()}`, { lockedAt: null });
  await refreshReadiness(teamId, actorOf(v));
  await audit({ actor: viewerActor(v), action: "TEAM_CHANGED", entityType: "Team", entityId: teamId, summary: `${t.name}: approved squad reopened for changes`, reason, ip });
  await notifyStaff(await reviewersOf(t.tournamentId), { kind: "TEAM", title: `Squad reopened: ${t.name}`, body: reason.trim(), link: `/admin/tournaments/${t.tournamentId}/teams/${teamId}`, tournamentId: t.tournamentId });
}
/** Manager submits a reopened squad again. */
export async function submitSquadAgain(teamId: string, v: Viewer, ip: string | null) {
  const t = await loadTeam(teamId);
  await assertRunner(t, v);
  assertOpen(t);
  if (!EDITING.includes(t.squadStatus)) throw new ApiError(409, `The squad is ${SQUAD_LABEL[t.squadStatus]?.toLowerCase()}.`);
  if (t.status === "DRAFT" || t.status === "STARTED") throw new ApiError(409, "Submit the team registration: the squad goes with it.");
  const val = await validateSquad(teamId);
  if (!val.ready) throw new ApiError(400, "The squad still has problems.", Object.fromEntries(val.blocking.map((b) => [b.key, `${b.label}: ${b.detail}`])));
  await prisma.team.update({ where: { id: teamId }, data: { lockedAt: new Date() } });
  await onTeamSubmitted(teamId, v);
  await audit({ actor: viewerActor(v), action: "TEAM_CHANGED", entityType: "Team", entityId: teamId, summary: `${t.name}: squad submitted again`, ip });
}

// ---------------------------------------------------------------- organiser review
/** Approves a valid squad. A squad that breaks a rule is approved only by an authorised organiser, where the
 *  tournament allows overrides, with a reason naming the rules (recorded and audited). */
export async function approveSquad(teamId: string, notes: string | null, v: Viewer, ip: string | null, override?: { reason: string }) {
  const t = await loadTeam(teamId);
  await assertOrganiser(t, v);
  assertOpen(t);
  if (t.squadStatus !== "PENDING_REVIEW") throw new ApiError(409, `A squad that is ${SQUAD_LABEL[t.squadStatus]?.toLowerCase()} can't be approved.`);
  if (["DRAFT", "STARTED"].includes(t.status)) throw new ApiError(409, "The team registration hasn't been submitted.");
  const val = await validateSquad(teamId);
  const problems = [...val.blocking.map((b) => `${b.label}: ${b.detail}`), ...(val.pendingVerification ? [`Eligibility verification: ${val.pendingVerification} player(s) not yet verified`] : [])];
  if (problems.length) {
    if (!override) throw new ApiError(409, `The squad can't be approved yet: ${problems.join(" · ")}`);
    if (!val.rules.overridesAllowed) throw new ApiError(409, "This tournament doesn't allow squads that break its rules to be approved.");
    await assertOrganiser(t, v, "teams.override");
    if (override.reason.trim().length < 10) throw new ApiError(400, "Give the reason for the override (at least 10 characters).", { reason: "Required" });
    await event(teamId, "OVERRIDE", actorOf(v), { reason: override.reason.trim(), details: { rules: [...val.blocking.map((b) => b.key), ...(val.pendingVerification ? ["verified"] : [])], problems } });
    await audit({ actor: viewerActor(v), action: "TEAM_CHANGED", entityType: "Team", entityId: teamId, summary: `${t.name}: squad approved with an override`, reason: override.reason, details: { problems }, ip });
  }
  await setStatus(teamId, "PENDING_REVIEW", "APPROVED", actorOf(v), notes, { squadApprovedAt: new Date(), squadApprovedById: v.id, squadCorrection: null });
  await freeze(teamId, "APPROVED", actorOf(v), notes);
  await audit({ actor: viewerActor(v), action: "TEAM_CHANGED", entityType: "Team", entityId: teamId, summary: `${t.name}: squad approved`, ip });
  await notifyParties(await loadSubject("team", teamId), `Squad approved: ${t.name}`, notes ? `The organiser approved the squad: ${notes}` : "The organiser approved the squad.");
}
export async function rejectSquad(teamId: string, reason: string, v: Viewer, ip: string | null) {
  const t = await loadTeam(teamId);
  await assertOrganiser(t, v);
  assertOpen(t);
  if (reason.trim().length < 5) throw new ApiError(400, "Give the reason (the team sees it).", { reason: "Required" });
  await setStatus(teamId, t.squadStatus, "REJECTED", actorOf(v), reason.trim());
  await audit({ actor: viewerActor(v), action: "TEAM_CHANGED", entityType: "Team", entityId: teamId, summary: `${t.name}: squad rejected`, reason, ip });
  await notifyParties(await loadSubject("team", teamId), `Squad rejected: ${t.name}`, reason.trim());
}
export async function requestSquadCorrection(teamId: string, message: string, deadlineAt: Date | null, v: Viewer, ip: string | null) {
  const t = await loadTeam(teamId);
  await assertOrganiser(t, v);
  assertOpen(t);
  if (message.trim().length < 10) throw new ApiError(400, "Explain what to correct (at least 10 characters).", { message: "Required" });
  if (deadlineAt && deadlineAt <= new Date()) throw new ApiError(400, "The deadline must be in the future.", { deadline: "In the past" });
  await setStatus(teamId, t.squadStatus, "CORRECTION_REQUESTED", actorOf(v), message.trim(), { lockedAt: null, squadCorrection: message.trim(), squadCorrectionDeadline: deadlineAt });
  await audit({ actor: viewerActor(v), action: "TEAM_CHANGED", entityType: "Team", entityId: teamId, summary: `${t.name}: squad correction requested`, reason: message, ip });
  await notifyParties(await loadSubject("team", teamId), `Squad correction required: ${t.name}`, `${message.trim()}${deadlineAt ? ` (by ${deadlineAt.toUTCString()})` : ""}`);
}
export async function lockSquad(teamId: string, v: Viewer | null, ip: string | null) {
  const t = await loadTeam(teamId);
  if (v) await assertOrganiser(t, v);
  assertOpen(t);
  if (t.squadStatus !== "APPROVED") throw new ApiError(409, "Only an approved squad can be locked.");
  await setStatus(teamId, "APPROVED", "LOCKED", actorOf(v), v ? "Locked by the organiser" : "Final roster deadline passed", { squadLockedById: v?.id ?? null, lockedAt: t.lockedAt ?? new Date() });
  await freeze(teamId, "LOCKED", actorOf(v));
  await audit({ actor: v ? viewerActor(v) : { type: "SYSTEM" }, action: "TEAM_CHANGED", entityType: "Team", entityId: teamId, summary: `${t.name}: squad locked`, ip });
  await notifyParties(await loadSubject("team", teamId), `Squad locked: ${t.name}`, "The squad is now final. Changes need a replacement request (where the tournament allows it).");
}
export async function unlockSquad(teamId: string, reason: string, v: Viewer, ip: string | null) {
  const t = await loadTeam(teamId);
  await assertOrganiser(t, v, "teams.unlock");
  assertOpen(t);
  if (t.squadStatus !== "LOCKED") throw new ApiError(409, "The squad isn't locked.");
  if (reason.trim().length < 10) throw new ApiError(400, "Give the reason for the exception (at least 10 characters).", { reason: "Required" });
  await setStatus(teamId, "LOCKED", "APPROVED", actorOf(v), `Unlocked (authorised exception): ${reason.trim()}`, { squadLockedById: null });
  await freeze(teamId, "UNLOCKED", actorOf(v), reason.trim());
  await audit({ actor: viewerActor(v), action: "TEAM_CHANGED", entityType: "Team", entityId: teamId, summary: `${t.name}: squad unlocked`, reason, ip });
}
export async function commentSquad(teamId: string, text: string, v: Viewer) {
  const t = await loadTeam(teamId);
  await assertOrganiser(t, v);
  if (text.trim().length < 2) throw new ApiError(400, "Write the comment.", { comment: "Required" });
  await event(teamId, "COMMENT", actorOf(v), { reason: text.trim().slice(0, 2000) });
}
/** Team withdrawn, cancelled, rejected or disqualified (Part 5): the squad follows; history kept. */
export async function onTeamClosed(teamId: string, status: string, reason: string | null) {
  const t = await prisma.team.findUnique({ where: { id: teamId }, select: { squadStatus: true } });
  if (!t || t.squadStatus === "WITHDRAWN" || !canMoveSquad(t.squadStatus, "WITHDRAWN")) return;
  await setStatus(teamId, t.squadStatus, "WITHDRAWN", { id: null, name: "System", type: "SYSTEM" }, `Team ${regLabel(status).toLowerCase()}${reason ? `: ${reason}` : ""}`);
}

// ---------------------------------------------------------------- replacements
const OPEN_REPLACEMENT = ["SUBMITTED", "PENDING_REVIEW", "PENDING", "CORRECTION_REQUESTED"];
/** Manager asks to replace a player in an approved / locked squad, within the rules, limit and deadline. */
export async function requestReplacement(teamId: string, input: { outStudentId: string; inStudentId?: string; inSportsId?: string; reasonCategory: string; reason: string }, v: Viewer, ip: string | null) {
  const t = await loadTeam(teamId);
  await assertRunner(t, v);
  assertOpen(t);
  const ctx = await contextOf(t.tournamentId);
  const rules = rulesFor(ctx, t.event);
  if (!["APPROVED", "LOCKED"].includes(t.squadStatus)) throw new ApiError(409, "Until the squad is approved, change players directly.");
  if (t.squadStatus === "LOCKED" && !rules.replacementsAfterLock) throw new ApiError(409, "This tournament doesn't allow replacements once the squad is locked.");
  const dl = deadlinesFor(ctx, t.eventId).replacement;
  if (dl && dl < new Date()) throw new ApiError(409, `The replacement deadline (${dl.toISOString().slice(0, 16).replace("T", " ")} UTC) has passed.`);
  if (!(input.reasonCategory in REPLACEMENT_REASONS)) throw new ApiError(400, "Choose the reason.", { reasonCategory: "Required" });
  if (input.reason.trim().length < 5) throw new ApiError(400, "Explain the reason (at least 5 characters).", { reason: "Required" });
  if (rules.replacementLimit != null && (await prisma.replacementRequest.count({ where: { teamId, status: "APPROVED" } })) >= rules.replacementLimit) throw new ApiError(409, `The team has used its ${rules.replacementLimit} replacement(s).`);
  const out = t.members.find((m) => m.studentId === input.outStudentId);
  if (!out) throw new ApiError(400, "That player isn't in the squad.", { outStudentId: "Not in the squad" });
  if (await prisma.replacementRequest.findFirst({ where: { teamId, outStudentId: out.studentId, status: { in: OPEN_REPLACEMENT } } })) throw new ApiError(409, "A replacement for this player is already waiting.");
  const incoming = input.inStudentId ? await prisma.student.findUnique({ where: { id: input.inStudentId }, select: { id: true, fullName: true, status: true, gender: true, dob: true, institutionId: true } })
    : input.inSportsId ? await prisma.student.findUnique({ where: { sportsId: input.inSportsId.trim().toUpperCase() }, select: { id: true, fullName: true, status: true, gender: true, dob: true, institutionId: true } }) : null;
  if (!incoming) throw new ApiError(404, "The replacement must be a registered athlete.", { inStudentId: "Not found" });
  if (t.members.some((m) => m.studentId === incoming.id)) throw new ApiError(409, `${incoming.fullName} is already in the squad.`);
  const p = await playerProblems(t, ctx, incoming);
  if (p.blocking.length) throw new ApiError(409, `${incoming.fullName} can't join: ${p.blocking.join("; ")}.`);
  const r = await prisma.replacementRequest.create({ data: { teamId, outStudentId: out.studentId, inStudentId: incoming.id, reason: input.reason.trim(), reasonCategory: input.reasonCategory, status: "PENDING_REVIEW", requestedBy: v.name, requestedById: v.id, squadStatusAtRequest: t.squadStatus, submittedAt: new Date() } });
  await event(teamId, "REPLACEMENT_REQUESTED", actorOf(v), { from: out.student.fullName, to: incoming.fullName, studentId: out.studentId, reason: input.reason.trim(), details: { requestId: r.id, category: input.reasonCategory, warnings: p.warnings } });
  await audit({ actor: viewerActor(v), action: "TEAM_CHANGED", entityType: "ReplacementRequest", entityId: r.id, summary: `${t.name}: replacement requested (${out.student.fullName} → ${incoming.fullName})`, reason: input.reason, ip });
  await notifyStaff(await reviewersOf(t.tournamentId), { kind: "TEAM", title: `Replacement request: ${t.name}`, body: `${out.student.fullName} → ${incoming.fullName}: ${REPLACEMENT_REASONS[input.reasonCategory as keyof typeof REPLACEMENT_REASONS]} — ${input.reason.trim()}`.slice(0, 500), link: `/admin/tournaments/${t.tournamentId}/teams/${teamId}`, tournamentId: t.tournamentId });
  return { id: r.id, warnings: p.warnings };
}
/** Supporting document for a replacement (private, kept with the team's documents). */
export async function attachReplacementDocument(requestId: string, file: { data: Uint8Array; name: string }, v: Viewer) {
  const r = await prisma.replacementRequest.findUnique({ where: { id: requestId } });
  if (!r) throw new ApiError(404, "Request not found.");
  const t = await loadTeam(r.teamId);
  await assertRunner(t, v);
  if (!OPEN_REPLACEMENT.includes(r.status)) throw new ApiError(409, "This request is already decided.");
  if (file.data.length > 10 * 1024 * 1024) throw new ApiError(413, "The file is larger than 10 MB.");
  const { saveFile, sniffMime } = await import("./storage");
  const mime = sniffMime(file.data);
  if (!mime || !["application/pdf", "image/jpeg", "image/png", "image/webp"].includes(mime)) throw new ApiError(415, "Upload a PDF, JPG, PNG or WEBP file.");
  const key = await saveFile(file.data, mime);
  const d = await prisma.registrationDocument.create({ data: { teamId: t.id, fieldKey: `REPLACEMENT:${r.id}`, label: "Replacement supporting document", storageKey: key, originalName: file.name.replace(/[^\w.\- ]/g, "_").slice(0, 100) || "document", mimeType: mime, size: file.data.length, sha256: createHash("sha256").update(file.data).digest("hex"), uploadedById: v.id, uploadedByType: v.type, uploadedByName: v.name } });
  await prisma.replacementRequest.update({ where: { id: requestId }, data: { documentId: d.id } });
  return { id: d.id };
}
export async function respondReplacement(requestId: string, response: string, v: Viewer) {
  const r = await prisma.replacementRequest.findUnique({ where: { id: requestId } });
  if (!r) throw new ApiError(404, "Request not found.");
  await assertRunner(await loadTeam(r.teamId), v);
  if (r.status !== "CORRECTION_REQUESTED") throw new ApiError(409, "The organiser hasn't asked for more information.");
  if (response.trim().length < 2) throw new ApiError(400, "Write your answer.", { response: "Required" });
  await prisma.replacementRequest.update({ where: { id: requestId }, data: { status: "PENDING_REVIEW", reason: `${r.reason}\n\nAnswer: ${response.trim()}`.slice(0, 3000), respondedAt: new Date() } });
  await event(r.teamId, "REPLACEMENT_RESPONSE", actorOf(v), { reason: response.trim(), details: { requestId } });
}
export async function withdrawReplacement(requestId: string, v: Viewer) {
  const r = await prisma.replacementRequest.findUnique({ where: { id: requestId } });
  if (!r) throw new ApiError(404, "Request not found.");
  await assertRunner(await loadTeam(r.teamId), v);
  if (!OPEN_REPLACEMENT.includes(r.status)) throw new ApiError(409, "This request is already decided.");
  await prisma.replacementRequest.update({ where: { id: requestId }, data: { status: "WITHDRAWN" } });
  await event(r.teamId, "REPLACEMENT_WITHDRAWN", actorOf(v), { details: { requestId } });
}
/**
 * Organiser decides. Approved: the incoming player takes the outgoing player's place (role and position); the
 * outgoing player leaves the live roster but stays in the squad versions and history, with who approved it, when and
 * why. Requesters can't decide their own request.
 */
export async function decideReplacement(requestId: string, decision: "APPROVED" | "REJECTED" | "CORRECTION_REQUESTED", note: string, v: Viewer, ip: string | null) {
  const r = await prisma.replacementRequest.findUnique({ where: { id: requestId } });
  if (!r) throw new ApiError(404, "Request not found.");
  const t = await loadTeam(r.teamId);
  await assertOrganiser(t, v);
  assertOpen(t);
  if (!["SUBMITTED", "PENDING_REVIEW", "PENDING"].includes(r.status)) throw new ApiError(409, "This request isn't waiting for a decision.");
  if (r.requestedById && r.requestedById === v.id) throw new ApiError(403, "You made this request; another organiser must decide it.");
  if (decision !== "APPROVED" && note.trim().length < 5) throw new ApiError(400, "Explain the decision (at least 5 characters).", { note: "Required" });
  const a = actorOf(v);
  if (decision !== "APPROVED") {
    await prisma.replacementRequest.update({ where: { id: requestId }, data: decision === "REJECTED" ? { status: "REJECTED", decidedById: v.id, decidedAt: new Date(), decisionNote: note.trim() } : { status: "CORRECTION_REQUESTED", infoRequest: note.trim() } });
    await event(t.id, decision === "REJECTED" ? "REPLACEMENT_REJECTED" : "REPLACEMENT_INFO_REQUESTED", a, { reason: note.trim(), details: { requestId } });
    await notifyParties(await loadSubject("team", t.id), `Replacement ${decision === "REJECTED" ? "rejected" : "needs more information"}: ${t.name}`, note.trim());
    return;
  }
  const ctx = await contextOf(t.tournamentId);
  const out = t.members.find((m) => m.studentId === r.outStudentId);
  if (!out) throw new ApiError(409, "The outgoing player is no longer in the squad. Reject this request.");
  const incoming = await prisma.student.findUnique({ where: { id: r.inStudentId }, select: { id: true, fullName: true, status: true, gender: true, dob: true, institutionId: true } });
  if (!incoming) throw new ApiError(409, "The replacement athlete no longer exists.");
  const p = await playerProblems(t, ctx, incoming);
  if (p.blocking.length) throw new ApiError(409, `Can't approve: ${incoming.fullName} — ${p.blocking.join("; ")}. Reject the request.`);
  const { lockTournament } = await import("./registration-rules");
  await prisma.$transaction(async (tx) => {
    await lockTournament(tx, t.tournamentId);
    if (!rulesFor(ctx, t.event).multipleTeamsPerEvent && (await tx.teamMember.findFirst({ where: { studentId: incoming.id, team: { eventId: t.eventId, status: { notIn: [...CLOSED] }, NOT: { id: t.id } } } }))) throw new ApiError(409, `${incoming.fullName} joined another team of this event meanwhile. Reject this request.`);
    await tx.teamMember.delete({ where: { id: out.id } });
    await tx.teamMember.create({ data: { teamId: t.id, studentId: incoming.id, squadRole: out.squadRole, position: out.position, addedById: v.id } });
    if (t.captainId === out.studentId || t.viceCaptainId === out.studentId) await tx.team.update({ where: { id: t.id }, data: { ...(t.captainId === out.studentId ? { captainId: null } : {}), ...(t.viceCaptainId === out.studentId ? { viceCaptainId: null } : {}) } });
    await tx.replacementRequest.update({ where: { id: requestId }, data: { status: "APPROVED", decidedById: v.id, decidedAt: new Date(), decisionNote: note.trim() || null } });
  });
  await event(t.id, "PLAYER_REPLACED", a, { studentId: out.studentId, from: out.student.fullName, to: incoming.fullName, reason: note.trim() || r.reason, details: { requestId, outStudentId: out.studentId, inStudentId: incoming.id, squadRole: out.squadRole, position: out.position, wasCaptain: t.captainId === out.studentId, wasVice: t.viceCaptainId === out.studentId, category: r.reasonCategory, requestedBy: r.requestedBy, approvedBy: v.name } });
  await freeze(t.id, "REPLACEMENT", a, `${out.student.fullName} replaced by ${incoming.fullName}: ${r.reason}`);
  await audit({ actor: viewerActor(v), action: "TEAM_CHANGED", entityType: "ReplacementRequest", entityId: requestId, summary: `${t.name}: replacement approved (${out.student.fullName} → ${incoming.fullName})`, reason: note, ip });
  // Downstream: the incoming player's verification case for this tournament, and the team's eligibility.
  const { syncForRegistration } = await import("./verification");
  await syncForRegistration("team", t.id, { actor: viewerActor(v) });
  await notifyParties(await loadSubject("team", t.id), `Replacement approved: ${t.name}`, `${incoming.fullName} replaces ${out.student.fullName}.${t.captainId === out.studentId ? " Choose a new captain." : ""}`);
}

// ---------------------------------------------------------------- deadlines job
/** Final roster deadline passed: approved squads are locked; squads not yet approved are reported to the organisers. */
export async function runSquadJobs(now = new Date()) {
  const ds = await prisma.tournamentDeadline.findMany({ where: { kind: "SQUAD_FINAL", active: true, at: { lt: now } }, select: { tournamentId: true, eventId: true } });
  let locked = 0;
  for (const d of ds) {
    const teams = await prisma.team.findMany({ where: { tournamentId: d.tournamentId, ...(d.eventId ? { eventId: d.eventId } : {}), squadStatus: "APPROVED" }, select: { id: true } });
    for (const t of teams) { try { await lockSquad(t.id, null, null); locked++; } catch { /* closed meanwhile */ } }
    const late = await prisma.team.count({ where: { tournamentId: d.tournamentId, ...(d.eventId ? { eventId: d.eventId } : {}), squadStatus: { in: ["PENDING_REVIEW", "CORRECTION_REQUESTED", "RESUBMITTED", "DRAFT", "INCOMPLETE", "READY"] }, status: { notIn: [...CLOSED] } } });
    if (late && teams.length + late > 0 && !(await prisma.tournamentActivity.findFirst({ where: { tournamentId: d.tournamentId, category: "NOTIFICATION", newValue: `squad-final-${d.eventId ?? "all"}` } }))) {
      await prisma.tournamentActivity.create({ data: { tournamentId: d.tournamentId, category: "NOTIFICATION", action: "Final roster deadline passed", newValue: `squad-final-${d.eventId ?? "all"}`, actorName: "System" } });
      await notifyStaff(await reviewersOf(d.tournamentId), { kind: "TEAM", title: "Final roster deadline passed", body: `${late} squad(s) weren't approved by the deadline. Only authorised exceptions can change them now.`, link: `/admin/tournaments/${d.tournamentId}/teams`, tournamentId: d.tournamentId });
    }
  }
  const { reminded } = await remindSquadDeadlines(now);
  return { locked, reminded };
}

// ---------------------------------------------------------------- reading
export async function squadDetail(teamId: string, v: Viewer) {
  const t = await loadTeam(teamId);
  const role = await squadRole(t, v);
  if (!role) throw new ApiError(404, "Team not found.");
  const val = await validateSquad(teamId);
  const ctx = val.ctx;
  const [cases, versions, events, replacements, managers] = await Promise.all([
    prisma.verificationCase.findMany({ where: { tournamentId: t.tournamentId, studentId: { in: t.members.map((m) => m.studentId) } }, select: { studentId: true, eligibility: true, status: true, reasons: true } }),
    prisma.squadVersion.findMany({ where: { teamId }, orderBy: { version: "desc" } }),
    prisma.squadEvent.findMany({ where: { teamId }, orderBy: { createdAt: "desc" }, take: 300 }),
    prisma.replacementRequest.findMany({ where: { teamId }, orderBy: { createdAt: "desc" } }),
    role === "INSTITUTION" || role === "ORGANISER" ? prisma.staffUser.findMany({ where: { role: "TEAM_MANAGER", active: true, institutionId: t.institutionId ?? "__none__" }, select: { id: true, name: true, email: true } }) : Promise.resolve([]),
  ]);
  const names = new Map((await prisma.student.findMany({ where: { id: { in: replacements.flatMap((r) => [r.outStudentId, r.inStudentId]) } }, select: { id: true, fullName: true } })).map((s) => [s.id, s.fullName ?? "Athlete"]));
  const staff = v.type === "STAFF" ? { id: v.id, role: v.role } : null;
  const perm = async (p: "teams.manage" | "teams.unlock" | "teams.override" | "teams.export") => !!staff && (await can(staff, p, { tournamentId: t.tournamentId }));
  const s: Subject = await loadSubject("team", teamId);
  const { documentChecklist } = await import("./registration-service");
  const { phaseOf, fromLegacyStatus } = await import("./tournament-lifecycle");
  const phase = t.event.tournament ? phaseOf(fromLegacyStatus(t.event.tournament.status, t.event.tournament.registrationClosesAt)) : null;
  return {
    t, role, s, val, ctx, docs: await documentChecklist(s, ctx), teamStatus: teamStatusOf(t, phase), impact: role === "ORGANISER" ? await teamImpact(teamId) : null, cases: new Map(cases.map((c) => [c.studentId, c])), versions, events: role === "ORGANISER" || role === "VIEWER" ? events : events.filter((e) => e.action !== "COMMENT"),
    replacements: replacements.map((r) => ({ ...r, outName: names.get(r.outStudentId) ?? r.outStudentId, inName: names.get(r.inStudentId) ?? r.inStudentId })), managers,
    can: { edit: (role === "MANAGER" || role === "INSTITUTION") && (EDITING.includes(t.squadStatus) || t.squadStatus === "CORRECTION_REQUESTED"), manage: await perm("teams.manage"), withdraw: !!staff && (await can(staff, "registrations.withdraw", { tournamentId: t.tournamentId })), disqualify: !!staff && (await can(staff, "registrations.reject", { tournamentId: t.tournamentId })), unlock: await perm("teams.unlock"), override: (await perm("teams.override")) && val.rules.overridesAllowed, export: await perm("teams.export"), runner: role === "MANAGER" || role === "INSTITUTION" },
  };
}
export type TeamFilters = { q?: string; institutionId?: string; sportId?: string; eventId?: string; squad?: string; eligibility?: string; review?: boolean; page?: number };
export async function listTeams(tournamentId: string, f: TeamFilters, v: Viewer, opts: { all?: boolean } = {}) {
  if (v.type !== "STAFF" || !(await can({ id: v.id, role: v.role }, "teams.view", { tournamentId }))) throw new ApiError(404, "Tournament not found.");
  const q = f.q?.trim();
  const where = { tournamentId, ...(f.review ? { squadReviewNeeded: true } : {}), ...(f.institutionId ? { institutionId: f.institutionId } : {}), ...(f.eventId ? { eventId: f.eventId } : f.sportId ? { event: { sportId: f.sportId } } : {}), ...(f.squad ? { squadStatus: f.squad } : {}), ...(q ? { OR: [{ name: { contains: q } }, { regNumber: { contains: q.toUpperCase() } }, { members: { some: { student: { fullName: { contains: q } } } } }] } : {}) };
  const teams = await prisma.team.findMany({ where, include: { event: { include: { sport: true } }, institution: { select: { officialName: true } }, members: { select: { studentId: true } }, replacements: { where: { status: { in: OPEN_REPLACEMENT } }, select: { id: true } } }, orderBy: [{ squadStatus: "asc" }, { name: "asc" }], take: opts.all ? 5000 : 1000 });
  const cases = await prisma.verificationCase.findMany({ where: { tournamentId, studentId: { in: teams.flatMap((t) => t.members.map((m) => m.studentId)) } }, select: { studentId: true, eligibility: true } });
  const el = new Map(cases.map((c) => [c.studentId, c.eligibility]));
  let rows = teams.map((t) => {
    const e = t.members.map((m) => el.get(m.studentId) ?? "PENDING");
    const eligibility = !e.length ? "NO_PLAYERS" : e.some((x) => x === "INELIGIBLE") ? "HAS_INELIGIBLE" : e.every((x) => x === "ELIGIBLE" || x === "EXEMPT") ? "ALL_ELIGIBLE" : "PENDING";
    return { ...t, players: t.members.length, eligible: e.filter((x) => x === "ELIGIBLE" || x === "EXEMPT").length, eligibility, openReplacements: t.replacements.length };
  });
  if (f.eligibility) rows = rows.filter((r) => r.eligibility === f.eligibility);
  const pageSize = 25, page = Math.max(1, f.page ?? 1);
  const counts = Object.fromEntries((await prisma.team.groupBy({ by: ["squadStatus"], where: { tournamentId }, _count: { _all: true } })).map((g) => [g.squadStatus, g._count._all]));
  return { rows: opts.all ? rows : rows.slice((page - 1) * pageSize, page * pageSize), total: rows.length, page, pageSize, counts };
}
const csvCell = (x: unknown) => { let s = x == null ? "" : String(x); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
/** Roster export: one row per player. No dates of birth, contact details or documents. Audited. */
export async function exportRosters(tournamentId: string, f: TeamFilters, v: Viewer, ip: string | null) {
  if (v.type !== "STAFF" || !(await can({ id: v.id, role: v.role }, "teams.view", { tournamentId }))) throw new ApiError(404, "Tournament not found.");
  if (!(await can({ id: v.id, role: v.role }, "teams.export", { tournamentId }))) throw new ApiError(403, "You do not have permission to export.");
  const { rows } = await listTeams(tournamentId, f, v, { all: true });
  const members = await prisma.teamMember.findMany({ where: { teamId: { in: rows.map((r) => r.id) } }, include: { student: { select: { fullName: true, sportsId: true } } }, orderBy: [{ teamId: "asc" }, { createdAt: "asc" }] });
  const cases = new Map((await prisma.verificationCase.findMany({ where: { tournamentId, studentId: { in: members.map((m) => m.studentId) } }, select: { studentId: true, eligibility: true } })).map((c) => [c.studentId, c.eligibility]));
  const header = ["Team", "Reference", "Institution", "Sport", "Event", "Registration status", "Squad status", "Player", "Sports ID", "Squad role", "Position", "Shirt", "Captain", "Vice-captain", "Eligibility"];
  const lines = [header];
  for (const t of rows) {
    const mine = members.filter((m) => m.teamId === t.id);
    if (!mine.length) lines.push([t.name, t.regNumber, t.institution?.officialName, t.event.sport.name, t.event.name, regLabel(t.status), SQUAD_LABEL[t.squadStatus], "", "", "", "", "", "", "", ""].map((x) => x ?? ""));
    for (const m of mine) lines.push([t.name, t.regNumber, t.institution?.officialName, t.event.sport.name, t.event.name, regLabel(t.status), SQUAD_LABEL[t.squadStatus], m.student.fullName, m.student.sportsId, SQUAD_ROLES[m.squadRole as SquadRole] ?? m.squadRole, m.position, m.shirt, t.captainId === m.studentId ? "yes" : "", t.viceCaptainId === m.studentId ? "yes" : "", cases.get(m.studentId) ?? "Not verified yet"].map((x) => (x ?? "") as string));
  }
  const csv = lines.map((l) => l.map(csvCell).join(",")).join("\r\n");
  await audit({ actor: viewerActor(v), action: "DATA_EXPORTED", entityType: "Tournament", entityId: tournamentId, summary: `Team rosters exported (${rows.length} teams, ${members.length} players)`, details: { filters: f }, ip });
  return { csv };
}

// ---------------------------------------------------------------- bulk lock (scope-limited)
/** Locks approved squads in a scope only: the whole tournament, one sport, one event/category, or one team. Squads
 *  not yet approved are listed, not locked. */
export async function lockSquads(tournamentId: string, scope: { sportId?: string | null; eventId?: string | null; teamId?: string | null }, v: Viewer, ip: string | null) {
  if (v.type !== "STAFF" || !(await can({ id: v.id, role: v.role }, "teams.view", { tournamentId }))) throw new ApiError(404, "Tournament not found.");
  if (!(await can({ id: v.id, role: v.role }, "teams.manage", { tournamentId }))) throw new ApiError(403, "You do not have permission to do this.");
  const where = { tournamentId, status: { notIn: [...CLOSED] }, ...(scope.teamId ? { id: scope.teamId } : scope.eventId ? { eventId: scope.eventId } : scope.sportId ? { event: { sportId: scope.sportId } } : {}) };
  const teams = await prisma.team.findMany({ where, select: { id: true, name: true, squadStatus: true } });
  if (scope.teamId && !teams.length) throw new ApiError(404, "Team not found in this tournament.");
  const locked: string[] = [], skipped: Array<{ name: string; status: string }> = [];
  for (const t of teams) {
    if (t.squadStatus === "LOCKED") continue;
    if (t.squadStatus !== "APPROVED") { skipped.push({ name: t.name, status: SQUAD_LABEL[t.squadStatus] ?? t.squadStatus }); continue; }
    await lockSquad(t.id, v, ip);
    locked.push(t.name);
  }
  await audit({ actor: viewerActor(v), action: "TEAM_CHANGED", entityType: "Tournament", entityId: tournamentId, summary: `Squads locked (${scope.teamId ? "one team" : scope.eventId ? "one event" : scope.sportId ? "one sport" : "whole tournament"}): ${locked.length} locked, ${skipped.length} not approved yet`, details: { scope, locked, skipped }, ip });
  return { locked, skipped };
}

// ---------------------------------------------------------------- team status (combined view for people and later modules)
export const TEAM_STATUS_LABEL: Record<string, string> = { DRAFT: "Draft", REGISTERED: "Registered", PENDING_APPROVAL: "Pending approval", SQUAD_PENDING: "Squad pending", SQUAD_APPROVED: "Squad approved", APPROVED: "Approved", LOCKED: "Locked", ACTIVE: "Active", WITHDRAWN: "Withdrawn", DISQUALIFIED: "Disqualified", ELIMINATED: "Eliminated", COMPLETED: "Completed", REJECTED: "Rejected", WAITLISTED: "Waitlisted" };
export const TEAM_STATUS_TONE: Record<string, "success" | "info" | "warning" | "danger" | "neutral"> = { DRAFT: "neutral", REGISTERED: "info", PENDING_APPROVAL: "info", SQUAD_PENDING: "warning", SQUAD_APPROVED: "info", APPROVED: "success", LOCKED: "success", ACTIVE: "success", WITHDRAWN: "neutral", DISQUALIFIED: "danger", ELIMINATED: "neutral", COMPLETED: "neutral", REJECTED: "danger", WAITLISTED: "warning" };
/** One status that reads the registration (Part 5), the squad and the tournament stage together. Each source keeps its
 *  own status; this is how they combine for people and for fixtures (Part 8). */
export function teamStatusOf(t: { status: string; squadStatus: string; eliminatedAt: Date | null }, tournamentPhase: string | null) {
  if (t.status === "DISQUALIFIED") return "DISQUALIFIED";
  if (t.status === "WITHDRAWN" || t.status === "CANCELLED") return "WITHDRAWN";
  if (t.status === "REJECTED") return "REJECTED";
  if (t.status === "WAITLISTED") return "WAITLISTED";
  if (t.eliminatedAt) return "ELIMINATED";
  if (t.status === "DRAFT" || t.status === "STARTED") return "DRAFT";
  if (t.status !== "APPROVED") return ["APPROVED", "LOCKED"].includes(t.squadStatus) ? "PENDING_APPROVAL" : t.squadStatus === "PENDING_REVIEW" ? "REGISTERED" : "SQUAD_PENDING";
  if (tournamentPhase === "COMPLETED" || tournamentPhase === "ARCHIVED") return "COMPLETED";
  if (!["APPROVED", "LOCKED"].includes(t.squadStatus)) return "SQUAD_PENDING";
  if (tournamentPhase === "IN_PROGRESS") return "ACTIVE";
  return t.squadStatus === "LOCKED" ? "LOCKED" : "APPROVED";
}

// ---------------------------------------------------------------- withdrawal, disqualification, elimination
/** What a team leaving would affect (shown before the action and recorded with it). Fixtures and results are not
 *  changed here: those modules read the team's status. */
export async function teamImpact(teamId: string) {
  const side = { OR: [{ homeTeamId: teamId }, { awayTeamId: teamId }] };
  const team = await prisma.team.findUnique({ where: { id: teamId }, select: { eventId: true, members: { select: { studentId: true } } } });
  const [scheduled, live, completed, placings, certificates] = await Promise.all([
    prisma.match.count({ where: { ...side, status: { in: ["SCHEDULED", "POSTPONED"] } } }),
    prisma.match.count({ where: { ...side, status: "LIVE" } }),
    prisma.match.count({ where: { ...side, status: { in: ["COMPLETED", "WALKOVER"] } } }),
    prisma.placing.count({ where: { teamId } }),
    prisma.certificate.count({ where: { eventId: team?.eventId ?? "", studentId: { in: team?.members.map((m) => m.studentId) ?? [] }, revokedAt: null } }),
  ]);
  return { scheduledMatches: scheduled, liveMatches: live, completedMatches: completed, placings, certificates };
}
async function leave(teamId: string, to: "WITHDRAWN" | "DISQUALIFIED", reason: string, v: Viewer, ip: string | null) {
  const t = await loadTeam(teamId);
  if (v.type !== "STAFF" || !(await squadRole(t, v))) throw new ApiError(404, "Team not found.");
  const perm = to === "WITHDRAWN" ? "registrations.withdraw" : "registrations.reject";
  if (!(await can({ id: v.id, role: v.role }, perm, { tournamentId: t.tournamentId }))) {
    await audit({ actor: viewerActor(v), action: "ACCESS_DENIED", outcome: "DENIED", entityType: "Team", entityId: teamId, summary: `Access denied: ${perm}`, details: { permission: perm } }).catch(() => {});
    throw new ApiError(403, to === "WITHDRAWN" ? "Only tournament staff who may withdraw registrations can withdraw a team here (the team itself withdraws from its registration page)." : "Only an organiser who may reject registrations can disqualify a team.");
  }
  const impact = await teamImpact(teamId);
  if (impact.liveMatches) throw new ApiError(409, "The team is playing a live match. Finish or interrupt it first.");
  const { decide } = await import("./entries");
  await decide("team", teamId, to, reason, { type: "STAFF", id: v.id, name: v.name, role: v.role as never }, ip); // checks the permission and records the move
  await event(teamId, to === "WITHDRAWN" ? "TEAM_WITHDRAWN" : "TEAM_DISQUALIFIED", actorOf(v), { reason, details: { impact } });
  await audit({ actor: viewerActor(v), action: "TEAM_CHANGED", entityType: "Team", entityId: teamId, summary: `${t.name}: ${to.toLowerCase()} — ${impact.scheduledMatches} scheduled and ${impact.completedMatches} completed match(es), ${impact.placings} placing(s) affected`, reason, details: { impact }, ip });
  await notifyStaff(await reviewersOf(t.tournamentId), { kind: "TEAM", title: `${t.name} ${to === "WITHDRAWN" ? "withdrawn" : "disqualified"}`, body: `${reason}. Scheduled matches: ${impact.scheduledMatches}; completed: ${impact.completedMatches}; placings: ${impact.placings}. Fixtures and results need the organiser's attention.`, link: `/admin/tournaments/${t.tournamentId}/teams/${teamId}`, tournamentId: t.tournamentId });
  return impact;
}
export const withdrawTeam = (teamId: string, reason: string, v: Viewer, ip: string | null) => leave(teamId, "WITHDRAWN", reason, v, ip);
export const disqualifyTeam = (teamId: string, reason: string, v: Viewer, ip: string | null) => leave(teamId, "DISQUALIFIED", reason, v, ip);
export async function markEliminated(teamId: string, reason: string, v: Viewer, ip: string | null) {
  const t = await loadTeam(teamId);
  await assertOrganiser(t, v);
  if (t.status !== "APPROVED") throw new ApiError(409, "Only an approved team can be marked eliminated.");
  if (t.eliminatedAt) throw new ApiError(409, "Already marked eliminated.");
  if (reason.trim().length < 3) throw new ApiError(400, "Say how the team went out (e.g. lost the quarter-final).", { reason: "Required" });
  await prisma.team.update({ where: { id: teamId }, data: { eliminatedAt: new Date(), eliminatedReason: reason.trim() } });
  await event(teamId, "TEAM_ELIMINATED", actorOf(v), { reason: reason.trim() });
  await audit({ actor: viewerActor(v), action: "TEAM_CHANGED", entityType: "Team", entityId: teamId, summary: `${t.name}: eliminated — ${reason.trim()}`, ip });
}

// ---------------------------------------------------------------- re-review after an eligibility change (Part 6)
/** Called when a player's eligibility changes: approved squads that include them are flagged for the organiser. */
export async function flagSquadsForReview(tournamentId: string, studentId: string, why: string) {
  const teams = await prisma.team.findMany({ where: { tournamentId, squadStatus: { in: ["APPROVED", "LOCKED"] }, members: { some: { studentId } } }, select: { id: true, name: true, squadReviewNeeded: true } });
  for (const t of teams) {
    if (t.squadReviewNeeded) continue; // one notice per review, not one per change
    await prisma.team.update({ where: { id: t.id }, data: { squadReviewNeeded: true, squadReviewReason: why.slice(0, 500) } });
    await event(t.id, "REVIEW_NEEDED", { id: null, name: "System", type: "SYSTEM" }, { studentId, reason: why });
    await notifyStaff(await reviewersOf(tournamentId), { kind: "TEAM", title: `Squad needs re-review: ${t.name}`, body: why.slice(0, 500), link: `/admin/tournaments/${tournamentId}/teams/${t.id}`, tournamentId });
    await notifyParties(await loadSubject("team", t.id), `Squad flagged for review: ${t.name}`, why.slice(0, 500));
  }
}
export async function clearSquadReview(teamId: string, note: string, v: Viewer) {
  const t = await loadTeam(teamId);
  await assertOrganiser(t, v);
  if (!t.squadReviewNeeded) throw new ApiError(409, "Nothing to review.");
  if (note.trim().length < 5) throw new ApiError(400, "Record what was decided.", { note: "Required" });
  await prisma.team.update({ where: { id: teamId }, data: { squadReviewNeeded: false, squadReviewReason: null } });
  await event(teamId, "REVIEWED", actorOf(v), { reason: note.trim() });
}

// ---------------------------------------------------------------- deadline reminders (no duplicates)
/** 48 hours before a squad submission deadline, managers and institutions of squads not yet submitted are reminded once. */
export async function remindSquadDeadlines(now = new Date()) {
  const soon = await prisma.tournamentDeadline.findMany({ where: { kind: "TEAM_SUBMISSION", active: true, at: { gt: now, lte: new Date(now.getTime() + 48 * 3_600_000) } } });
  let n = 0;
  for (const d of soon) {
    const key = `squad-deadline-${d.id}-${d.at.toISOString()}`;
    if (await prisma.tournamentActivity.findFirst({ where: { tournamentId: d.tournamentId, category: "NOTIFICATION", newValue: key } })) continue;
    await prisma.tournamentActivity.create({ data: { tournamentId: d.tournamentId, category: "NOTIFICATION", action: "Squad deadline reminder", newValue: key, actorName: "System" } });
    const teams = await prisma.team.findMany({ where: { tournamentId: d.tournamentId, ...(d.eventId ? { eventId: d.eventId } : {}), squadStatus: { in: ["NOT_STARTED", "DRAFT", "INCOMPLETE", "READY"] }, status: { notIn: [...CLOSED] } }, select: { id: true, name: true } });
    for (const t of teams) { await notifyParties(await loadSubject("team", t.id), `Squad deadline approaching: ${t.name}`, `Submit the squad before ${d.at.toUTCString()}.`); n++; }
  }
  return { reminded: n };
}

// ---------------------------------------------------------------- integration points for fixtures (Part 8) and matches (Part 9)
/** Teams fixtures may use: approved registration and approved/locked squad, not withdrawn, disqualified or eliminated,
 *  with their eligible roster and lock state. Read-only. */
export async function fixtureReadyTeams(tournamentId: string, eventId?: string) {
  const teams = await prisma.team.findMany({ where: { tournamentId, ...(eventId ? { eventId } : {}), status: "APPROVED", squadStatus: { in: ["APPROVED", "LOCKED"] }, eliminatedAt: null }, include: { institution: { select: { id: true, officialName: true } }, members: { include: { student: { select: { id: true, fullName: true, sportsId: true } } } } }, orderBy: { name: "asc" } });
  const { isEligible } = await import("./verification");
  const out = [];
  for (const t of teams) {
    const roster = [];
    for (const m of t.members) if (await isEligible(tournamentId, m.studentId, null)) roster.push({ studentId: m.studentId, name: m.student.fullName, sportsId: m.student.sportsId, squadRole: m.squadRole, position: m.position, shirt: m.shirt, captain: t.captainId === m.studentId, viceCaptain: t.viceCaptainId === m.studentId });
    out.push({ teamId: t.id, name: t.name, shortName: t.shortName, eventId: t.eventId, institution: t.institution, status: teamStatusOf(t, null), squadLocked: t.squadStatus === "LOCKED", reviewNeeded: t.squadReviewNeeded, eligibleRoster: roster });
  }
  return out;
}
/** The squad as match operations (Part 9) will start from: starters, substitutes/bench, reserves. Match-day sheets and
 *  substitutions are recorded by that module, not here. */
export async function squadForMatch(teamId: string) {
  const t = await prisma.team.findUnique({ where: { id: teamId }, include: { members: { include: { student: { select: { id: true, fullName: true, sportsId: true } } } } } });
  if (!t) throw new ApiError(404, "Team not found.");
  const pick = (roles: string[]) => t.members.filter((m) => roles.includes(m.squadRole)).map((m) => ({ studentId: m.studentId, name: m.student.fullName, sportsId: m.student.sportsId, position: m.position, shirt: m.shirt }));
  return { teamId, locked: t.squadStatus === "LOCKED", captainId: t.captainId, viceCaptainId: t.viceCaptainId, starters: pick(["STARTER"]), substitutes: pick(["SUBSTITUTE", "BENCH"]), reserves: pick(["RESERVE"]), unplaced: pick(["SQUAD"]) };
}

// ---------------------------------------------------------------- dashboards
/** The teams a manager or an institution's representatives run, with what each needs from them. */
export async function myTeamsDashboard(v: Viewer) {
  if (v.type !== "STAFF") return [];
  const { myInstitutionIds } = await import("./permissions");
  const insts = await myInstitutionIds({ id: v.id, role: v.role });
  const teams = await prisma.team.findMany({ where: { tournamentId: { not: null }, OR: [{ managerId: v.id }, ...(insts.length ? [{ institutionId: { in: insts } }] : [])] }, include: { event: { include: { sport: true, tournament: { select: { name: true, status: true, registrationClosesAt: true } } } }, institution: { select: { officialName: true } }, replacements: { where: { status: { in: OPEN_REPLACEMENT } }, select: { status: true } }, _count: { select: { members: true } } }, orderBy: { createdAt: "desc" }, take: 200 });
  const out = [];
  for (const t of teams) {
    const val = await validateSquad(t.id);
    const actions: string[] = [];
    if (t.squadStatus === "CORRECTION_REQUESTED") actions.push(`Correct the squad: ${t.squadCorrection ?? "see the organiser's request"}`);
    if (["NOT_STARTED", "DRAFT", "INCOMPLETE"].includes(t.squadStatus)) actions.push(val.blocking.length ? `Fix: ${val.blocking.map((b) => b.label).join(", ")}` : "Add players");
    if (t.squadStatus === "READY") actions.push(t.status === "DRAFT" || t.status === "STARTED" ? "Submit the team and squad" : "Submit the squad");
    if (t.replacements.some((r) => r.status === "CORRECTION_REQUESTED")) actions.push("Answer the organiser on a replacement request");
    if (t.squadReviewNeeded) actions.push("The organiser is re-reviewing the squad (a player's eligibility changed)");
    if (val.pendingVerification) actions.push(`${val.pendingVerification} player(s) awaiting verification`);
    out.push({ id: t.id, name: t.name, tournament: t.event.tournament?.name ?? "", event: `${t.event.sport.name} · ${t.event.name}`, institution: t.institution?.officialName ?? "—", players: t._count.members, verified: val.checks.find((c) => c.key === "verified")?.detail ?? "", registration: regLabel(t.status), squad: t.squadStatus, replacements: t.replacements.length, deadlines: val.deadlines, actions });
  }
  return out;
}
/** Organiser overview: counts, and teams per institution. */
export async function organiserOverview(tournamentId: string, v: Viewer) {
  if (v.type !== "STAFF" || !(await can({ id: v.id, role: v.role }, "teams.view", { tournamentId }))) throw new ApiError(404, "Tournament not found.");
  const teams = await prisma.team.findMany({ where: { tournamentId }, select: { id: true, status: true, squadStatus: true, squadReviewNeeded: true, institutionId: true, institution: { select: { officialName: true } }, members: { select: { studentId: true } }, replacements: { where: { status: { in: OPEN_REPLACEMENT } }, select: { id: true } } } });
  const inel = new Set((await prisma.verificationCase.findMany({ where: { tournamentId, eligibility: { in: ["INELIGIBLE", "NEEDS_CORRECTION"] } }, select: { studentId: true } })).map((c) => c.studentId));
  const live = teams.filter((t) => !(CLOSED as readonly string[]).includes(t.status));
  const count = (f: (t: (typeof teams)[number]) => boolean) => live.filter(f).length;
  const byInst = new Map<string, { name: string; teams: number; approved: number; pending: number; problems: number }>();
  for (const t of live) {
    const k = t.institutionId ?? "none";
    const row = byInst.get(k) ?? { name: t.institution?.officialName ?? "No institution", teams: 0, approved: 0, pending: 0, problems: 0 };
    row.teams++;
    if (["APPROVED", "LOCKED"].includes(t.squadStatus)) row.approved++;
    if (t.squadStatus === "PENDING_REVIEW") row.pending++;
    if (t.members.some((m) => inel.has(m.studentId)) || t.squadReviewNeeded) row.problems++;
    byInst.set(k, row);
  }
  return {
    total: teams.length, registered: count((t) => !["DRAFT", "STARTED"].includes(t.status)), submitted: count((t) => !["NOT_STARTED", "DRAFT", "INCOMPLETE", "READY"].includes(t.squadStatus)),
    pending: count((t) => t.squadStatus === "PENDING_REVIEW"), approved: count((t) => ["APPROVED", "LOCKED"].includes(t.squadStatus)), incomplete: count((t) => ["NOT_STARTED", "DRAFT", "INCOMPLETE", "READY"].includes(t.squadStatus)),
    corrections: count((t) => t.squadStatus === "CORRECTION_REQUESTED"), replacements: live.reduce((a, t) => a + t.replacements.length, 0), eligibilityProblems: count((t) => t.members.some((m) => inel.has(m.studentId))),
    locked: count((t) => t.squadStatus === "LOCKED"), review: count((t) => t.squadReviewNeeded), withdrawn: teams.length - live.length,
    institutions: [...byInst.values()].sort((a, b) => a.name.localeCompare(b.name)),
  };
}

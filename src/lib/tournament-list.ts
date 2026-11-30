// Tournament list (filters, views, paging) and the activity timeline. Organisers see only their own tournaments.
// (Relative imports only.)
import type { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { isGlobalAdmin, myTournamentIds, type PermissionSubject } from "./permissions";
import { can } from "./permissions";
import { MAIN_PATH, PHASES, checkTransition, fromLegacyStatus, pathFor, phaseOf, stagesOfPhase, statusText, transitionPermission, type LifecycleStatus, type Phase } from "./tournament-lifecycle";

export const LIST_VIEWS: Record<string, { label: string; phases: Phase[] | null }> = {
  all: { label: "All", phases: null },
  drafts: { label: "Drafts", phases: ["DRAFT", "UNDER_REVIEW", "APPROVED"] },
  upcoming: { label: "Upcoming", phases: ["PUBLISHED", "REGISTRATION_OPEN", "REGISTRATION_CLOSED", "UPCOMING"] },
  ongoing: { label: "Ongoing", phases: ["IN_PROGRESS", "PAUSED"] },
  postponed: { label: "Postponed", phases: ["POSTPONED"] },
  completed: { label: "Completed", phases: ["COMPLETED"] },
  cancelled: { label: "Cancelled", phases: ["CANCELLED"] },
  archived: { label: "Archived", phases: ["ARCHIVED"] },
};
export type ListFilter = { view?: string; q?: string; phase?: string; sportId?: string; season?: string; scope?: string; hostId?: string; organizerId?: string; from?: string; to?: string; sort?: string; page?: number };

export async function listTournaments(f: ListFilter, viewer: PermissionSubject) {
  const pageSize = 20;
  const page = Math.max(1, f.page ?? 1);
  const and: Prisma.TournamentWhereInput[] = [];
  if (!isGlobalAdmin(viewer)) {
    const mine = await myTournamentIds(viewer);
    and.push({ id: { in: mine === "ALL" ? [] : mine } });
  }
  const phases = f.phase && (PHASES as readonly string[]).includes(f.phase) ? [f.phase as Phase] : LIST_VIEWS[f.view ?? "all"]?.phases ?? null;
  if (phases) and.push({ status: { in: phases.flatMap((p) => stagesOfPhase(p)) } });
  const q = f.q?.trim().slice(0, 80);
  if (q) and.push({ OR: [{ name: { contains: q } }, { code: { contains: q.toUpperCase() } }, { shortName: { contains: q } }] });
  if (f.sportId) and.push({ OR: [{ sports: { some: { sportId: f.sportId } } }, { events: { some: { sportId: f.sportId } } }] });
  if (f.season) and.push({ season: f.season });
  if (f.scope) and.push({ scope: f.scope });
  if (f.hostId) and.push({ hostInstitutionId: f.hostId });
  if (f.organizerId) {
    const ids = (await prisma.roleAssignment.findMany({ where: { staffId: f.organizerId, status: "ACTIVE", role: { in: ["TOURNAMENT_ADMIN", "ORGANIZER"] } }, select: { tournamentId: true } })).map((r) => r.tournamentId).filter((x): x is string => !!x);
    and.push({ id: { in: ids } });
  }
  if (f.from && /^\d{4}-\d{2}-\d{2}$/.test(f.from)) and.push({ endDate: { gte: f.from } });
  if (f.to && /^\d{4}-\d{2}-\d{2}$/.test(f.to)) and.push({ startDate: { lte: f.to } });
  const where: Prisma.TournamentWhereInput = and.length ? { AND: and } : {};
  const orderBy: Prisma.TournamentOrderByWithRelationInput[] = f.sort === "name" ? [{ name: "asc" }] : f.sort === "start-asc" ? [{ startDate: "asc" }] : f.sort === "updated" ? [{ updatedAt: "desc" }] : [{ startDate: "desc" }, { createdAt: "desc" }];
  const [total, rows] = await Promise.all([
    prisma.tournament.count({ where }),
    prisma.tournament.findMany({
      where, orderBy, skip: (page - 1) * pageSize, take: pageSize,
      include: { hostInstitutionRef: { select: { officialName: true, shortName: true } }, sports: true, events: { select: { sportId: true } }, _count: { select: { events: true, delegations: true } } },
    }),
  ]);
  const sportIds = [...new Set(rows.flatMap((r) => [...r.sports.map((s) => s.sportId), ...r.events.map((e) => e.sportId)]))];
  const sportName = new Map((await prisma.sport.findMany({ where: { id: { in: sportIds } }, select: { id: true, name: true } })).map((s) => [s.id, s.name]));
  const organisers = await prisma.roleAssignment.findMany({ where: { tournamentId: { in: rows.map((r) => r.id) }, status: "ACTIVE", role: { in: ["TOURNAMENT_ADMIN", "ORGANIZER"] } }, select: { tournamentId: true, staffId: true } });
  const orgName = new Map((await prisma.staffUser.findMany({ where: { id: { in: organisers.map((o) => o.staffId) } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  const primaries = await prisma.tournamentVenue.findMany({ where: { tournamentId: { in: rows.map((r) => r.id) }, isPrimary: true, active: true } });
  const venueName = new Map((await prisma.venue.findMany({ where: { id: { in: primaries.map((p) => p.venueId) } }, select: { id: true, name: true } })).map((v) => [v.id, v.name]));
  return {
    total, page, pages: Math.max(1, Math.ceil(total / pageSize)),
    rows: rows.map((r) => ({
      id: r.id, name: r.name, code: r.code, season: r.season, startDate: r.startDate, endDate: r.endDate, scope: r.scope, visibility: r.visibility,
      phase: phaseOf(r.status), statusText: statusText(r.status), postponementState: r.postponementState,
      host: r.hostInstitutionRef?.shortName ?? r.hostInstitutionRef?.officialName ?? r.hostInstitution ?? null,
      sports: [...new Set([...r.sports.map((s) => s.sportId), ...r.events.map((e) => e.sportId)])].map((id) => sportName.get(id) ?? "").filter(Boolean),
      organisers: organisers.filter((o) => o.tournamentId === r.id).map((o) => orgName.get(o.staffId) ?? "").filter(Boolean),
      venue: venueName.get(primaries.find((p) => p.tournamentId === r.id)?.venueId ?? "") ?? r.venueText ?? null,
      events: r._count.events, delegations: r._count.delegations,
    })),
  };
}

const FIELD_LABEL: Record<string, string> = { startDate: "start date", endDate: "end date", registrationOpensAt: "registration opens", registrationClosesAt: "registration deadline", visibility: "visibility", scope: "participation", hostInstitutionId: "host", SET_PRIMARY: "main venue", ADD: "venue added", REMOVE: "venue removed", DETAILS: "venue details" };
/** Stored values in words: ISO times in Indian time, small JSON objects as "key: value". */
function readable(v: string | null): string | null {
  if (v == null) return null;
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v)) return new Date(v).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
  if (v.startsWith("{")) {
    try { return Object.entries(JSON.parse(v) as Record<string, unknown>).map(([k, x]) => `${FIELD_LABEL[k] ?? k}: ${String(x)}`).join(", "); } catch { return v; }
  }
  return v;
}

export type TimelineItem = { id: string; at: Date; actor: string; kind: "STATUS" | string; title: string; reason: string | null; oldValue: string | null; newValue: string | null; notes: string | null };
/** Status changes and activities, newest first. */
export async function tournamentTimeline(tournamentId: string, limit = 200): Promise<TimelineItem[]> {
  const [statuses, acts] = await Promise.all([
    prisma.tournamentStatusChange.findMany({ where: { tournamentId }, orderBy: { createdAt: "desc" }, take: limit }),
    prisma.tournamentActivity.findMany({ where: { tournamentId }, orderBy: { createdAt: "desc" }, take: limit }),
  ]);
  const items: TimelineItem[] = [
    ...statuses.map((s) => ({ id: s.id, at: s.createdAt, actor: s.actorName, kind: "STATUS", title: s.fromStatus === "NONE" ? `Created as ${statusText(s.toStatus)}` : `${statusText(s.fromStatus)} → ${statusText(s.toStatus)}${s.skipped ? " (stages skipped)" : ""}`, reason: s.reason, oldValue: s.fromStatus, newValue: s.toStatus, notes: null })),
    ...acts.map((a) => ({ id: a.id, at: a.createdAt, actor: a.actorName, kind: a.category, title: a.field ? `${a.action}: ${FIELD_LABEL[a.field] ?? a.field}` : a.action, reason: a.reason, oldValue: readable(a.oldValue), newValue: readable(a.newValue), notes: a.notes })),
  ];
  return items.sort((x, y) => y.at.getTime() - x.at.getTime()).slice(0, limit);
}

export type QuickAction = { action: string; label: string; tone?: "danger" | "primary" };
/**
 * The actions this person can actually take now: valid for the current stage AND permitted in this tournament.
 * Buttons that couldn't work are never offered.
 */
export async function quickActions(t: { id: string; status: string; resumeStatus: string | null; registrationClosesAt: Date | null; requiresApproval: boolean; hasRegistration: boolean; postponementState: string | null }, viewer: PermissionSubject): Promise<QuickAction[]> {
  const stage = fromLegacyStatus(t.status, t.registrationClosesAt);
  const w = { requiresApproval: t.requiresApproval, hasRegistration: t.hasRegistration };
  const out: QuickAction[] = [];
  const allowed = async (to: string) => {
    const c = checkTransition(stage, to, t.resumeStatus, w);
    if (!c.ok) return false;
    if (c.adminOnly && !isGlobalAdmin(viewer)) return false;
    return can(viewer, transitionPermission(stage, to, c.kind), { tournamentId: t.id });
  };
  const perm = (p: Parameters<typeof can>[1]) => can(viewer, p, { tournamentId: t.id });
  const phase = phaseOf(stage);
  const closed = ["COMPLETED", "CANCELLED", "ARCHIVED"].includes(phase);
  if (!closed && (await perm("tournaments.update"))) out.push({ action: "edit", label: "Edit tournament" });
  if (stage === "DRAFT" && t.requiresApproval && (await allowed("UNDER_REVIEW"))) out.push({ action: "submit", label: "Submit for approval", tone: "primary" });
  if (stage === "UNDER_REVIEW" && (await perm("tournaments.approve"))) out.push({ action: "decide", label: "Review (approve / return)", tone: "primary" });
  if ((stage === "APPROVED" || (stage === "DRAFT" && !t.requiresApproval)) && (await allowed("PUBLISHED"))) out.push({ action: "publish", label: "Publish", tone: "primary" });
  if ((stage === "PUBLISHED" || stage === "REGISTRATION_CLOSED") && t.hasRegistration && (await allowed("REGISTRATION_OPEN"))) out.push({ action: "open-registration", label: stage === "REGISTRATION_CLOSED" ? "Reopen registration" : "Open registration", tone: "primary" });
  if (stage === "REGISTRATION_OPEN" && (await allowed("REGISTRATION_CLOSED"))) out.push({ action: "close-registration", label: "Close registration" });
  // Next operational stage (verification, participants confirmed, fixtures, start, results verified, certificates).
  const path = pathFor(w);
  const idx = path.indexOf(stage as (typeof MAIN_PATH)[number]);
  const next = idx >= 0 ? path[idx + 1] : undefined;
  if (next && !["UNDER_REVIEW", "APPROVED", "PUBLISHED", "REGISTRATION_OPEN", "REGISTRATION_CLOSED", "COMPLETED", "ARCHIVED"].includes(next) && (await allowed(next))) out.push({ action: "advance", label: `Move on: ${statusText(next as LifecycleStatus)}` });
  if (!closed && stage !== "DRAFT" && (await perm("tournaments.change_dates"))) out.push({ action: "change-dates", label: "Change dates" });
  if (!closed && (await perm("tournaments.change_venue"))) out.push({ action: "venue", label: "Change venue" });
  if (await allowed("POSTPONED")) out.push({ action: "postpone", label: "Postpone" });
  if (stage === "POSTPONED" && (await perm("tournaments.postpone"))) {
    out.push({ action: "confirm-dates", label: t.postponementState === "NEW_DATE_CONFIRMED" ? "Change the new dates" : "Confirm new dates", tone: "primary" });
    if (t.resumeStatus && (await allowed(t.resumeStatus))) out.push({ action: "resume-postponed", label: "Resume after postponement" });
  }
  if (await allowed("SUSPENDED")) out.push({ action: "pause", label: "Pause" });
  if (stage === "SUSPENDED" && t.resumeStatus && (await allowed(t.resumeStatus))) out.push({ action: "resume", label: "Resume", tone: "primary" });
  if (await allowed("COMPLETED")) out.push({ action: "complete", label: "Complete", tone: "primary" });
  else if (stage === "TOURNAMENT_IN_PROGRESS" && (await perm("tournaments.complete"))) out.push({ action: "complete", label: "Complete (see checklist)" });
  if (await allowed("ARCHIVED")) out.push({ action: "archive", label: "Archive" });
  if ((stage === "ARCHIVED" || stage === "CANCELLED") && (await perm("tournaments.reopen"))) out.push({ action: "reopen", label: "Reopen" });
  if (await allowed("CANCELLED")) out.push({ action: "cancel", label: "Cancel tournament", tone: "danger" });
  if (await perm("tournaments.manage_visibility")) out.push({ action: "visibility", label: "Visibility" });
  if (closed && (await perm("tournaments.reopen"))) out.push({ action: "correct", label: "Correction" });
  if (stage === "DRAFT" && (await can(viewer, "tournaments.delete_draft"))) out.push({ action: "delete-draft", label: "Delete draft", tone: "danger" });
  if (isGlobalAdmin(viewer)) {
    // Administrators may also make any other valid move (e.g. skip stages done on paper), with a reason.
    out.push({ action: "advance", label: "Other stage change…" });
  }
  return out.filter((a, i) => out.findIndex((b) => b.action === a.action && b.label === a.label) === i);
}

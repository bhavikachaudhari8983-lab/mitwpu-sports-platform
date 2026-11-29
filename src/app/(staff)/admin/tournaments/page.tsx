import type { Metadata } from "next";
import { requireStaffPage } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { ENTRY_HOLDER } from "@/lib/eligibility";
import { formatIst, registrationWindowProblem, toIstLocal, type TournamentScope } from "@/lib/tournaments";
import { MAIN_PATH, STATUS_LABEL, availableMoves, checkTransition, fromLegacyStatus, LIFECYCLE_STATUSES, type LifecycleStatus } from "@/lib/tournament-lifecycle";
import { PageHeader } from "@/components/ui/card";
import { TournamentsPanel, type TournamentRow } from "@/components/admin/tournaments-panel";
import { TOURNAMENT_ROLES, TOURNAMENT_ROLE_LABEL } from "@/lib/permissions";
import { listAssignments } from "@/lib/role-assignments";

export const metadata: Metadata = { title: "Tournaments" };
export const dynamic = "force-dynamic";

export default async function TournamentsPage() {
  await requireStaffPage(["ADMIN"], "/admin/tournaments");
  const [tournaments, events, entries] = await Promise.all([
    prisma.tournament.findMany({ orderBy: [{ startDate: "desc" }],include: { _count: { select: { events: true } }, statusChanges: { orderBy: { createdAt: "desc" }, take: 20 } } }),
    prisma.event.findMany({ include: { sport: true }, orderBy: [{ sport: { name: "asc" } }, { name: "asc" }] }),
    prisma.registration.findMany({ where: { student: ENTRY_HOLDER }, select: { event: { select: { tournamentId: true } } } }),
  ]);
  const [staffList, courts] = await Promise.all([
    prisma.staffUser.findMany({ where: { active: true, status: "ACTIVE", role: { not: "TEAM_MANAGER" } }, select: { id: true, name: true, role: true }, orderBy: { name: "asc" } }),
    prisma.court.findMany({ where: { active: true }, include: { venue: true }, orderBy: [{ venue: { name: "asc" } }, { name: "asc" }] }),
  ]);
  const allAssignments = await listAssignments({});
  const entryCount = new Map<string, number>();
  for (const r of entries) if (r.event.tournamentId) entryCount.set(r.event.tournamentId, (entryCount.get(r.event.tournamentId) ?? 0) + 1);
  // Running tournaments first (in lifecycle order), then drafts, then finished/cancelled ones.
  const rank = (st: LifecycleStatus) => (st === "DRAFT" ? 100 : st === "ARCHIVED" || st === "CANCELLED" ? 200 : MAIN_PATH.indexOf(st as (typeof MAIN_PATH)[number]));
  const rows: TournamentRow[] = tournaments
    .map((t) => {
      const problem = registrationWindowProblem(t);
      const stage = fromLegacyStatus(t.status, t.registrationClosesAt);
      const moves = availableMoves(stage, t.resumeStatus, true);
      // Admins may also jump stages or go further back, with a reason (recorded as such).
      const adminMoves = LIFECYCLE_STATUSES.filter((to) => {
        const c = checkTransition(stage, to, t.resumeStatus);
        return c.ok && !moves.some((m) => m.to === to);
      });
      return {
        id: t.id, name: t.name, season: t.season, startDate: t.startDate, endDate: t.endDate,
        opensAt: toIstLocal(t.registrationOpensAt), closesAt: toIstLocal(t.registrationClosesAt),
        stage, stageLabel: STATUS_LABEL[stage], resumeLabel: t.resumeStatus && t.resumeStatus in STATUS_LABEL ? STATUS_LABEL[t.resumeStatus as LifecycleStatus] : null,
        scope: (t.scope as TournamentScope) ?? "INTERNAL", hostInstitution: t.hostInstitution,
        moves: moves.map((m) => ({ ...m, label: STATUS_LABEL[m.to] })),
        adminMoves: adminMoves.map((to) => ({ to, label: STATUS_LABEL[to] })),
        history: t.statusChanges.map((h) => ({ id: h.id, at: formatIst(h.createdAt), from: h.fromStatus in STATUS_LABEL ? STATUS_LABEL[h.fromStatus as LifecycleStatus] : h.fromStatus, to: h.toStatus in STATUS_LABEL ? STATUS_LABEL[h.toStatus as LifecycleStatus] : h.toStatus, by: h.actorName, reason: h.reason, skipped: h.skipped })),
        config: {
          description: t.description ?? "", venueText: t.venueText ?? "", timezone: t.timezone, rulesText: t.rulesText ?? "", termsText: t.termsText ?? "",
          withdrawalPolicy: t.withdrawalPolicy ?? "", disqualificationRules: t.disqualificationRules ?? "", organisingCommittee: t.organisingCommittee ?? "",
          sponsorsText: t.sponsorsText ?? "", contactName: t.contactName ?? "", contactEmail: t.contactEmail ?? "", contactPhone: t.contactPhone ?? "",
          emergencyInfo: t.emergencyInfo ?? "", requiredDocs: t.requiredDocs ?? "", entryFee: t.entryFee == null ? "" : String(t.entryFee), ageCutoffDate: t.ageCutoffDate ?? "",
        },
        assignments: allAssignments.filter((a) => a.tournamentId === t.id).map((a) => ({ id: a.id, staffId: a.staffId, name: a.staffName, role: a.role, roleLabel: a.roleLabel, court: a.scopeType === "COURT" ? a.scopeLabel : null, expiresAt: a.expiresAt ? formatIst(a.expiresAt) : null, assignedBy: a.assignedByName })),
        events: t._count.events, entries: entryCount.get(t.id) ?? 0,
        registrationOpen: !problem,
        registrationNote: problem ?? (t.registrationClosesAt ? `Registration open until ${formatIst(t.registrationClosesAt)}` : "Registration open (no closing date set)"),
      };
    })
    .sort((a, b) => rank(a.stage) - rank(b.stage));
  return (
    <div className="space-y-6">
      <PageHeader title="Tournaments" description="Every competition, from setup to archive: who can enter, dates, registration window, its stage in the tournament lifecycle and the full history of changes." />
      <TournamentsPanel
        staff={staffList}
        courts={courts.map((c) => ({ id: c.id, label: `${c.venue.name} · ${c.name}` }))}
        roles={TOURNAMENT_ROLES.map((r) => ({ value: r, label: TOURNAMENT_ROLE_LABEL[r] }))}
        tournaments={rows} events={events.map((e) => ({ id: e.id, label: `${e.sport.name} · ${e.name}${e.active ? "" : " (inactive)"}`, tournamentId: e.tournamentId }))} />
    </div>
  );
}

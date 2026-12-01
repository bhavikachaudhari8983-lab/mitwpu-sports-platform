import type { Metadata } from "next";
import { requireStaffPage } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { openTeamEvents } from "@/lib/team-registration";
import { ENTRY_LABEL, type EntryStatus } from "@/lib/entries";
import { myTeamsDashboard } from "@/lib/squad-management";
import { TeamsDashboard } from "@/components/squads/teams-dashboard";
import { PageHeader } from "@/components/ui/card";
import { Alert } from "@/components/ui/badge";
import { ManagerTeams } from "@/components/manager/manager-teams";

export const metadata: Metadata = { title: "My teams" };
export const dynamic = "force-dynamic";

/** Team managers: register and manage their institution's squads for open tournaments. */
export default async function ManagerPage() {
  const me = await requireStaffPage(["TEAM_MANAGER"], "/manager");
  const account = await prisma.staffUser.findUnique({ where: { id: me.id }, select: { institution: true, institutionId: true } });
  if (!account?.institution) {
    return (
      <div className="space-y-6">
        <PageHeader title="My teams" />
        <Alert tone="warning" title="No institution on your account">Ask the organiser to add your university or college to your account.</Alert>
      </div>
    );
  }
  const [events, teams] = await Promise.all([
    openTeamEvents(me.id),
    prisma.team.findMany({
      where: { managerId: me.id },
      include: { event: { include: { sport: true, tournament: { select: { name: true } } } }, members: { include: { student: { select: { id: true, fullName: true, sportsId: true } } } }, replacements: { orderBy: { createdAt: "desc" } } },
      orderBy: { createdAt: "desc" },
    }),
  ]);
  return (
    <div className="space-y-6">
      <PageHeader title="My teams" description={`Squads for ${account.institution}. Players need a submitted athlete profile from your institution (they give you their Sports ID); each must be verified before the team can be approved.`} />
      <TeamsDashboard rows={await myTeamsDashboard({ type: "STAFF", id: me.id, name: me.name, role: me.role })} />
      <h2 className="text-xl font-semibold">Register a team / quick squad view</h2>
      {!account.institutionId && <Alert tone="warning" title="Account not linked to the institution registry">Your account names an institution but isn’t linked to its registry record, so team registration is closed to you. Ask the organiser to link it.</Alert>}
      <ManagerTeams
        events={events.map((e) => ({ id: e.id, label: `${e.tournament?.name ?? ""} · ${e.sport.name} · ${e.name}`, min: e.rosterMin, max: e.rosterMax }))}
        teams={teams.map((t) => ({
          id: t.id, name: t.name, regNumber: t.regNumber, event: `${t.event.tournament?.name ?? ""} · ${t.event.sport.name} · ${t.event.name}`, status: t.status,
          statusLabel: ENTRY_LABEL[t.status as EntryStatus] ?? t.status, reason: t.statusReason, locked: !!t.lockedAt, captainId: t.captainId,
          members: t.members.map((m) => ({ id: m.student.id, name: m.student.fullName ?? "—", sportsId: m.student.sportsId })),
          replacements: t.replacements.map((r) => ({ id: r.id, status: r.status, reason: r.reason, note: r.decisionNote })),
        }))}
      />
    </div>
  );
}

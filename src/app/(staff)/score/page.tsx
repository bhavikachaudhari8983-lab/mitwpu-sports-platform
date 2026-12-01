import type { Metadata } from "next";
import Link from "next/link";
import { ChevronRight, Radio } from "lucide-react";
import { requireStaffPage } from "@/lib/rbac";
import { listAssignments } from "@/lib/role-assignments";
import { prisma } from "@/lib/prisma";
import { sideOf } from "@/lib/competition";
import { formatDateTime } from "@/lib/utils";
import { PageHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/feedback";
import { OP_LABEL, type OpStatus } from "@/lib/match-ops";

export const metadata: Metadata = { title: "Live scoring" };

const sides = {
  homeTeam: { include: { school: true } }, awayTeam: { include: { school: true } },
  homeStudent: { select: { id: true, fullName: true, universityName: true, school: { select: { name: true } } } },
  awayStudent: { select: { id: true, fullName: true, universityName: true, school: { select: { name: true } } } },
} as const;

/** Matches to score now: live first, then upcoming. Officials see only the matches they are the scorer of; admins see all. */
export default async function ScoreList() {
  const me = await requireStaffPage(["ADMIN", "OFFICIAL"], "/score");
  const mineOnly = me.role === "OFFICIAL";
  // Tournament roles: tournament-wide referees/scorers see that tournament's matches (on their court, if limited).
  const roles = mineOnly ? await listAssignments({ staffId: me.id }) : [];
  const wide = roles.filter((r) => r.tournamentId && (r.role === "REFEREE" || r.role === "SCORER" || r.role === "TOURNAMENT_ADMIN"));
  const myTournaments = [...new Map(roles.filter((r) => r.tournamentId).map((r) => [r.tournamentId!, { id: r.tournamentId!, name: r.tournamentName, roles: roles.filter((x) => x.tournamentId === r.tournamentId).map((x) => x.roleLabel) }])).values()];
  const mineWhere = {
    OR: [
      { officials: { some: { staffId: me.id, status: { in: ["ASSIGNED", "CONFIRMED"] } } } },
      ...wide.map((r) => ({ event: { tournamentId: r.tournamentId! }, ...(r.scopeType === "COURT" ? { courtId: r.scopeId } : {}) })),
    ],
  };
  const matches = await prisma.match.findMany({
    // (Officials' filter and "both sides known" combined in one AND: a second AND key used to replace the first.)
    where: { bye: false, opStatus: { in: ["SCHEDULED", "CHECK_IN_OPEN", "AWAITING_TEAM_SHEETS", "AWAITING_OFFICIALS", "READY", "IN_PROGRESS", "PERIOD_BREAK", "PAUSED", "SUSPENDED", "COMPLETED"] }, AND: [...(mineOnly ? [mineWhere] : []), { OR: [{ homeTeamId: { not: null } }, { homeStudentId: { not: null } }] }, { OR: [{ awayTeamId: { not: null } }, { awayStudentId: { not: null } }] }] },
    orderBy: [{ status: "asc" }, { scheduledAt: "asc" }],
    take: 60,
    include: { event: { include: { sport: true } }, court: { include: { venue: true } }, ...sides },
  });
  const ordered = [...matches.filter((m) => m.status === "LIVE"), ...matches.filter((m) => m.status !== "LIVE")];
  return (
    <div className="space-y-6">
      {myTournaments.length > 0 && (
        <div className="rounded-xl border border-border bg-surface p-4">
          <p className="font-semibold">My tournaments</p>
          <ul className="mt-2 space-y-1">
            {myTournaments.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center gap-2">
                <Link href={`/admin/tournaments/${t.id}`} className="font-semibold underline-offset-4 hover:underline">{t.name}</Link>
                <span className="text-small text-muted">{t.roles.join(", ")}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <PageHeader title={mineOnly ? "My matches" : "Live scoring"} description={mineOnly ? "The matches you are the scorer for. Score from your phone: taps are kept on the phone until they reach the server, so a weak signal is fine." : "Every match that can be scored now. Officials only see the matches they are assigned to."} />
      {ordered.length === 0 ? (
        <EmptyState icon={<Radio className="size-7" aria-hidden />} title={mineOnly ? "No matches assigned to you" : "No matches to score"} description={mineOnly ? "When the organiser makes you the scorer for a match, it appears here with its court and time." : "Matches appear here once fixtures are generated."} />
      ) : (
        <ul className="space-y-2">
          {ordered.map((m) => (
            <li key={m.id} className="space-y-1">
              <Link href={`/score/${m.id}`} className="flex min-h-16 items-center gap-3 rounded-xl border border-border bg-surface p-4 shadow-card hover:border-border-strong">
                <span className="min-w-0 flex-1">
                  <span className="block text-small text-muted">
                    {m.event.sport.name} · {m.event.name}
                    {m.division ? ` · ${m.division}` : ""} · {m.roundLabel}
                  </span>
                  <span className="block font-semibold break-words">
                    {sideOf(m, "HOME")?.name} <span className="text-muted">vs</span> {sideOf(m, "AWAY")?.name}
                  </span>
                  {(m.scheduledAt || m.court) && (
                    <span className="block text-small text-muted">
                      {m.scheduledAt ? formatDateTime(m.scheduledAt) : "Time to be set"}
                      {m.court ? ` · ${m.court.venue.name} · ${m.court.name}` : ""}
                    </span>
                  )}
                </span>
                <Badge>{OP_LABEL[m.opStatus as OpStatus] ?? m.opStatus}</Badge>
                {m.status === "LIVE" && (
                  <Badge tone="danger" icon={<Radio className="size-3.5" aria-hidden />}>
                    {m.homeScore ?? 0}–{m.awayScore ?? 0}
                  </Badge>
                )}
                <ChevronRight className="size-5 shrink-0 text-muted" aria-hidden />
              </Link>
              <Link href={`/admin/matches/${m.id}`} className="ml-4 text-small underline underline-offset-4">Match page: check-in, team sheets, officials, result</Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

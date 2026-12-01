import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { requireStaffPage } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { sideOf } from "@/lib/competition";
import { LiveScorer, type ScorerPlayer, type ServerEvent } from "@/components/competition/live-scorer";
import { configForTournament } from "@/lib/match-config";
import { OP_LABEL, sheetsOf, type OpStatus } from "@/lib/match-ops";
import { rulesFor } from "@/lib/sport-rules";
import { toEngineEvents } from "@/lib/live-scoring";
import { can } from "@/lib/permissions";
import { ServiceWorker } from "@/components/competition/service-worker";
import { MatchCheckIn, type RosterPerson } from "@/components/competition/match-checkin";
import { attendanceFor } from "@/lib/attendance";
import { canScore } from "@/lib/match-management";
import { EmptyState } from "@/components/ui/feedback";
import { ShieldX } from "lucide-react";

export const metadata: Metadata = { title: "Score match" };

export default async function ScoreMatch({ params }: { params: Promise<{ matchId: string }> }) {
  const { matchId } = await params;
  const me = await requireStaffPage(["ADMIN", "OFFICIAL"], `/score/${matchId}`);
  const m = await prisma.match.findUnique({
    where: { id: matchId },
    include: {
      event: { include: { sport: true } },
      homeTeam: { include: { school: true, members: { include: { student: { select: { id: true, fullName: true, sportsId: true } } } } } },
      awayTeam: { include: { school: true, members: { include: { student: { select: { id: true, fullName: true, sportsId: true } } } } } },
      officials: { include: { staff: { select: { id: true, name: true } } } },
      homeStudent: { select: { id: true, fullName: true, universityName: true, school: { select: { name: true } } } },
      awayStudent: { select: { id: true, fullName: true, universityName: true, school: { select: { name: true } } } },
    },
  });
  if (!m) notFound();
  if (!(await canScore(me, m.id))) {
    return (
      <div className="mx-auto max-w-xl">
        <EmptyState icon={<ShieldX className="size-7" aria-hidden />} title="You aren't the scorer for this match" description="Only the official assigned as scorer can enter its score. Ask the organiser if you should be scoring it." action={<Link href="/score" className="font-semibold underline underline-offset-4">My matches</Link>} />
      </div>
    );
  }
  const home = sideOf(m, "HOME"), away = sideOf(m, "AWAY");
  const rules = rulesFor(m.event.sport.slug, m.event.rules, m.event.format);
  const rows = await prisma.scoreEvent.findMany({ where: { matchId: m.id }, orderBy: [{ at: "asc" }, { seq: "asc" }, { createdAt: "asc" }] });
  const engineEvents = toEngineEvents(rows, rules.model);
  const serverEvents: ServerEvent[] = rows.map((r, i) => ({ ...engineEvents[i], seq: r.seq ?? 0, at: r.at.toISOString(), deviceId: r.deviceId ?? "server", studentId: r.studentId }));
  const cfg = await configForTournament(m.event.tournamentId);
  // Players for attribution and substitutions: the approved team sheet (names and shirt numbers only).
  const sheetPlayers = async (teamId: string | null): Promise<ScorerPlayer[]> => {
    if (!teamId) return [];
    const { approved } = await sheetsOf(m.id, teamId);
    const team = teamId === m.homeTeamId ? m.homeTeam : m.awayTeam;
    const name = (sid: string) => team?.members.find((x) => x.student.id === sid)?.student.fullName ?? "—";
    return (approved?.players ?? []).map((pl) => ({ id: pl.studentId, name: name(pl.studentId), shirt: pl.shirt, role: pl.role as "STARTER" | "SUBSTITUTE" }));
  };
  const players = { HOME: await sheetPlayers(m.homeTeamId), AWAY: await sheetPlayers(m.awayTeamId) };
  const canCheckIn = await can(me, "checkin.record", { matchId: m.id });
  const att = canCheckIn ? await attendanceFor(m.id) : new Map();
  const person = (type: "STUDENT" | "OFFICIAL", id: string, name: string, sub: string): RosterPerson => {
    const a = att.get(`${type}:${id}`);
    return { type, id, name, sub, status: a?.status ?? null, by: a?.checkedByName ?? null };
  };
  const sideRoster = (side: "HOME" | "AWAY") => {
    const team = side === "HOME" ? m.homeTeam : m.awayTeam;
    const st = side === "HOME" ? m.homeStudent : m.awayStudent;
    if (team) return { label: team.name, people: team.members.map((x) => person("STUDENT", x.student.id, x.student.fullName ?? "—", x.student.sportsId ?? "")) };
    return { label: st?.fullName ?? side, people: st ? [person("STUDENT", st.id, st.fullName ?? "—", "")] : [] };
  };
  return (
    <div className="mx-auto max-w-xl space-y-4">
      <ServiceWorker />
      <Link href="/score" className="-ml-2 inline-flex min-h-11 items-center gap-1 rounded-lg px-2 font-medium text-muted hover:text-fg">
        <ArrowLeft className="size-4" aria-hidden /> All matches
      </Link>
      <div>
        <p className="text-small text-muted">
          {m.event.sport.name} · {m.event.name}
          {m.division ? ` · ${m.division}` : ""}
        </p>
        <h1 className="text-2xl">{m.roundLabel}</h1>
        <p className="text-small text-muted">
          {rules.model === "SETS" ? `Best of ${rules.bestOf} · ${rules.pointsPerSet} points${rules.winBy === 2 ? ", win by 2" : ""}${rules.cap ? `, cap ${rules.cap}` : ""}` : rules.model === "PERIODS" ? `${rules.periods} × ${rules.periodMinutes} min${rules.drawAllowed ? "" : " · must have a winner"}` : rules.model === "CRICKET" ? `${rules.overs} overs a side` : rules.model === "GAMES" ? `Best of ${rules.bestOf}` : rules.model === "BOUT" ? `${rules.rounds} round(s)` : "Marks and placings"}
        </p>
      </div>
      {!home || !away ? (
        <p className="text-muted">Both sides aren&apos;t known yet.</p>
      ) : (
        <LiveScorer
          matchId={m.id}
          home={home.name}
          away={away.name}
          homeShort={home.short}
          awayShort={away.short}
          rules={rules}
          serverEvents={serverEvents}
          status={m.status}
          opStatus={m.opStatus}
          opLabel={OP_LABEL[m.opStatus as OpStatus] ?? m.opStatus}
          resultStatus={m.resultStatus}
          primaryDeviceId={m.primaryDeviceId}
          multiDevice={cfg.scoringMode === "MULTI_DEVICE"}
          players={players}
          matchHref={`/admin/matches/${m.id}`}
        />
      )}
      {home && away && canCheckIn && (
        <details className="rounded-xl border border-border p-4">
          <summary className="cursor-pointer font-semibold">Check-in &amp; attendance</summary>
          <div className="mt-3">
            <MatchCheckIn matchId={m.id} sides={[sideRoster("HOME"), sideRoster("AWAY")]} officials={m.officials.map((o) => person("OFFICIAL", o.staff.id, o.staff.name, o.duty.toLowerCase()))} />
          </div>
        </details>
      )}
    </div>
  );
}

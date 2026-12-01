import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireStaffPage } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { myInstitutionIds } from "@/lib/permissions";
import { participantMatch } from "@/lib/match-views";
import { formatIst } from "@/lib/tournaments";
import { InlineAction } from "@/components/registrations/panels";
import { DisputeForm, SheetEditor } from "@/components/matches/sheet-editor";
import { Badge } from "@/components/ui/badge";
import { Card, CardBody, CardHeader, PageHeader } from "@/components/ui/card";

export const metadata: Metadata = { title: "Match" };
export const dynamic = "force-dynamic";

/** A team manager's (or institution representative's) view of one of their team's published matches. */
export default async function PortalMatch({ params }: { params: Promise<{ matchId: string }> }) {
  const { matchId } = await params;
  const me = await requireStaffPage(["REPRESENTATIVE", "TEAM_MANAGER"], `/portal/matches/${matchId}`);
  const m = await prisma.match.findUnique({ where: { id: matchId }, select: { publishedAt: true, homeTeamId: true, awayTeamId: true, homeTeam: { select: { managerId: true, institutionId: true } }, awayTeam: { select: { managerId: true, institutionId: true } } } });
  if (!m?.publishedAt) notFound();
  const insts = await myInstitutionIds({ id: me.id, role: me.role });
  const teams = ([[m.homeTeamId, m.homeTeam], [m.awayTeamId, m.awayTeam]] as const).filter(([tid, t]) => tid && t && (t.managerId === me.id || (t.institutionId && insts.includes(t.institutionId)))).map(([tid]) => tid as string);
  if (!teams.length) notFound();
  const d = await participantMatch(matchId, { type: "STAFF", id: me.id }, teams);
  const ep = `/api/match-portal/${matchId}`;
  return (
    <div className="space-y-6">
      <p><Link href="/portal/fixtures" className="text-small underline underline-offset-4">← Fixtures</Link></p>
      <PageHeader title={`${d.m.home} v ${d.m.away}`} description={`${d.m.sport} · ${d.m.event} · ${d.m.round} · ${d.m.scheduledAt ? formatIst(d.m.scheduledAt) : "time to be announced"}${d.m.venue ? ` · ${d.m.venue}` : ""}`} actions={<Badge>{d.m.opLabel}</Badge>} />
      {d.m.score && <p className="font-heading text-3xl font-black">{d.m.score}</p>}
      {d.teams.map((t) => {
        const latest = t.sheets[0];
        return (
          <Card key={t.teamId}>
            <CardHeader title={t.name} description={`Squad ${t.squadStatus.toLowerCase().replace(/_/g, " ")} · arrival: ${t.arrival}`} />
            <CardBody className="space-y-4 text-small">
              {d.sheetsOpen && <InlineAction endpoint={ep} body={{ op: "arrived", teamId: t.teamId }} label="Confirm our arrival" done="Arrival recorded; officials confirm presence" fields={[{ name: "managerPresent", label: "I'm at the venue with the team", type: "checkbox" }]} />}
              <div className="space-y-1">
                <p className="font-semibold">Team sheets</p>
                {t.sheets.length === 0 && <p className="text-muted">Not submitted yet.</p>}
                <ul>{t.sheets.map((s) => <li key={s.id}>v{s.version} · {s.status.toLowerCase()} · {formatIst(s.submittedAt)}{s.reviewNote ? ` — ${s.reviewNote}` : ""}</li>)}</ul>
              </div>
              {d.sheetsOpen ? (
                <SheetEditor endpoint={ep} teamId={t.teamId} squad={t.squad.map((p) => ({ studentId: p.studentId, name: p.name, shirt: p.shirt, squadRole: p.squadRole, eligibility: p.eligibility }))} initial={latest ? { players: latest.players } : null} playersOnField={d.rules.playersOnField} maxSubs={d.rules.maxSubs} substitutions={d.rules.substitutions} />
              ) : <p className="text-muted">The match has started: lineup changes now happen through substitutions recorded by the officials.</p>}
              {d.sheetsOpen && t.squad.some((p) => p.eligibility) && (
                <div className="space-y-1">
                  <p className="font-semibold">Players flagged not eligible</p>
                  <ul>{t.squad.filter((p) => p.eligibility).map((p) => <li key={p.studentId} className="flex flex-wrap items-center gap-2">{p.name}: {p.eligibility} <InlineAction endpoint={ep} body={{ op: "exception-request", teamId: t.teamId, studentId: p.studentId }} label="Ask for an exception…" done="Requested" variant="ghost" fields={[{ name: "reason", label: "Why should this player be allowed?", type: "textarea", required: true }]} /></li>)}</ul>
                </div>
              )}
            </CardBody>
          </Card>
        );
      })}
      <Card>
        <CardHeader title="Protests" description={`Protests close ${d.disputeWindowMinutes} minutes after the result is submitted. A protest doesn't change the result by itself.`} />
        <CardBody className="space-y-3 text-small">
          {d.disputes.map((x) => (
            <div key={x.id} className="rounded-lg border border-border p-2">
              <p><Badge>{x.label}</Badge> {x.reason} · {formatIst(x.createdAt)}</p>
              {x.decision && <p>Decision: {x.decision}</p>}
              {x.infoRequest && <><p>The organisers ask: {x.infoRequest}</p><InlineAction endpoint={ep} body={{ op: "dispute-answer", disputeId: x.id, teamId: d.teams[0]?.teamId ?? null }} label="Answer" done="Sent" fields={[{ name: "response", label: "Your answer", type: "textarea", required: true }]} /></>}
            </div>
          ))}
          {d.disputeOpen ? <DisputeForm endpoint={ep} teamId={d.teams[0]?.teamId ?? null} /> : d.disputes.length === 0 && <p className="text-muted">Protests can be lodged once the match is finished and its result submitted.</p>}
        </CardBody>
      </Card>
    </div>
  );
}

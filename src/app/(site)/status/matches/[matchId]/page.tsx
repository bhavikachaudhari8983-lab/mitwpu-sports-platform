import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getSessionUser } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { participantMatch } from "@/lib/match-views";
import { formatIst } from "@/lib/tournaments";
import { InlineAction } from "@/components/registrations/panels";
import { DisputeForm } from "@/components/matches/sheet-editor";
import { Badge } from "@/components/ui/badge";
import { Card, CardBody, CardHeader } from "@/components/ui/card";

export const metadata: Metadata = { title: "My match" };
export const dynamic = "force-dynamic";

/** An athlete's own published match: status, result and protests (lodge one, answer the organisers' questions). */
export default async function MyMatch({ params }: { params: Promise<{ matchId: string }> }) {
  const { matchId } = await params;
  const user = await getSessionUser();
  if (!user || user.role !== "STUDENT") redirect("/status");
  const m = await prisma.match.findUnique({ where: { id: matchId }, select: { publishedAt: true, homeStudentId: true, awayStudentId: true, homeTeam: { select: { members: { select: { studentId: true } } } }, awayTeam: { select: { members: { select: { studentId: true } } } } } });
  const inMatch = !!m && (m.homeStudentId === user.id || m.awayStudentId === user.id || [...(m.homeTeam?.members ?? []), ...(m.awayTeam?.members ?? [])].some((x) => x.studentId === user.id));
  if (!m?.publishedAt || !inMatch) notFound();
  const d = await participantMatch(matchId, { type: "STUDENT", id: user.id }, []);
  const ep = `/api/match-portal/${matchId}`;
  return (
    <div className="mx-auto max-w-2xl space-y-6 px-4 py-8 sm:px-6">
      <p><Link href="/status" className="text-small underline underline-offset-4">← My account</Link></p>
      <div>
        <p className="text-muted">{d.m.sport} · {d.m.event} · {d.m.round}</p>
        <h1 className="text-2xl">{d.m.home} v {d.m.away}</h1>
        <p className="text-small text-muted">{d.m.scheduledAt ? formatIst(d.m.scheduledAt) : "Time to be announced"}{d.m.venue ? ` · ${d.m.venue}` : ""}</p>
        <p className="mt-2 flex items-center gap-2"><Badge>{d.m.opLabel}</Badge>{d.m.score && <span className="font-mono text-xl font-semibold">{d.m.score}</span>}</p>
      </div>
      <Card>
        <CardHeader title="Protests" description={`You can protest the result of your own match up to ${d.disputeWindowMinutes} minutes after it is submitted. A protest doesn't change the result by itself: the organisers review it and, if they accept it, correct the result formally.`} />
        <CardBody className="space-y-3 text-small">
          {d.disputes.map((x) => (
            <div key={x.id} className="space-y-1 rounded-lg border border-border p-2">
              <p><Badge>{x.label}</Badge> {x.reason} · {formatIst(x.createdAt)}</p>
              {x.decision && <p>Decision: {x.decision}</p>}
              {x.infoRequest && <><p>The organisers ask: {x.infoRequest}</p><InlineAction endpoint={ep} body={{ op: "dispute-answer", disputeId: x.id }} label="Answer" done="Sent to the organisers" fields={[{ name: "response", label: "Your answer", type: "textarea", required: true }]} /></>}
            </div>
          ))}
          {d.disputeOpen ? <DisputeForm endpoint={ep} teamId={null} /> : d.disputes.length === 0 && <p className="text-muted">{["RESULT_PENDING_REVIEW", "RESULT_APPROVED", "COMPLETED", "DISPUTED"].includes(d.m.opStatus) ? "The protest window for this match has closed." : "Protests can be lodged once the match is finished and its result submitted."}</p>}
        </CardBody>
      </Card>
    </div>
  );
}

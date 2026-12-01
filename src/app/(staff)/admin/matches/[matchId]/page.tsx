import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requireAnyStaffPage } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { can, myTournamentIds } from "@/lib/permissions";
import { matchDetail } from "@/lib/match-views";
import { CHECKIN_LABEL, INCIDENT_TYPES, INCIDENT_LABEL, OP_LABEL } from "@/lib/match-ops";
import { formatIst } from "@/lib/tournaments";
import { InlineAction } from "@/components/registrations/panels";
import { IncidentUpload, SheetEditor } from "@/components/matches/sheet-editor";
import { CricketScorecard } from "@/components/competition/cricket-scorecard";
import { Alert, Badge, type Tone } from "@/components/ui/badge";
import { Card, CardBody, CardHeader, PageHeader } from "@/components/ui/card";

export const metadata: Metadata = { title: "Match" };
export const dynamic = "force-dynamic";

const OP_TONE: Record<string, Tone> = { IN_PROGRESS: "danger", PERIOD_BREAK: "warning", PAUSED: "warning", SUSPENDED: "warning", READY: "success", RESULT_APPROVED: "success", RESULT_PENDING_REVIEW: "info", DISPUTED: "danger", COMPLETED: "info", POSTPONED: "warning", CANCELLED: "neutral" };
const mmss = (ms: number | null) => (ms == null ? "" : `${String(Math.floor(ms / 60000)).padStart(2, "0")}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, "0")}`);

export default async function MatchPage({ params }: { params: Promise<{ matchId: string }> }) {
  const { matchId } = await params;
  const me = await requireAnyStaffPage(`/admin/matches/${matchId}`);
  const row = await prisma.match.findUnique({ where: { id: matchId }, select: { event: { select: { tournamentId: true } } } });
  if (!row) notFound();
  const mine = await myTournamentIds(me);
  const assigned = await prisma.matchOfficial.findFirst({ where: { matchId, staffId: me.id }, select: { id: true } });
  if (mine !== "ALL" && !(row.event.tournamentId && mine.includes(row.event.tournamentId)) && !assigned) notFound();
  const viewOk = (await can(me, "matches.view", { matchId })) || (await can(me, "matches.operate", { matchId })) || (await can(me, "matches.score", { matchId }));
  if (!viewOk) redirect("/forbidden");
  const d = await matchDetail(matchId, me);
  const { m, perms } = d;
  const ep = `/api/matches/${matchId}`;
  const pre = ["SCHEDULED", "CHECK_IN_OPEN", "AWAITING_TEAM_SHEETS", "AWAITING_OFFICIALS", "READY"].includes(m.opStatus);
  const playing = ["IN_PROGRESS", "PERIOD_BREAK", "PAUSED", "SUSPENDED"].includes(m.opStatus);
  const current = d.results.find((r) => r.status !== "SUPERSEDED") ?? null;
  const closedMatch = ["RESULT_APPROVED", "CANCELLED"].includes(m.opStatus);
  const people = [...d.sides.flatMap((s) => (s ? s.roster.map((r) => ({ value: r.studentId, label: `${r.name} (${s.name})` })) : [])), ...d.individuals.flatMap((i) => (i ? [{ value: i.studentId, label: i.name }] : []))];
  const sideOpts = [{ value: "HOME", label: m.home }, { value: "AWAY", label: m.away }];
  return (
    <div className="space-y-6">
      <p className="flex flex-wrap gap-4 text-small">
        <Link href="/admin/match-day" className="underline underline-offset-4">← Match day</Link>
        {m.tournamentId && <Link href={`/admin/tournaments/${m.tournamentId}/fixtures/${m.eventId}`} className="underline underline-offset-4">Event fixtures</Link>}
        {(perms.score || perms.operate) && d.rules.supported && <Link href={`/score/${m.id}`} className="font-semibold underline underline-offset-4">Open the scorer →</Link>}
      </p>
      <PageHeader title={`${m.home} v ${m.away}`} description={`${m.sport} · ${m.event} · ${m.round}${m.group ? ` · Group ${m.group}` : ""} · Match ${m.number ?? "—"}${m.tournament ? ` · ${m.tournament}` : ""}`} actions={<Badge tone={OP_TONE[m.opStatus] ?? "neutral"}>{m.opLabel}</Badge>} />

      {/* Overview */}
      <Card>
        <CardHeader title="Overview" />
        <CardBody className="space-y-3 text-small">
          <p>{m.scheduledAt ? formatIst(m.scheduledAt) : "No time yet"} · {m.venue ?? "No court yet"} · {m.published ? "Published" : "Not published"} · Started {m.startedAt ? formatIst(m.startedAt) : "—"} · Ended {m.endedAt ? formatIst(m.endedAt) : "—"}</p>
          <p className="font-heading text-3xl font-black tabular-nums">{d.state.home}–{d.state.away} <span className="text-base font-normal text-muted">{d.state.summary}{d.clock.running || d.clock.elapsedMs ? ` · clock ${mmss(d.clock.elapsedMs)}${d.clock.running ? " running" : ""}` : ""}</span></p>
          {m.opReason && <p className="text-muted">Last change: {m.opReason}</p>}
          {d.state.cricket && <details><summary className="cursor-pointer font-semibold">Scorecard</summary><div className="mt-2"><CricketScorecard innings={d.state.cricket.innings} names={Object.fromEntries([...d.sides.flatMap((x) => (x ? x.roster.map((r) => [r.studentId, r.name] as const) : []))])} teams={{ HOME: m.home, AWAY: m.away }} /></div></details>}
          {!d.rules.supported && <Alert tone="warning" title="No live scoring for this sport">{m.sport} has no scoring engine, so it can&apos;t be scored live. Record the result from the paper scoresheet (Result section).</Alert>}
          <div className="flex flex-wrap gap-2">
            {perms.operate && m.opStatus === "SCHEDULED" && <InlineAction endpoint={ep} body={{ op: "open-checkin" }} label="Open check-in" done="Check-in open" variant="primary" />}
            {perms.operate && ["CHECK_IN_OPEN", "AWAITING_TEAM_SHEETS", "AWAITING_OFFICIALS"].includes(m.opStatus) && <InlineAction endpoint={ep} body={{ op: "mark-ready" }} label="Mark ready" done="Match ready" variant="primary" />}
            {(perms.operate || perms.score) && (m.opStatus === "READY" || m.opStatus === "SUSPENDED") && <InlineAction endpoint={ep} body={{ op: "start" }} label={m.opStatus === "SUSPENDED" ? "Resume suspended match" : "Start match"} done="Started" variant="primary" />}
            {perms.manage && ["CHECK_IN_OPEN", "AWAITING_TEAM_SHEETS", "AWAITING_OFFICIALS"].includes(m.opStatus) && <InlineAction endpoint={ep} body={{ op: "start" }} label="Start without full readiness…" done="Started" variant="danger" fields={[{ name: "override", label: "Why start before every check is complete? (recorded)", type: "textarea", required: true }]} />}
            {(perms.operate || perms.score) && ["IN_PROGRESS", "PERIOD_BREAK"].includes(m.opStatus) && <InlineAction endpoint={ep} body={{ op: "pause" }} label="Pause" done="Paused" fields={[{ name: "reason", label: "Reason", type: "select", required: true, options: ["Weather", "Injury", "Safety concern", "Venue issue", "Equipment failure", "Power outage", "Operational issue", "Official decision", "Other"].map((x) => ({ value: x, label: x })) }]} />}
            {(perms.operate || perms.score) && m.opStatus === "PAUSED" && <InlineAction endpoint={ep} body={{ op: "resume" }} label="Resume" done="Resumed" variant="primary" />}
            {perms.operate && ["IN_PROGRESS", "PERIOD_BREAK", "PAUSED"].includes(m.opStatus) && <InlineAction endpoint={ep} body={{ op: "suspend" }} label="Suspend…" done="Suspended" variant="danger" fields={[{ name: "reason", label: "Why can't play continue?", type: "textarea", required: true }, { name: "reschedule", label: "Needs a new date/time (goes to fixtures as postponed)", type: "checkbox" }]} />}
          </div>
          <p className="text-muted">Allowed next statuses: {m.nextStatuses.map((s) => OP_LABEL[s]).join(", ") || "none"}.</p>
        </CardBody>
      </Card>

      {/* Readiness */}
      {pre && (
        <Card>
          <CardHeader title={`Readiness ${d.readiness.ready ? "· complete" : ""}`} description="Every item must be in place before the match can be marked ready." />
          <CardBody>
            <ul className="space-y-1 text-small">{d.readiness.items.map((i) => <li key={i.key}>{i.ok ? "✔" : "✖"} {i.label}{i.detail ? <span className="text-muted"> — {i.detail}</span> : null}</li>)}</ul>
          </CardBody>
        </Card>
      )}

      {/* Officials */}
      <Card>
        <CardHeader title="Officials" description="Replaced, removed and declined assignments stay listed as history." />
        <CardBody className="space-y-3">
          <ul className="divide-y divide-border text-small">
            {d.officials.length === 0 && <li className="py-2 text-muted">Nobody assigned yet.</li>}
            {d.officials.map((o) => (
              <li key={o.id} className={`flex flex-wrap items-center gap-2 py-2 ${o.active ? "" : "text-muted"}`}>
                <strong>{o.name}</strong> · {o.dutyLabel} · <Badge tone={o.status === "CONFIRMED" ? "success" : o.status === "ASSIGNED" ? "info" : "neutral"}>{o.status.toLowerCase()}</Badge>
                {o.endReason && <span>— {o.endReason}</span>}{o.notes && <span className="text-muted">({o.notes})</span>}
                {o.mine && o.active && o.status === "ASSIGNED" && !closedMatch && <><InlineAction endpoint={ep} body={{ op: "official-respond", officialId: o.id, accept: true }} label="Confirm" done="Confirmed" variant="primary" /><InlineAction endpoint={ep} body={{ op: "official-respond", officialId: o.id, accept: false }} label="Decline…" done="Declined" variant="ghost" fields={[{ name: "note", label: "Why?", type: "text", required: true }]} /></>}
                {(perms.manage || perms.schedule) && o.active && !closedMatch && <><InlineAction endpoint={ep} body={{ op: "official-end", officialId: o.id }} label="Replace…" done="Replaced" variant="ghost" fields={[{ name: "replacementStaffId", label: "Replacement", type: "select", required: true, options: d.officialsAvailable.map((s) => ({ value: s.id, label: s.name })) }, { name: "reason", label: "Reason", type: "text", required: true }]} /><InlineAction endpoint={ep} body={{ op: "official-end", officialId: o.id }} label="Remove…" done="Removed" variant="ghost" fields={[{ name: "reason", label: "Reason", type: "text", required: true }]} /></>}
              </li>
            ))}
          </ul>
          {(perms.manage || perms.schedule) && !["RESULT_APPROVED", "CANCELLED"].includes(m.opStatus) && <InlineAction endpoint={ep} body={{ op: "official-assign" }} label="Assign an official…" done="Assigned" fields={[{ name: "duty", label: "Duty", type: "select", required: true, options: d.duties }, { name: "staffId", label: "Person", type: "select", required: true, options: d.officialsAvailable.map((s) => ({ value: s.id, label: s.name })) }, { name: "notes", label: "Notes", type: "text" }]} />}
          {(perms.operate || perms.score) && <InlineAction endpoint={ep} body={{ op: "note" }} label="Add an official's note" done="Note added" variant="ghost" fields={[{ name: "note", label: "Note (staff only)", type: "textarea", required: true }]} />}
          {m.refereeNotes && <pre className="whitespace-pre-wrap rounded-lg bg-surface-2 p-2 text-small">{m.refereeNotes}</pre>}
        </CardBody>
      </Card>

      {/* Check-in and team sheets */}
      <Card>
        <CardHeader title="Check-in and team sheets" description="Players are checked against the approved squad and their verification. A player who isn't eligible is flagged and can't play unless an exception is approved." />
        <CardBody className="space-y-6">
          {d.individuals.map((i) => i && (
            <div key={i.studentId} className="flex flex-wrap items-center gap-2 text-small">
              <strong>{i.name}</strong> · {i.checkin ? `${i.checkin.label} (${i.checkin.by})` : CHECKIN_LABEL.NOT_CHECKED_IN}
              {(perms.checkin || perms.operate) && pre && ["PRESENT", "LATE", "ABSENT"].map((st) => <InlineAction key={st} endpoint={ep} body={{ op: "checkin", subjectType: "STUDENT", subjectId: i.studentId, status: st }} label={CHECKIN_LABEL[st]} done="Recorded" variant="ghost" fields={st === "ABSENT" ? [{ name: "notes", label: "Note", type: "text", required: true }] : undefined} />)}
              {perms.operate && pre && i.checkin?.status === "NOT_ELIGIBLE" && <InlineAction endpoint={ep} body={{ op: "exception-request", studentId: i.studentId }} label="Request exception…" done="Requested" variant="ghost" fields={[{ name: "reason", label: "Reason", type: "textarea", required: true }]} />}
              {perms.override && i.checkin?.status === "EXCEPTION_REQUESTED" && <><InlineAction endpoint={ep} body={{ op: "exception-decide", studentId: i.studentId, approve: true }} label="Approve exception" done="Approved" fields={[{ name: "note", label: "Decision note", type: "text", required: true }]} /><InlineAction endpoint={ep} body={{ op: "exception-decide", studentId: i.studentId, approve: false }} label="Reject exception" done="Rejected" variant="ghost" fields={[{ name: "note", label: "Decision note", type: "text", required: true }]} /></>}
            </div>
          ))}
          {d.sides.map((s) => s && (
            <section key={s.teamId} className="space-y-3">
              <h3 className="font-semibold">{s.name} <span className="font-normal text-muted">· squad {s.squadStatus.toLowerCase().replace(/_/g, " ")} · arrival: {s.arrival ? `${CHECKIN_LABEL[s.arrival.status]} (${s.arrival.checkedByName})` : "not checked in"} · manager: {s.manager ? CHECKIN_LABEL[s.manager.status] : "not recorded"}</span></h3>
              {(perms.checkin || perms.operate) && pre && (
                <div className="flex flex-wrap gap-2">{["PRESENT", "LATE", "ABSENT"].map((st) => <InlineAction key={st} endpoint={ep} body={{ op: "checkin", subjectType: "TEAM", subjectId: s.teamId, status: st }} label={`Team ${CHECKIN_LABEL[st].toLowerCase()}`} done="Recorded" variant="outline" fields={st === "ABSENT" ? [{ name: "notes", label: "Note", type: "text", required: true }] : undefined} />)}<InlineAction endpoint={ep} body={{ op: "checkin", subjectType: "MANAGER", subjectId: s.teamId, status: "PRESENT" }} label="Manager present" done="Recorded" variant="ghost" /></div>
              )}
              <div className="overflow-x-auto rounded-xl border border-border">
                <table className="w-full text-small">
                  <thead className="bg-surface-2 text-left"><tr><th className="p-2">Player</th><th className="p-2">Squad role</th><th className="p-2">Eligibility</th><th className="p-2">Check-in</th><th className="p-2"></th></tr></thead>
                  <tbody className="divide-y divide-border">
                    {s.roster.map((r) => (
                      <tr key={r.studentId}>
                        <td className="p-2">{r.shirt != null ? `#${r.shirt} ` : ""}{r.name}</td>
                        <td className="p-2">{r.squadRole.toLowerCase()}</td>
                        <td className="p-2">{r.eligibility ? <span className="text-warning-fg">{r.eligibility}</span> : "Eligible"}</td>
                        <td className="p-2">{r.checkin ? `${r.checkin.label} (${r.checkin.by})` : "Not checked in"}</td>
                        <td className="space-x-1 p-2">
                          {(perms.checkin || perms.operate) && pre && ["PRESENT", "ABSENT"].map((st) => <InlineAction key={st} endpoint={ep} body={{ op: "checkin", subjectType: "STUDENT", subjectId: r.studentId, status: st }} label={CHECKIN_LABEL[st]} done="Recorded" variant="ghost" fields={st === "ABSENT" ? [{ name: "notes", label: "Note", type: "text", required: true }] : undefined} />)}
                          {perms.operate && pre && (r.checkin?.status === "NOT_ELIGIBLE" || r.eligibility) && r.checkin?.status !== "EXCEPTION_REQUESTED" && <InlineAction endpoint={ep} body={{ op: "exception-request", studentId: r.studentId }} label="Request exception…" done="Requested" variant="ghost" fields={[{ name: "reason", label: "Reason", type: "textarea", required: true }]} />}
                          {perms.override && r.checkin?.status === "EXCEPTION_REQUESTED" && <><InlineAction endpoint={ep} body={{ op: "exception-decide", studentId: r.studentId, approve: true }} label="Approve exception" done="Approved" fields={[{ name: "note", label: "Decision note", type: "text", required: true }]} /><InlineAction endpoint={ep} body={{ op: "exception-decide", studentId: r.studentId, approve: false }} label="Reject" done="Rejected" variant="ghost" fields={[{ name: "note", label: "Decision note", type: "text", required: true }]} /></>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="space-y-2 text-small">
                <p className="font-semibold">Team sheets</p>
                {s.sheets.length === 0 && <p className="text-muted">None submitted.</p>}
                {s.sheets.map((sh) => (
                  <details key={sh.id} className="rounded-lg border border-border p-2" open={sh.status === "SUBMITTED"}>
                    <summary>v{sh.version} · {sh.status.toLowerCase()} · by {sh.submittedByName}, {formatIst(sh.submittedAt)}{sh.reviewNote ? ` · ${sh.reviewNote}` : ""}</summary>
                    <ul className="mt-1 columns-2">{sh.players.map((p) => <li key={p.id}>{p.role === "STARTER" ? "▶" : "·"} {p.shirt != null ? `#${p.shirt} ` : ""}{p.name}{sh.captainId === p.studentId ? " (C)" : sh.viceCaptainId === p.studentId ? " (VC)" : ""}</li>)}</ul>
                    {(perms.approve || perms.manage) && sh.status === "SUBMITTED" && pre && <div className="mt-2 flex gap-2"><InlineAction endpoint={ep} body={{ op: "sheet-review", sheetId: sh.id, approve: true }} label="Approve sheet" done="Approved" variant="primary" /><InlineAction endpoint={ep} body={{ op: "sheet-review", sheetId: sh.id, approve: false }} label="Reject…" done="Rejected" variant="ghost" fields={[{ name: "note", label: "What must change?", type: "text", required: true }]} /></div>}
                  </details>
                ))}
                {playing && <p>On the field now: {s.onField.map((p) => p.name).join(", ") || "—"}</p>}
                {perms.operate && pre && <details className="rounded-lg border border-border p-2"><summary className="cursor-pointer">Enter a team sheet for {s.name} (for a paper sheet handed in)</summary><div className="mt-2"><SheetEditor endpoint={ep} teamId={s.teamId} squad={s.roster.map((r) => ({ studentId: r.studentId, name: r.name, shirt: r.shirt, squadRole: r.squadRole, eligibility: r.eligibility }))} initial={s.sheets[0] ? { players: s.sheets[0].players, captainId: s.sheets[0].captainId, viceCaptainId: s.sheets[0].viceCaptainId } : null} playersOnField={d.rules.playersOnField} maxSubs={null} substitutions={d.rules.substitutions} /></div></details>}
              </div>
            </section>
          ))}
        </CardBody>
      </Card>

      {/* Timeline, substitutions, incidents */}
      <Card>
        <CardHeader title="Match timeline" description="Every scoring and operation event in order. Undone events stay listed (struck through) with who undid them and why." />
        <CardBody className="space-y-4 text-small">
          <ol className="max-h-96 space-y-1 overflow-auto">
            {d.events.length === 0 && <li className="text-muted">No events yet.</li>}
            {d.events.map((e) => (
              <li key={e.id} className={e.undone || e.reversesId ? "text-muted" : ""}>
                <span className={e.undone ? "line-through" : ""}>{formatIst(e.at)}{e.clockMs != null ? ` · ${mmss(e.clockMs)}` : ""} · {e.reversesId ? "undo" : e.kind.replace(/_/g, " ").toLowerCase()}{e.side && e.side !== "NONE" ? ` · ${e.side === "HOME" ? m.home : m.away}` : ""}{e.value != null && ["SCORE", "BALL", "SHOOTOUT", "PENALTY", "GAME_RESULT"].includes(e.kind) && !e.reversesId ? ` ${e.value}` : ""}{e.player ? ` · ${e.player}` : ""}</span>
                <span className="text-muted"> — {e.by}{e.device ? ` · device ${e.device.slice(0, 10)}` : ""}{e.source !== "DEVICE" ? ` · ${e.source.toLowerCase()}` : ""}{e.reason ? ` · reason: ${e.reason}` : ""}</span> <code className="text-xs text-muted" title="Event id">#{e.id.slice(-8)}</code>
              </li>
            ))}
          </ol>
          {d.substitutions.length > 0 && <div><p className="font-semibold">Substitutions</p><ul>{d.substitutions.map((s) => <li key={s.id} className={s.reversedAt ? "text-muted line-through" : ""}>{mmss(s.clockMs)} {s.side === "HOME" ? m.home : m.away}: {s.out} → {s.in} ({s.kind.toLowerCase()}, {s.recordedByName})</li>)}</ul></div>}
          <div className="space-y-2">
            <p className="font-semibold">Incidents{d.hiddenIncidents ? ` (${d.hiddenIncidents} sensitive hidden)` : ""}</p>
            {d.incidents.length === 0 && <p className="text-muted">None.</p>}
            <ul className="space-y-1">{d.incidents.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center gap-2">
                <Badge tone={i.reviewStatus === "OPEN" ? "warning" : "neutral"}>{i.label}</Badge>{i.sensitive && <Badge>staff only</Badge>} {mmss(i.clockMs)} {i.side ? (i.side === "HOME" ? m.home : m.away) : ""}{i.player ? ` · ${i.player}` : ""}: {i.description} <span className="text-muted">({i.recordedByName}) · {i.reviewStatus.toLowerCase().replace("_", " ")}{i.resolution ? `: ${i.resolution}` : ""}</span>
                {i.documentKey && <a className="text-small underline" href={`/api/matches/${m.id}/files/incident/${i.id}`} target="_blank" rel="noreferrer">document</a>}
                {(perms.operate || perms.score || perms.disputes) && <IncidentUpload matchId={m.id} incidentId={i.id} hasDocument={!!i.documentKey} />}
                {(perms.disputes || perms.approve) && ["OPEN", "UNDER_REVIEW"].includes(i.reviewStatus) && <><InlineAction endpoint={ep} body={{ op: "incident-review", incidentId: i.id, status: "RESOLVED" }} label="Resolve…" done="Resolved" variant="ghost" fields={[{ name: "resolution", label: "Resolution", type: "text", required: true }]} /><InlineAction endpoint={ep} body={{ op: "incident-review", incidentId: i.id, status: "DISMISSED" }} label="Dismiss…" done="Dismissed" variant="ghost" fields={[{ name: "resolution", label: "Why?", type: "text", required: true }]} /></>}
              </li>
            ))}</ul>
            {(perms.operate || perms.score) && <InlineAction endpoint={ep} body={{ op: "incident" }} label="Record an incident…" done="Incident recorded" variant="outline" fields={[{ name: "type", label: "Type", type: "select", required: true, options: INCIDENT_TYPES.map((t) => ({ value: t, label: INCIDENT_LABEL[t] })) }, { name: "side", label: "Team / side", type: "select", options: sideOpts }, { name: "studentId", label: "Athlete", type: "select", options: people }, { name: "description", label: "What happened", type: "textarea", required: true }, { name: "sensitive", label: "Sensitive (staff only)", type: "checkbox" }]} />}
          </div>
        </CardBody>
      </Card>

      {/* Result and approval */}
      <Card>
        <CardHeader title="Result" description={`Results count in standings and advance winners only once approved${d.cfg.independentApproval ? " by someone other than the person who submitted them" : ""}.${d.cfg.provisional ? " This tournament advances winners provisionally on submission." : ""}`} />
        <CardBody className="space-y-3 text-small">
          {d.results.length === 0 && <p className="text-muted">No result submitted.</p>}
          <ul className="space-y-1">{d.results.map((r) => <li key={r.id} className={r.status === "SUPERSEDED" ? "text-muted" : ""}>v{r.version} · <strong>{r.statusLabel}</strong> · {r.typeLabel} · {r.summary ?? `${r.homeScore ?? "—"}–${r.awayScore ?? "—"}`} · submitted by {r.submittedByName} {formatIst(r.submittedAt)}{r.reviewedByName ? ` · reviewed by ${r.reviewedByName}${r.reviewNote ? `: ${r.reviewNote}` : ""}` : ""}{r.finalizedAt ? ` · finalised ${formatIst(r.finalizedAt)}` : ""}{r.notes ? ` · ${r.notes}` : ""}</li>)}</ul>
          <div className="flex flex-wrap gap-2">
            {perms.score && (m.opStatus === "COMPLETED" || ["IN_PROGRESS", "PERIOD_BREAK"].includes(m.opStatus)) && d.state.finished && <InlineAction endpoint={ep} body={{ op: "result-submit" }} label="Submit result" done="Submitted for review" variant="primary" fields={[{ name: "notes", label: "Notes", type: "text" }]} />}
            {(perms.approve || perms.manage) && !["RESULT_PENDING_REVIEW", "RESULT_APPROVED", "DISPUTED", "CANCELLED", "POSTPONED", "WALKOVER"].includes(m.opStatus) && <InlineAction endpoint={ep} body={{ op: "result-special" }} label="Walkover / forfeit / disqualification / abandoned…" done="Submitted for review" variant="outline" fields={[{ name: "type", label: "Result", type: "select", required: true, options: [{ value: "WALKOVER", label: "Walkover" }, { value: "FORFEIT", label: "Forfeit" }, { value: "DISQUALIFICATION", label: "Disqualification" }, { value: "ABANDONED", label: "Abandoned (no winner)" }] }, { name: "winner", label: "Awarded to", type: "select", options: sideOpts }, { name: "reason", label: "Reason", type: "textarea", required: true }]} />}
            {perms.approve && m.opStatus === "RESULT_PENDING_REVIEW" && current?.status === "SUBMITTED" && <><InlineAction endpoint={ep} body={{ op: "result-approve" }} label="Approve result" done="Approved; standings and next round updated" variant="primary" disabled={d.cfg.independentApproval && current.mine} fields={[{ name: "note", label: "Note (optional)", type: "text" }]} /><InlineAction endpoint={ep} body={{ op: "result-reject", kind: "CORRECTION_REQUIRED" }} label="Needs correction…" done="Sent back" variant="ghost" fields={[{ name: "note", label: "What must be corrected?", type: "textarea", required: true }]} /><InlineAction endpoint={ep} body={{ op: "result-reject", kind: "REJECTED" }} label="Reject…" done="Rejected" variant="ghost" fields={[{ name: "note", label: "Why?", type: "textarea", required: true }]} /></>}
            {perms.approve && current?.mine && d.cfg.independentApproval && current.status === "SUBMITTED" && <p className="text-muted">You submitted this result, so someone else must approve it.</p>}
            {perms.finalize && m.opStatus === "RESULT_APPROVED" && current?.status === "APPROVED" && <InlineAction endpoint={ep} body={{ op: "result-finalize" }} label="Finalise" done="Finalised" confirmText="Finalise this result? Afterwards it changes only through a formal correction." />}
          </div>
          {(perms.score || perms.approve || perms.manage) && ["COMPLETED", "RESULT_PENDING_REVIEW", "RESULT_APPROVED", "DISPUTED"].includes(m.opStatus) && (
            <InlineAction endpoint={ep} body={{ op: "correction-request" }} label="Request a formal correction…" done="Correction requested" variant="ghost" fields={[
              { name: "reason", label: "Reason", type: "textarea", required: true },
              { name: "reverseEventIds", label: "Events to undo", type: "multi", options: d.events.filter((e) => !e.undone && !e.reversesId && !["NOTE", "MATCH_START", "MATCH_END"].includes(e.kind)).slice(-40).map((e) => ({ value: e.id, label: `${e.kind.toLowerCase()} ${e.side === "HOME" ? m.home : e.side === "AWAY" ? m.away : ""} ${e.value ?? ""} (${formatIst(e.at)})` })) },
            ]} />
          )}
          {d.corrections.length > 0 && <ul className="space-y-1">{d.corrections.map((c) => <li key={c.id} className="flex flex-wrap items-center gap-2">Correction ({c.status.toLowerCase()}) by {c.requestedByName}: {c.reason} — undo {c.proposal.reverseEventIds.length}, add {c.proposal.addEvents.length}{c.decisionNote ? ` · decision: ${c.decisionNote}` : ""}
            {perms.correct && c.status === "REQUESTED" && <><InlineAction endpoint={ep} body={{ op: "correction-decide", correctionId: c.id, approve: true }} label="Approve & apply" done="Applied" variant="primary" fields={[{ name: "note", label: "Decision note", type: "text", required: true }]} /><InlineAction endpoint={ep} body={{ op: "correction-decide", correctionId: c.id, approve: false }} label="Reject" done="Rejected" variant="ghost" fields={[{ name: "note", label: "Why?", type: "text", required: true }]} /></>}</li>)}</ul>}
        </CardBody>
      </Card>

      {/* Disputes */}
      <Card>
        <CardHeader title="Protests" description="A protest never changes the result by itself: an accepted protest sends the result back for a formal correction." />
        <CardBody className="space-y-3 text-small">
          {d.disputes.length === 0 && <p className="text-muted">None.</p>}
          {d.disputes.map((x) => (
            <div key={x.id} className="space-y-1 rounded-lg border border-border p-2">
              <p><Badge tone={["ACCEPTED", "UPHELD"].includes(x.status) ? "warning" : ["REJECTED", "RESOLVED"].includes(x.status) ? "neutral" : "danger"}>{x.label}</Badge> <strong>{x.reason}</strong> — {x.raisedBy}, {formatIst(x.createdAt)}{x.evidenceKey && <> · <a className="underline" href={`/api/matches/${m.id}/files/dispute/${x.id}`} target="_blank" rel="noreferrer">evidence</a></>}</p>
              {x.description && <p>{x.description}</p>}
              {x.infoResponse && <p>Answer: {x.infoResponse}</p>}
              <ul className="text-muted">{x.history.map((h, i) => <li key={i}>{h.status.toLowerCase().replace("_", " ")} · {h.by} · {formatIst(new Date(h.at))}{h.note ? ` — ${h.note}` : ""}</li>)}</ul>
              {perms.disputes && !["ACCEPTED", "REJECTED", "RESOLVED", "UPHELD"].includes(x.status) && <div className="flex flex-wrap gap-2">
                {(["UNDER_REVIEW", "INFO_REQUIRED", "ACCEPTED", "REJECTED"] as const).map((to) => <InlineAction key={to} endpoint={ep} body={{ op: "dispute-update", disputeId: x.id, to }} label={{ UNDER_REVIEW: "Start review", INFO_REQUIRED: "Ask for information", ACCEPTED: "Accept", REJECTED: "Reject" }[to]} done="Updated" variant={to === "ACCEPTED" ? "primary" : "ghost"} fields={[{ name: "note", label: "Note / decision reason", type: "textarea", required: true }]} />)}
              </div>}
              {perms.disputes && ["ACCEPTED", "REJECTED"].includes(x.status) && <InlineAction endpoint={ep} body={{ op: "dispute-update", disputeId: x.id, to: "RESOLVED" }} label="Mark resolved" done="Resolved" variant="ghost" fields={[{ name: "note", label: "Note", type: "text", required: true }]} />}
            </div>
          ))}
          {(perms.approve || perms.operate) && ["RESULT_PENDING_REVIEW", "RESULT_APPROVED", "COMPLETED"].includes(m.opStatus) && d.cfg.disputesEnabled && <InlineAction endpoint={ep} body={{ op: "dispute" }} label="Record a protest (official)…" done="Protest recorded" variant="ghost" fields={[{ name: "reason", label: "Reason", type: "text", required: true }, { name: "description", label: "Details", type: "textarea" }]} />}
        </CardBody>
      </Card>

      {/* Offline / sync */}
      <Card>
        <CardHeader title="Devices and synchronisation" description={`Scoring mode: ${d.cfg.scoringMode === "MULTI_DEVICE" ? "several assigned scorers' devices may submit (possible duplicates held for review)" : "one primary device scores; others are held for review"}.`} />
        <CardBody className="space-y-3 text-small">
          <p>Primary device: {m.primaryDeviceId ? <code>{m.primaryDeviceId}</code> : "none yet"}</p>
          {(perms.manage || perms.conflicts) && <InlineAction endpoint={ep} body={{ op: "handover" }} label="Hand scoring to another device…" done="Handed over" variant="ghost" fields={[{ name: "deviceId", label: "Device id (shown on the scorer's screen; empty = release)", type: "text" }, { name: "reason", label: "Reason", type: "text", required: true }]} />}
          <p className="font-semibold">Conflicts</p>
          {d.conflicts.length === 0 && <p className="text-muted">None.</p>}
          <ul className="space-y-2">{d.conflicts.map((c) => (
            <li key={c.id} className="rounded-lg border border-border p-2">
              <p><Badge tone={c.status === "OPEN" ? "danger" : "neutral"}>{c.status.toLowerCase()}</Badge> <strong>{c.kind.replace(/_/g, " ").toLowerCase()}</strong>: {c.reason}</p>
              <p className="text-muted">Device {c.deviceId.slice(0, 12)} · event {String(c.payload.kind)}{c.payload.side ? ` ${c.payload.side === "HOME" ? m.home : m.away}` : ""}{c.payload.value != null ? ` ${String(c.payload.value)}` : ""} at {String(c.payload.at)} · recorded {formatIst(c.createdAt)}</p>
              {c.serverState && <p className="text-muted">Server at the time: {JSON.stringify(c.serverState)}</p>}
              {c.resolution && <p>Decision: {c.resolution} ({c.resolvedByName})</p>}
              {perms.conflicts && c.status === "OPEN" && <div className="mt-1 flex gap-2">{!["MATCH_CLOSED", "DIFFERENT_CONTENT"].includes(c.kind) && <InlineAction endpoint={ep} body={{ op: "conflict-resolve", conflictId: c.id, accept: true }} label="Accept (apply it)" done="Applied" variant="primary" fields={[{ name: "note", label: "Why it should count", type: "text", required: true }]} />}<InlineAction endpoint={ep} body={{ op: "conflict-resolve", conflictId: c.id, accept: false }} label="Reject" done="Rejected" variant="ghost" fields={[{ name: "note", label: "Why", type: "text", required: true }]} /></div>}
            </li>
          ))}</ul>
          {d.batches.length > 0 && <details><summary className="cursor-pointer">Recent uploads ({d.batches.length})</summary><ul>{d.batches.map((b) => <li key={b.id}>{formatIst(b.createdAt)} · device {b.deviceId.slice(0, 12)} · {b.received} received, {b.accepted} accepted, {b.duplicates} duplicate, {b.conflicts} held</li>)}</ul></details>}
        </CardBody>
      </Card>

      {/* History */}
      <Card>
        <CardHeader title="Status history" />
        <CardBody>
          <ol className="space-y-1 text-small">{d.history.map((h) => <li key={h.id}>{formatIst(h.createdAt)} · {OP_LABEL[h.fromStatus as keyof typeof OP_LABEL] ?? h.fromStatus} → <strong>{OP_LABEL[h.toStatus as keyof typeof OP_LABEL] ?? h.toStatus}</strong> · {h.actorName} ({h.source.toLowerCase()}){h.reason ? ` — ${h.reason}` : ""}</li>)}{d.history.length === 0 && <li className="text-muted">No changes yet.</li>}</ol>
        </CardBody>
      </Card>
    </div>
  );
}

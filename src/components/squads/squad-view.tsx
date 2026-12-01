import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { PageHeader } from "@/components/ui/card";
import { formatIst } from "@/lib/tournaments";
import { label as regLabel, REG_TONE, type RegStatus } from "@/lib/registration-workflow";
import { ELIGIBILITY_LABEL, ELIGIBILITY_TONE } from "@/lib/verification";
import { REPLACEMENT_LABEL, REPLACEMENT_REASONS, SQUAD_LABEL, SQUAD_ROLES, SQUAD_TONE, TEAM_STATUS_LABEL, TEAM_STATUS_TONE, type Candidate, type squadDetail } from "@/lib/squad-management";
import { DocumentList, InlineAction, UploadButton } from "@/components/registrations/panels";

type Detail = Awaited<ReturnType<typeof squadDetail>>;
type Snap = { captainId: string | null; viceCaptainId: string | null; players: Array<{ studentId: string; name: string; sportsId: string | null; squadRole: string; position: string | null; shirt: number | null }> };
const opts = (o: Record<string, string>) => Object.entries(o).map(([value, label]) => ({ value, label }));
const STATE_TONE = { OK: "success", WARN: "warning", BLOCK: "danger", INFO: "info" } as const;
const STATE_LABEL = { OK: "Satisfied", WARN: "Check", BLOCK: "To fix", INFO: "Info" } as const;

/** Changes between two squad versions: added, removed, moved. */
function diff(a: Snap | null, b: Snap) {
  if (!a) return [`${b.players.length} player(s)`];
  const out: string[] = [];
  for (const p of b.players) { const was = a.players.find((x) => x.studentId === p.studentId); if (!was) out.push(`+ ${p.name}`); else if (was.squadRole !== p.squadRole || was.position !== p.position) out.push(`${p.name}: ${SQUAD_ROLES[was.squadRole as keyof typeof SQUAD_ROLES] ?? was.squadRole} → ${SQUAD_ROLES[p.squadRole as keyof typeof SQUAD_ROLES] ?? p.squadRole}${p.position !== was.position ? ` (${was.position ?? "—"} → ${p.position ?? "—"})` : ""}`); }
  for (const p of a.players) if (!b.players.some((x) => x.studentId === p.studentId)) out.push(`− ${p.name}`);
  if (a.captainId !== b.captainId) out.push("captain changed");
  if (a.viceCaptainId !== b.viceCaptainId) out.push("vice-captain changed");
  return out.length ? out : ["no changes"];
}

/** The squad of one team, for its manager / institution (build, submit, replacements) and for organisers (review). */
export function SquadView({ d, candidates, back }: { d: Detail; candidates: Candidate[] | null; back: { href: string; label: string } }) {
  const { t, val, can } = d;
  const ep = "/api/squads";
  const r = val.rules;
  const members = t.members;
  const name = (id: string | null) => members.find((m) => m.studentId === id)?.student.fullName ?? null;
  const selectable = (candidates ?? []).filter((c) => !c.blocking.length);
  const regDraft = t.status === "DRAFT" || t.status === "STARTED";
  const versions = d.versions.map((v) => ({ ...v, snap: JSON.parse(v.snapshot) as Snap }));
  const openRepl = d.replacements.filter((x) => ["SUBMITTED", "PENDING_REVIEW", "PENDING", "CORRECTION_REQUESTED"].includes(x.status));
  return (
    <div className="space-y-6">
      <p><Link href={back.href} className="text-small underline underline-offset-4">← {back.label}</Link></p>
      <PageHeader title={t.name} description={`${t.event.sport.name} · ${t.event.name} (${t.event.gender.toLowerCase()}) · ${t.event.tournament?.name ?? ""} · ${t.institution?.officialName ?? "no institution"}${t.regNumber ? ` · ${t.regNumber}` : ""}`}
        actions={<span className="flex flex-wrap gap-2"><Badge tone={TEAM_STATUS_TONE[d.teamStatus] ?? "neutral"}>Team: {TEAM_STATUS_LABEL[d.teamStatus] ?? d.teamStatus}</Badge><Badge tone={REG_TONE[t.status as RegStatus] ?? "neutral"}>Registration: {regLabel(t.status)}</Badge><Badge tone={SQUAD_TONE[t.squadStatus] ?? "neutral"}>Squad: {SQUAD_LABEL[t.squadStatus]}</Badge></span>} />
      {t.squadReviewNeeded && <section className="space-y-2 rounded-xl border border-warning-fg/40 p-3 text-small"><p><span className="font-semibold">Squad needs re-review:</span> {t.squadReviewReason}</p>{can.manage && <InlineAction endpoint={ep} body={{ op: "clear-review", teamId: t.id }} label="Mark re-reviewed" done="Recorded" fields={[{ name: "note", label: "What was decided (e.g. replacement requested, player cleared)", type: "textarea", required: true }]} />}</section>}
      {t.eliminatedAt && <p className="rounded-lg border border-border p-3 text-small">Eliminated {formatIst(t.eliminatedAt)}: {t.eliminatedReason}</p>}
      <section className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-1 rounded-xl border border-border p-4 text-small">
          <h2 className="font-semibold">Team</h2>
          {/* eslint-disable-next-line @next/next/no-img-element -- small private-storage image served by our own route */}
          {t.logoKey && <img src={`/api/team-logo/${t.id}`} alt={`${t.name} logo`} className="h-16 w-16 rounded-lg object-cover" />}
          <p>Institution: {t.institution?.officialName ?? "—"}{t.institution && t.institution.status !== "VERIFIED" ? ` (${t.institution.status.toLowerCase()})` : ""}</p>
          <p>Created {formatIst(t.createdAt)} · updated {formatIst(t.updatedAt)}</p>
          <p>Manager: {t.manager ? `${t.manager.name} (${t.manager.email})` : "not assigned"}</p>
          <p>Captain: {name(t.captainId) ?? "—"} · Vice-captain: {name(t.viceCaptainId) ?? "—"}</p>
          {t.description && <p>{t.description}</p>}
          {t.squadApprovedAt && <p>Squad approved {formatIst(t.squadApprovedAt)}</p>}
          <div className="flex flex-wrap gap-2 pt-1">
            {can.runner && <UploadButton url={`/api/squads/${t.id}/logo`} label="Logo / photo" accept="image/jpeg,image/png,image/webp" />}
            {can.runner && <InlineAction endpoint={ep} body={{ op: "details", teamId: t.id }} label="Description" done="Saved" fields={[{ name: "description", label: "Team description", type: "textarea" }]} />}
            {(d.role === "INSTITUTION" || can.manage) && <InlineAction endpoint={ep} body={{ op: "manager", teamId: t.id }} label="Assign manager" done="Manager assigned" fields={[{ name: "staffId", label: "Team manager (your institution's team-manager accounts)", type: "select", options: d.managers.map((m) => ({ value: m.id, label: `${m.name} (${m.email})` })) }]} />}
          </div>
        </div>
        <div className="space-y-1 rounded-xl border border-border p-4 text-small lg:col-span-2">
          <h2 className="font-semibold">Squad rules (this tournament and event)</h2>
          {!r.configured && <p className="text-warning-fg">The organiser hasn’t configured squad sizes for this tournament or event, so sizes can’t be checked.</p>}
          <p>Players: {r.min ?? "—"} to {r.max ?? "—"} · Starters: {r.startersExact ?? `${r.minStarters ?? "—"}–${r.maxStarters ?? "—"}`} · Substitutes: up to {r.maxSubstitutes ?? "—"} · Reserves: up to {r.maxReserves ?? "—"} · Match sheet: {r.matchSheetMax ?? "—"}</p>
          <p>Captain {r.captainRequired ? "required" : "optional"} · vice-captain {r.viceCaptainRequired ? "required" : "optional"}{r.positions.length ? ` · positions: ${r.positions.join(", ")}` : ""}{r.mandatoryPositions.length ? ` (must fill: ${r.mandatoryPositions.join(", ")})` : ""}{r.minPerGender ? ` · at least ${r.minPerGender} of each gender` : ""}</p>
          <p>Players {r.sameInstitution ? "from this institution only" : "from any institution allowed by the rules"} · {r.multipleTeamsPerEvent ? "may" : "may not"} play for two teams in one event · replacements: {r.replacementLimit ?? "no limit set"}{r.replacementsAfterLock ? "" : ", none after lock"} · changes after approval: {r.changesAfterApproval === "REOPEN" ? "squad can be reopened (approval again)" : "replacement only"}</p>
          <p>Deadlines: submission {val.deadlines.submission ? formatIst(val.deadlines.submission) : "—"} · captain {val.deadlines.captain ? formatIst(val.deadlines.captain) : "—"} · final roster {val.deadlines.final ? formatIst(val.deadlines.final) : "—"} · replacements {val.deadlines.replacement ? formatIst(val.deadlines.replacement) : "—"} · match-day lineup {val.deadlines.lineup ? `${formatIst(val.deadlines.lineup)} (applied by match operations)` : "—"}</p>
          <p>Squad {t.squadStatus === "LOCKED" ? <strong>locked</strong> : "not locked"}{val.deadlines.final && val.deadlines.final < new Date() ? " · final roster deadline passed" : ""}</p>
          {r.compositionRules && <p>Composition rules: {r.compositionRules}</p>}
        </div>
      </section>

      {t.squadStatus === "CORRECTION_REQUESTED" && t.squadCorrection && <p className="rounded-xl border border-warning-fg/40 p-3"><span className="font-semibold">Correction requested:</span> {t.squadCorrection}{t.squadCorrectionDeadline ? ` (by ${formatIst(t.squadCorrectionDeadline)})` : ""}</p>}

      <section className="space-y-2">
        <h2 className="text-xl font-semibold">Validation summary</h2>
        <ul className="divide-y divide-border rounded-xl border border-border text-small">
          {val.checks.map((c) => <li key={c.key} className="flex flex-wrap items-start justify-between gap-2 p-2"><span><span className="font-semibold">{c.label}:</span> {c.detail}</span><Badge tone={STATE_TONE[c.state]}>{STATE_LABEL[c.state]}</Badge></li>)}
        </ul>
        <p className="text-small">{val.blocking.length ? `Remaining issues: ${val.blocking.length} to fix before submission.` : val.pendingVerification ? `Ready to submit; ${val.pendingVerification} player(s) still awaiting verification before approval.` : "No issues."}</p>
        {can.runner && (
          <div className="flex flex-wrap gap-2">
            {regDraft && <InlineAction endpoint={ep} body={{ op: "submit", teamId: t.id }} label="Submit team and squad" done="Submitted for review" variant="primary" disabled={!val.ready} confirmText="Submit the team registration and the squad for the organiser's review?" />}
            {!regDraft && ["DRAFT", "INCOMPLETE", "READY"].includes(t.squadStatus) && <InlineAction endpoint={ep} body={{ op: "submit-again", teamId: t.id }} label="Submit squad for approval" done="Submitted" variant="primary" disabled={!val.ready} />}
            {t.squadStatus === "CORRECTION_REQUESTED" && <InlineAction endpoint={ep} body={{ op: "resubmit", teamId: t.id }} label="Resubmit squad" done="Resubmitted" variant="primary" fields={[{ name: "response", label: "What did you change?", type: "textarea", required: true }]} />}
            {t.squadStatus === "APPROVED" && r.changesAfterApproval === "REOPEN" && <InlineAction endpoint={ep} body={{ op: "reopen", teamId: t.id }} label="Reopen squad for changes" done="Reopened" variant="ghost" fields={[{ name: "reason", label: "Why does the squad need changing? (it will need approval again)", type: "textarea", required: true }]} />}
          </div>
        )}
      </section>

      {(can.withdraw || can.disqualify) && d.impact && !["WITHDRAWN", "DISQUALIFIED", "CANCELLED", "REJECTED"].includes(t.status) && (
        <section className="space-y-2 rounded-xl border border-border p-4 text-small">
          <h2 className="font-semibold">Withdraw or disqualify</h2>
          <p>Impact: {d.impact.scheduledMatches} scheduled and {d.impact.completedMatches} completed match(es){d.impact.liveMatches ? `, ${d.impact.liveMatches} live (finish it first)` : ""}, {d.impact.placings} placing(s), {d.impact.certificates} certificate(s). The team and its history are kept; fixtures and results are adjusted by the organiser in those modules.</p>
          <div className="flex flex-wrap gap-2">
            {can.withdraw && !["DRAFT", "STARTED"].includes(t.status) && <InlineAction endpoint={ep} body={{ op: "withdraw-team", teamId: t.id }} label="Withdraw team" done="Team withdrawn" variant="ghost" fields={[{ name: "reason", label: "Reason (recorded; the team is told)", type: "textarea", required: true }]} />}
            {can.disqualify && t.status === "APPROVED" && <InlineAction endpoint={ep} body={{ op: "disqualify-team", teamId: t.id }} label="Disqualify team" done="Team disqualified" variant="danger" fields={[{ name: "reason", label: "Reason (recorded; the team is told)", type: "textarea", required: true }]} />}
          </div>
        </section>
      )}

      {can.manage && (
        <section className="space-y-2">
          <h2 className="text-xl font-semibold">Organiser review</h2>
          <div className="flex flex-wrap items-start gap-2">
            {t.squadStatus === "PENDING_REVIEW" && <InlineAction endpoint={ep} body={{ op: "approve", teamId: t.id }} label="Approve squad" done="Squad approved" variant="primary" disabled={!val.approvable} fields={[{ name: "notes", label: "Note (optional)", type: "text" }]} />}
            {t.squadStatus === "PENDING_REVIEW" && !val.approvable && can.override && <InlineAction endpoint={ep} body={{ op: "approve", teamId: t.id, override: true }} label="Approve with override" done="Approved with override" variant="danger" fields={[{ name: "reason", label: `Override reason (rules: ${[...val.blocking.map((b) => b.label), ...(val.pendingVerification ? ["Eligibility verification"] : [])].join(", ")})`, type: "textarea", required: true }]} />}
            {["PENDING_REVIEW", "APPROVED", "REJECTED"].includes(t.squadStatus) && <InlineAction endpoint={ep} body={{ op: "correction", teamId: t.id }} label="Request correction" done="Correction requested" fields={[{ name: "message", label: "What must be corrected (the team sees this)", type: "textarea", required: true }, { name: "deadline", label: "Deadline (optional)", type: "datetime" }]} />}
            {["PENDING_REVIEW", "CORRECTION_REQUESTED"].includes(t.squadStatus) && <InlineAction endpoint={ep} body={{ op: "reject", teamId: t.id }} label="Reject squad" done="Rejected" variant="danger" fields={[{ name: "reason", label: "Reason (required)", type: "textarea", required: true }]} />}
            {t.squadStatus === "APPROVED" && <InlineAction endpoint={ep} body={{ op: "lock", teamId: t.id }} label="Lock squad" done="Locked" confirmText="Lock the squad? After this, only replacements (or an authorised unlock) can change it." />}
            {t.squadStatus === "LOCKED" && can.unlock && <InlineAction endpoint={ep} body={{ op: "unlock", teamId: t.id }} label="Unlock (exception)" done="Unlocked" variant="ghost" fields={[{ name: "reason", label: "Reason for the exception (recorded and audited)", type: "textarea", required: true }]} />}
            <InlineAction endpoint={ep} body={{ op: "comment", teamId: t.id }} label="Add comment" done="Comment added" fields={[{ name: "comment", label: "Review comment (staff)", type: "textarea", required: true }]} />
            {t.squadStatus !== "LOCKED" && members.length > 0 && <InlineAction endpoint={ep} body={{ op: "leader", teamId: t.id, which: "CAPTAIN" }} label="Designate captain" done="Captain designated" fields={[{ name: "studentId", label: "Captain", type: "select", required: true, options: members.map((m) => ({ value: m.studentId, label: m.student.fullName ?? "Player" })) }, { name: "reason", label: "Reason (recorded)", type: "text", required: true }]} />}
            {t.status === "APPROVED" && !t.eliminatedAt && <InlineAction endpoint={ep} body={{ op: "eliminate", teamId: t.id }} label="Mark eliminated" done="Marked eliminated" variant="ghost" fields={[{ name: "reason", label: "How the team went out", type: "text", required: true }]} />}
            <Link className="self-center text-small underline underline-offset-4" href={`/admin/tournaments/${t.tournamentId}/registrations/team/${t.id}`}>Team registration →</Link>
          </div>
        </section>
      )}

      <section className="space-y-2">
        <h2 className="text-xl font-semibold">Squad ({members.length})</h2>
        <div className="overflow-x-auto rounded-xl border border-border">
          <table className="w-full text-small">
            <thead className="bg-surface-2 text-left"><tr><th className="p-2">Player</th><th className="p-2">Place</th><th className="p-2">Position</th><th className="p-2">Shirt</th><th className="p-2">Eligibility</th>{can.edit && <th className="p-2">Actions</th>}</tr></thead>
            <tbody className="divide-y divide-border">
              {members.length === 0 && <tr><td colSpan={6} className="p-3 text-muted">No players yet.</td></tr>}
              {members.map((m) => {
                const c = d.cases.get(m.studentId);
                return (
                  <tr key={m.id}>
                    <td className="p-2"><span className="font-semibold">{m.student.fullName}</span>{t.captainId === m.studentId && <Badge tone="info" className="ml-1">Captain</Badge>}{t.viceCaptainId === m.studentId && <Badge tone="info" className="ml-1">Vice</Badge>}<div className="text-muted">{m.student.sportsId ?? "no Sports ID yet"}</div></td>
                    <td className="p-2">{SQUAD_ROLES[m.squadRole as keyof typeof SQUAD_ROLES] ?? m.squadRole}</td>
                    <td className="p-2">{m.position ?? "—"}</td>
                    <td className="p-2">{m.shirt ?? "—"}</td>
                    <td className="p-2"><Badge tone={c ? ELIGIBILITY_TONE[c.eligibility] ?? "neutral" : "neutral"}>{c ? ELIGIBILITY_LABEL[c.eligibility] : m.student.status === "APPROVED" ? "Profile verified" : "Not verified yet"}</Badge>{can.manage && c && c.eligibility !== "ELIGIBLE" && <div className="text-muted">{(JSON.parse(c.reasons) as string[]).slice(0, 2).join("; ")}</div>}</td>
                    {can.edit && <td className="p-2"><span className="flex flex-wrap gap-1">
                      <InlineAction endpoint={ep} body={{ op: "update", teamId: t.id, studentId: m.studentId }} label="Place" done="Saved" fields={[{ name: "squadRole", label: "Place", type: "select", required: true, options: opts(SQUAD_ROLES) }, ...(r.positions.length ? [{ name: "position", label: "Position", type: "select" as const, options: r.positions.map((p) => ({ value: p, label: p })) }] : [{ name: "position", label: "Position (optional)", type: "text" as const }]), { name: "shirt", label: "Shirt number", type: "number" }]} />
                      {t.captainId !== m.studentId && <InlineAction endpoint={ep} body={{ op: "leader", teamId: t.id, which: "CAPTAIN", studentId: m.studentId }} label="Captain" done="Captain set" variant="ghost" />}
                      {t.viceCaptainId !== m.studentId && t.captainId !== m.studentId && <InlineAction endpoint={ep} body={{ op: "leader", teamId: t.id, which: "VICE", studentId: m.studentId }} label="Vice" done="Vice-captain set" variant="ghost" />}
                      <InlineAction endpoint={ep} body={{ op: "remove", teamId: t.id, studentId: m.studentId }} label="Remove" done="Removed" variant="ghost" confirmText={`Remove ${m.student.fullName} from the squad?`} />
                    </span></td>}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <section className="grid gap-3 text-small sm:grid-cols-2 lg:grid-cols-4">
        {([["Starting lineup", ["STARTER"]], ["Substitutes & bench", ["SUBSTITUTE", "BENCH"]], ["Reserves", ["RESERVE"]], ["Not placed yet", ["SQUAD"]]] as const).map(([title, roles]) => (
          <div key={title} className="rounded-xl border border-border p-3"><h3 className="font-semibold">{title}</h3><ul className="mt-1">{members.filter((m) => (roles as readonly string[]).includes(m.squadRole)).map((m) => <li key={m.id}>{m.shirt != null ? `${m.shirt} · ` : ""}{m.student.fullName}{m.position ? ` (${m.position})` : ""}</li>)}{!members.some((m) => (roles as readonly string[]).includes(m.squadRole)) && <li className="text-muted">—</li>}</ul></div>
        ))}
      </section>

      <section className="space-y-2">
        <h2 className="text-xl font-semibold">Team documents</h2>
        <p className="text-small text-muted">Documents this tournament asks each team for (declarations, authorisations, consents…). Files are private: only the team, its institution and the tournament’s reviewers can open them; earlier versions are kept.</p>
        <DocumentList kind="team" id={t.id} lines={d.docs.map((x) => ({ ...x, doc: x.doc && { id: x.doc.id, originalName: x.doc.originalName, status: x.doc.status, reviewNote: x.doc.reviewNote } }))} uploadable={can.runner ? "all" : null} />
      </section>

      {can.edit && candidates && (
        <section className="space-y-2">
          <h2 className="text-xl font-semibold">Add players</h2>
          <p className="text-small text-muted">Only registered athletes can be added. Anyone who can’t be added shows why.</p>
          <ul className="divide-y divide-border rounded-xl border border-border text-small">
            {candidates.length === 0 && <li className="p-3 text-muted">No registered athletes of this institution yet.</li>}
            {candidates.map((c) => (
              <li key={c.id} className="flex flex-wrap items-start justify-between gap-2 p-2">
                <div><span className="font-semibold">{c.name}</span> <span className="text-muted">· {c.sportsId ?? "no Sports ID"} · {c.gender?.toLowerCase() ?? "—"} · profile {c.profile.toLowerCase()}{c.eligibility ? ` · ${ELIGIBILITY_LABEL[c.eligibility]}` : ""}{c.registrations.length ? ` · ${c.registrations.join(", ")}` : ""}{c.inTeam ? ` · in ${c.inTeam}` : ""}</span>
                  {c.blocking.map((b) => <p key={b} className="text-danger-fg">✗ {b}</p>)}{c.warnings.map((w) => <p key={w} className="text-warning-fg">! {w}</p>)}</div>
                {!c.blocking.length && <InlineAction endpoint={ep} body={{ op: "add", teamId: t.id, studentId: c.id }} label="Add" done="Player added" fields={[{ name: "squadRole", label: "Place", type: "select", options: opts(SQUAD_ROLES) }, ...(r.positions.length ? [{ name: "position", label: "Position", type: "select" as const, options: r.positions.map((p) => ({ value: p, label: p })) }] : [])]} />}
              </li>
            ))}
          </ul>
        </section>
      )}

      {(["APPROVED", "LOCKED"].includes(t.squadStatus) || d.replacements.length > 0) && (
        <section className="space-y-2">
          <h2 className="text-xl font-semibold">Replacements</h2>
          {can.runner && ["APPROVED", "LOCKED"].includes(t.squadStatus) && <InlineAction endpoint={ep} body={{ op: "replace", teamId: t.id }} label="Request a replacement" done="Replacement requested" fields={[
            { name: "outStudentId", label: "Player to replace", type: "select", required: true, options: members.map((m) => ({ value: m.studentId, label: m.student.fullName ?? "Player" })) },
            { name: "inStudentId", label: "Replacement (eligible registered athletes only)", type: "select", required: true, options: selectable.map((c) => ({ value: c.id, label: `${c.name}${c.warnings.length ? " (verification pending)" : ""}` })) },
            { name: "reasonCategory", label: "Reason", type: "select", required: true, options: opts(REPLACEMENT_REASONS) },
            { name: "reason", label: "Details", type: "textarea", required: true },
          ]} />}
          <ul className="divide-y divide-border rounded-xl border border-border text-small">
            {d.replacements.length === 0 && <li className="p-3 text-muted">No replacement requests.</li>}
            {d.replacements.map((x) => (
              <li key={x.id} className="space-y-1 p-3">
                <p><span className="font-semibold">{x.outName} → {x.inName}</span> · {REPLACEMENT_REASONS[x.reasonCategory as keyof typeof REPLACEMENT_REASONS] ?? x.reasonCategory} · <Badge tone={x.status === "APPROVED" ? "success" : x.status === "REJECTED" ? "danger" : "info"}>{REPLACEMENT_LABEL[x.status] ?? x.status}</Badge> · requested by {x.requestedBy} {formatIst(x.createdAt)}</p>
                <p className="whitespace-pre-line">{x.reason}</p>
                {x.infoRequest && <p className="text-warning-fg">Organiser asks: {x.infoRequest}</p>}
                {x.decisionNote && <p>Decision{x.decidedAt ? ` ${formatIst(x.decidedAt)}` : ""}: {x.decisionNote}</p>}
                {x.documentId && <a className="underline" href={`/api/registration-docs/${x.documentId}`} target="_blank" rel="noreferrer">Supporting document</a>}
                <span className="flex flex-wrap gap-2">
                  {can.runner && ["SUBMITTED", "PENDING_REVIEW", "PENDING", "CORRECTION_REQUESTED"].includes(x.status) && <UploadButton url={`/api/squads/replacements/${x.id}/document`} label="Supporting document" />}
                  {can.runner && x.status === "CORRECTION_REQUESTED" && <InlineAction endpoint={ep} body={{ op: "replace-respond", requestId: x.id }} label="Answer" done="Sent" fields={[{ name: "response", label: "Your answer", type: "textarea", required: true }]} />}
                  {can.runner && openRepl.includes(x) && <InlineAction endpoint={ep} body={{ op: "replace-withdraw", requestId: x.id }} label="Withdraw request" done="Withdrawn" variant="ghost" />}
                  {can.manage && ["SUBMITTED", "PENDING_REVIEW", "PENDING"].includes(x.status) && <>
                    <InlineAction endpoint={ep} body={{ op: "decide-replacement", requestId: x.id, decision: "APPROVED" }} label="Approve" done="Replacement approved" variant="primary" fields={[{ name: "note", label: "Why it is approved (recorded)", type: "text" }]} />
                    <InlineAction endpoint={ep} body={{ op: "decide-replacement", requestId: x.id, decision: "CORRECTION_REQUESTED" }} label="Ask for information" done="Sent" fields={[{ name: "note", label: "What is needed", type: "textarea", required: true }]} />
                    <InlineAction endpoint={ep} body={{ op: "decide-replacement", requestId: x.id, decision: "REJECTED" }} label="Reject" done="Rejected" variant="danger" fields={[{ name: "note", label: "Reason", type: "textarea", required: true }]} />
                  </>}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-2">
          <h2 className="text-xl font-semibold">Squad versions</h2>
          <ul className="divide-y divide-border rounded-xl border border-border text-small">
            {versions.length === 0 && <li className="p-3 text-muted">No version yet: one is saved at each submission, approval, lock and approved change.</li>}
            {versions.map((v, i) => (
              <li key={v.id} className="p-2"><details><summary>v{v.version} · {v.kind.toLowerCase()} · {formatIst(v.createdAt)} · {v.createdByName}{i === versions.length - 1 ? " (original)" : ""}{i === 0 ? " (latest)" : ""} — {diff(versions[i + 1]?.snap ?? null, v.snap).join(", ")}</summary>
                {v.note && <p className="mt-1">{v.note}</p>}
                <ul className="mt-1 ml-4 list-disc">{v.snap.players.map((p) => <li key={p.studentId}>{p.name}{p.sportsId ? ` (${p.sportsId})` : ""} — {SQUAD_ROLES[p.squadRole as keyof typeof SQUAD_ROLES] ?? p.squadRole}{p.position ? `, ${p.position}` : ""}{v.snap.captainId === p.studentId ? ", captain" : ""}{v.snap.viceCaptainId === p.studentId ? ", vice-captain" : ""}</li>)}</ul></details></li>
            ))}
          </ul>
        </div>
        <div className="space-y-2">
          <h2 className="text-xl font-semibold">Approval history</h2>
          <ul className="mb-3 divide-y divide-border rounded-xl border border-border text-small">
            {d.events.filter((e) => ["STATUS", "OVERRIDE", "REVIEW_NEEDED", "REVIEWED", "TEAM_WITHDRAWN", "TEAM_DISQUALIFIED", "TEAM_ELIMINATED"].includes(e.action)).map((e) => <li key={e.id} className="p-2">{formatIst(e.createdAt)} · {e.actorName} · {e.action === "STATUS" ? `${e.fromValue ? SQUAD_LABEL[e.fromValue] ?? e.fromValue : "—"} → ${e.toValue ? SQUAD_LABEL[e.toValue] ?? e.toValue : "—"}` : e.action.toLowerCase().replace(/_/g, " ")}{e.reason ? ` — ${e.reason}` : ""}</li>)}
          </ul>
          <h2 className="text-xl font-semibold">Activity history</h2>
          <ul className="divide-y divide-border rounded-xl border border-border text-small">
            {d.events.map((e) => <li key={e.id} className="p-2">{formatIst(e.createdAt)} · {e.actorName} · {e.action.toLowerCase().replace(/_/g, " ")}{e.fromValue || e.toValue ? ` (${e.fromValue ? SQUAD_LABEL[e.fromValue] ?? e.fromValue : "—"} → ${e.toValue ? SQUAD_LABEL[e.toValue] ?? e.toValue : "—"})` : ""}{e.reason ? ` — ${e.reason}` : ""}</li>)}
          </ul>
        </div>
      </section>
    </div>
  );
}

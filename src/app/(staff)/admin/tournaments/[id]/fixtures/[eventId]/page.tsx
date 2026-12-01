import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireTournamentPage } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { can } from "@/lib/permissions";
import { matchesFor, standings } from "@/lib/competition";
import { DRAW_METHODS, DRAW_METHOD_LABEL, DRAW_STATUS_LABEL, FORMAT_CATALOGUE, drawReadiness, drawsOf, formatOptionsOf, unresolvedTies, validateFormat } from "@/lib/draws";
import { FS_TONE, fixtureRows } from "@/lib/fixture-views";
import { formatIst } from "@/lib/tournaments";
import { isPublishable } from "@/lib/result-status";
import { InlineAction } from "@/components/registrations/panels";
import { SectionForm, type SField } from "@/components/tournaments/settings-panels";
import { Alert, Badge } from "@/components/ui/badge";
import { Card, CardBody, CardHeader, PageHeader } from "@/components/ui/card";
import { BracketView, type BracketMatch } from "@/components/competition/bracket-view";
import { StandingsTable } from "@/components/competition/standings-table";

export const metadata: Metadata = { title: "Event fixtures" };
export const dynamic = "force-dynamic";

export default async function EventFixtures({ params }: { params: Promise<{ id: string; eventId: string }> }) {
  const { id, eventId } = await params;
  const me = await requireTournamentPage("fixtures.view", id, `/admin/tournaments/${id}/fixtures/${eventId}`);
  const ev = await prisma.event.findUnique({ where: { id: eventId }, include: { sport: true, tournament: { select: { name: true } } } });
  if (!ev || ev.tournamentId !== id) notFound();
  const scope = { tournamentId: id };
  const [canManage, canApprove, canPublish, canOverride, canSchedule] = await Promise.all(["fixtures.manage", "fixtures.approve", "fixtures.publish", "fixtures.override", "schedule.manage"].map((p) => can(me, p as never, scope)));
  const [readiness, draws, rows, matches, heats, courts, lastAuto, ties] = await Promise.all([
    drawReadiness(eventId), drawsOf(eventId), fixtureRows(id, { eventId }, { kind: "STAFF_ALL" }), matchesFor(eventId),
    prisma.heat.findMany({ where: { eventId }, include: { lanes: { orderBy: { lane: "asc" } } }, orderBy: [{ division: "asc" }, { round: "asc" }, { number: "asc" }] }),
    prisma.court.findMany({ where: { active: true, venue: { active: true } }, include: { venue: true }, orderBy: [{ venue: { name: "asc" } }, { name: "asc" }] }),
    prisma.auditLog.findFirst({ where: { action: "FIXTURES_AUTO_SCHEDULED", entityId: eventId }, orderBy: { createdAt: "desc" } }),
    unresolvedTies(eventId),
  ]);
  const fo = formatOptionsOf(ev.formatOptions);
  const current = draws.find((d) => d.status !== "SUPERSEDED") ?? null;
  const history = draws.filter((d) => d.status === "SUPERSEDED");
  const ep = `/api/admin/tournaments/${id}/fixtures`;
  const base = { eventId };
  const perDiv = new Map<string, number>();
  for (const e of readiness.ready) perDiv.set(e.division ?? "", (perDiv.get(e.division ?? "") ?? 0) + 1);
  const problems = validateFormat(ev, [...perDiv.values()]);
  const played = rows.some((r) => ["IN_PROGRESS", "COMPLETED"].includes(r.fixtureStatus) || (r.status === "WALKOVER" && !r.bye));
  const groupNames = [...new Set((current?.entrants ?? []).map((e) => e.group).filter((g): g is string => !!g))].sort();
  const ph = new Map(rows.map((r) => [r.id, r]));
  const bracketOf = (pred: (m: (typeof matches)[number]) => boolean) => matches.filter(pred).map((m): BracketMatch => {
    const r = ph.get(m.id);
    return { id: m.id, round: m.round, roundLabel: m.roundLabel, slot: m.slot + (m.bracket === "THIRD_PLACE" ? 100 : 0), bracket: m.bracket, home: r?.homeKnown ? r.home : (r && !m.bye ? r.home : null), away: r?.awayKnown ? r.away : (r && !m.bye ? r.away : null), homeScore: m.homeScore, awayScore: m.awayScore, winner: m.winner, bye: m.bye, status: m.status, publishable: isPublishable(m.resultStatus) };
  });
  const divisions = [...new Set(matches.map((m) => m.division ?? null))];
  const groupStageDone = ev.format === "GROUPS_KNOCKOUT" && matches.some((m) => m.group) && !matches.some((m) => !m.group);
  const entrantOptions = readiness.ready.map((e) => ({ value: e.key, label: `${e.name}${e.division ? ` (${e.division})` : ""}` }));
  const autoAfter = lastAuto?.after ? (JSON.parse(lastAuto.after) as { scheduled: number; failed: string[] }) : null;

  const formatFields: SField[] = [
    ...(["LEAGUE", "GROUPS_KNOCKOUT"].includes(ev.format ?? "") ? [{ name: "encounters", label: "Times each pair meets (1 = single, 2 = home and away)", type: "number" as const }] : []),
    ...(["KNOCKOUT", "GROUPS_KNOCKOUT"].includes(ev.format ?? "") ? [{ name: "thirdPlaceMatch", label: "Third-place match", type: "checkbox" as const }] : []),
    ...(ev.format === "GROUPS_KNOCKOUT" ? [
      { name: "bestThirdPlaces", label: `Best ${(ev.qualifiersPerGroup ?? 2) + 1}th-placed qualifiers across groups (0 = none)`, type: "number" as const },
      { name: "allowUnequalGroups", label: "Allow groups of different sizes", type: "checkbox" as const },
      { name: "groupNames", label: `Group names, comma-separated (${ev.groupCount ?? "?"} names; empty = A, B, C…)`, type: "text" as const },
    ] : []),
    ...(ev.format && ev.format !== "RACE" ? [
      { name: "separateInstitutions", label: "Keep entrants of one institution apart where the draw can", type: "checkbox" as const },
      { name: "roundNames", label: "Custom round names (e.g. Final = Grand Final; Matchday 1 = Opening day)", type: "text" as const },
    ] : []),
    ...(ev.format === "RACE" ? [{ name: "laneCount", label: "Lanes per heat", type: "number" as const, required: true }] : []),
  ];

  return (
    <div className="space-y-6">
      <p className="flex flex-wrap gap-4 text-small"><Link href={`/admin/tournaments/${id}/fixtures`} className="underline underline-offset-4">← All fixtures</Link><Link href={`/admin/competition/${eventId}`} className="underline underline-offset-4">Match management (schedule one match, postpone, officials, results) →</Link></p>
      <PageHeader title={`${ev.sport.name} · ${ev.name}`} description={`${ev.tournament?.name ?? ""} · ${ev.sport.isTeam ? "Team event" : "Individual event"} · ${ev.gender.toLowerCase()}`} />

      <Card>
        <CardHeader title="1. Format" description="The main format, points and tie-breakers are set on the match management page. Options below apply to the next draw." />
        <CardBody className="space-y-4">
          <ul className="grid gap-2 text-small sm:grid-cols-2">
            {FORMAT_CATALOGUE.map((f) => (
              <li key={f.code} className={`rounded-lg border p-2 ${ev.format === f.code ? "border-fg" : "border-border"} ${f.available ? "" : "opacity-60"}`}>
                <p className="font-semibold">{f.label} {ev.format === f.code && <Badge tone="info">This event</Badge>} {!f.available && <Badge>Unavailable</Badge>}</p>
                {f.supports.length > 0 && <p className="text-muted">{f.supports.join(" · ")}</p>}
                {"limits" in f && f.limits && <p className="text-muted">{f.limits}</p>}
              </li>
            ))}
          </ul>
          <p className="text-small">Seeding default: <strong>{ev.seeding.toLowerCase()}</strong>{ev.format === "GROUPS_KNOCKOUT" ? ` · ${ev.groupCount ?? "?"} groups, top ${ev.qualifiersPerGroup ?? 2} qualify` : ""}{ev.format === "SWISS" ? ` · ${ev.swissRounds ?? "?"} rounds` : ""} · points {ev.pointsWin}/{ev.pointsDraw} · tie-breakers {ev.tieBreakers ?? "points, difference, scored, head-to-head, wins"} · rest between matches {ev.breakMinutes ?? 0} min</p>
          {canManage && formatFields.length > 0 && <SectionForm endpoint={ep} body={{ op: "format-options", ...base }} submitLabel="Save options" fields={formatFields.map((f) => ({ ...f, name: `options.${f.name}` }))} initial={{
            "options.encounters": fo.encounters ? String(fo.encounters) : "", "options.thirdPlaceMatch": !!fo.thirdPlaceMatch, "options.bestThirdPlaces": fo.bestThirdPlaces ? String(fo.bestThirdPlaces) : "",
            "options.allowUnequalGroups": !!fo.allowUnequalGroups, "options.groupNames": fo.groupNames?.join(", ") ?? "", "options.separateInstitutions": !!fo.separateInstitutions,
            "options.roundNames": fo.roundNames ? Object.entries(fo.roundNames).map(([k, v]) => `${k} = ${v}`).join("; ") : "", "options.laneCount": fo.laneCount ? String(fo.laneCount) : "",
          }} disabled={played ? "Matches have been played" : null} />}
          {problems.length > 0 && <Alert tone="warning" title="Not ready to draw"><ul className="list-disc pl-5">{problems.map((p, i) => <li key={i}>{p.text}</li>)}</ul></Alert>}
        </CardBody>
      </Card>

      <Card>
        <CardHeader title={`2. Readiness: ${readiness.ready.length} ready, ${readiness.excluded.length} not ready`} description={ev.sport.isTeam ? "Teams need: registration approved, squad approved or locked, enough eligible players, not withdrawn, disqualified or flagged for review." : "Athletes need: entry approved, eligible after verification, a category where the sport needs one, not withdrawn."} />
        <CardBody className="space-y-4">
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full text-small">
              <thead className="bg-surface-2 text-left"><tr><th className="p-2">Ready entrant</th><th className="p-2">Institution</th><th className="p-2">Seed</th><th className="p-2"></th></tr></thead>
              <tbody className="divide-y divide-border">
                {readiness.ready.length === 0 && <tr><td colSpan={4} className="p-3 text-muted">Nobody is ready yet.</td></tr>}
                {readiness.ready.map((e) => (
                  <tr key={e.key}>
                    <td className="p-2 font-semibold">{e.name}{e.division ? <span className="text-muted"> · {e.division}</span> : null}{e.overridden && <div className="font-normal text-warning-fg">Admitted by override: {e.overrideReason}</div>}</td>
                    <td className="p-2">{e.institution}</td>
                    <td className="p-2">{e.seed ?? <span className="text-muted">unseeded</span>}</td>
                    <td className="p-2">{canManage && <InlineAction endpoint={ep} body={{ op: "seed", ...base, entrantKey: e.key }} label="Set seed" done="Seed saved (applies to the next draw)" variant="ghost" fields={[{ name: "seed", label: "Seed (empty = unseeded)", type: "number" }]} />}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-small text-muted">Seeds are set only by organisers; nothing is ranked automatically. Every seed change is in the audit record with who changed it.</p>
          {readiness.excluded.length > 0 && (
            <div className="overflow-x-auto rounded-xl border border-border">
              <table className="w-full text-small">
                <thead className="bg-surface-2 text-left"><tr><th className="p-2">Not ready</th><th className="p-2">Why</th><th className="p-2"></th></tr></thead>
                <tbody className="divide-y divide-border">
                  {readiness.excluded.map((e) => (
                    <tr key={e.key}>
                      <td className="p-2 font-semibold">{e.name}<div className="font-normal text-muted">{e.institution}</div></td>
                      <td className="p-2"><ul>{e.problems.map((p, i) => <li key={i}>{p.text}{p.hard ? " (can't be overridden)" : ""}</li>)}</ul></td>
                      <td className="p-2">{canOverride && !e.problems.some((p) => p.hard) && <InlineAction endpoint={ep} body={{ op: "override", ...base, entrantKey: e.key }} label="Override…" done="Override recorded" variant="ghost" fields={[{ name: "reason", label: "Reason (kept in the audit record)", type: "textarea", required: true }]} />}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {readiness.overrides.length > 0 && (
            <ul className="space-y-1 text-small">{readiness.overrides.map((o) => <li key={o.id} className="flex flex-wrap items-center gap-2">Override for <code>{o.entrantKey}</code> by {o.createdByName} ({formatIst(o.createdAt)}): {o.reason} {canOverride && <InlineAction endpoint={ep} body={{ op: "override-revoke", ...base, overrideId: o.id }} label="Revoke" done="Override revoked" variant="ghost" fields={[{ name: "reason", label: "Reason", type: "text", required: true }]} />}</li>)}</ul>
          )}
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="3. Draw" description="Each draw is a version: drafts can be adjusted; a tournament administrator approves and locks; publishing makes the fixtures visible. Redrawing keeps the old version." />
        <CardBody className="space-y-4">
          {current ? (
            <div className="space-y-3">
              <p className="flex flex-wrap items-center gap-2"><Badge tone={current.status === "PUBLISHED" ? "success" : current.status === "DRAFT" ? "neutral" : "info"}>Version {current.version} · {DRAW_STATUS_LABEL[current.status]}</Badge><span className="text-small">{DRAW_METHOD_LABEL[current.method]} · random seed <code>{current.rngSeed ?? "not recorded"}</code></span></p>
              <p className="text-small text-muted">Made by {current.createdByName} on {formatIst(current.createdAt)}{current.reason ? ` — ${current.reason}` : ""}{current.approvedAt ? ` · approved ${formatIst(current.approvedAt)}` : ""}{current.lockedAt ? ` · locked ${formatIst(current.lockedAt)}` : ""}{current.publishedAt ? ` · published ${formatIst(current.publishedAt)}` : ""}</p>
              {current.notes.length > 0 && <Alert tone="info" title="Draw notes"><ul className="list-disc pl-5">{current.notes.map((n, i) => <li key={i}>{n}</li>)}</ul></Alert>}
              {current.excluded.length > 0 && <p className="text-small text-muted">Left out of this draw: {current.excluded.map((e) => `${e.name} (${e.problems.map((p) => p.text).join("; ")})`).join(", ")}</p>}
              <div className="overflow-x-auto rounded-xl border border-border">
                <table className="w-full text-small">
                  <thead className="bg-surface-2 text-left"><tr><th className="p-2">Draw position</th><th className="p-2">Entrant</th><th className="p-2">Seed</th>{groupNames.length > 0 && <th className="p-2">Group</th>}<th className="p-2"></th></tr></thead>
                  <tbody className="divide-y divide-border">
                    {current.entrants.map((e) => (
                      <tr key={e.key}>
                        <td className="p-2 font-mono">{e.position}{e.division ? <span className="text-muted"> ({e.division})</span> : null}</td>
                        <td className="p-2 font-semibold">{e.name}<div className="font-normal text-muted">{e.institution}</div></td>
                        <td className="p-2">{e.seed ?? "—"}</td>
                        {groupNames.length > 0 && <td className="p-2">{e.group}</td>}
                        <td className="p-2">{canManage && ["DRAFT", "APPROVED"].includes(current.status) && !played && (groupNames.length > 0
                          ? <InlineAction endpoint={ep} body={{ op: "draw-move", ...base, drawId: current.id, entrantKey: e.key }} label="Move group" done="Moved; fixtures rebuilt" variant="ghost" fields={[{ name: "group", label: "To group", type: "select", required: true, options: groupNames.filter((g) => g !== e.group).map((g) => ({ value: g, label: `Group ${g}` })) }, { name: "reason", label: "Reason", type: "text" }]} />
                          : ev.format !== "RACE" && ev.format !== "LEAGUE" ? <InlineAction endpoint={ep} body={{ op: "draw-position", ...base, drawId: current.id, entrantKey: e.key }} label="Move position" done="Order changed; fixtures rebuilt" variant="ghost" fields={[{ name: "position", label: "New draw position", type: "number", required: true }, { name: "reason", label: "Reason", type: "text" }]} /> : null)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="flex flex-wrap gap-2">
                {canApprove && current.status === "DRAFT" && <InlineAction endpoint={ep} body={{ op: "draw-approve", ...base, drawId: current.id }} label="Approve draw" done="Draw approved" variant="primary" />}
                {canApprove && current.status === "APPROVED" && <InlineAction endpoint={ep} body={{ op: "draw-lock", ...base, drawId: current.id }} label="Lock draw" done="Draw locked" confirmText="Lock the draw? It can't be changed or redrawn until a tournament administrator unlocks it." />}
                {canApprove && current.status === "LOCKED" && <InlineAction endpoint={ep} body={{ op: "draw-unlock", ...base, drawId: current.id }} label="Unlock…" done="Draw unlocked" fields={[{ name: "reason", label: "Why unlock?", type: "textarea", required: true }]} />}
                {canPublish && ["APPROVED", "LOCKED"].includes(current.status) && <InlineAction endpoint={ep} body={{ op: "draw-publish", ...base, drawId: current.id }} label="Publish fixtures" done="Published; teams and athletes told" variant="primary" confirmText="Publish this draw? Its fixtures become visible to the public, teams and athletes, and they are notified." />}
                {canPublish && current.status === "PUBLISHED" && rows.some((r) => !r.published) && <InlineAction endpoint={ep} body={{ op: "draw-publish", ...base, drawId: current.id }} label={`Publish ${rows.filter((r) => !r.published).length} new fixture(s)`} done="Published" variant="primary" />}
                {current.status === "DRAFT" && !canApprove && <p className="text-small text-muted">Waiting for a tournament administrator to approve.</p>}
              </div>
            </div>
          ) : <p className="text-muted">No draw yet.</p>}
          {canManage && !played && current?.status !== "LOCKED" && (current?.status !== "PUBLISHED" || canApprove) && (
            <InlineAction endpoint={ep} body={{ op: "draw-create", ...base }} label={current ? "Redraw…" : "Make the draw…"} done="Draft draw made" variant={current ? "outline" : "primary"} fields={[
              { name: "method", label: "Method", type: "select", required: true, options: DRAW_METHODS.map((m) => ({ value: m, label: DRAW_METHOD_LABEL[m] })) },
              { name: "rngSeed", label: "Random seed (optional: enter an earlier seed to reproduce that draw)", type: "text" },
              { name: "reason", label: current?.status === "PUBLISHED" ? "Why replace the published draw? (teams are told)" : "Reason / note", type: "textarea", required: current?.status === "PUBLISHED" },
            ]} />
          )}
          {played && <p className="text-small text-muted">Matches have been played, so the draw can&apos;t be redone. Change individual fixtures below.</p>}
          {history.length > 0 && (
            <details className="rounded-xl border border-border p-3 text-small"><summary className="font-semibold">Earlier versions ({history.length})</summary>
              <ul className="mt-2 space-y-2">{history.map((d) => <li key={d.id}><strong>v{d.version}</strong> · {DRAW_METHOD_LABEL[d.method]} · seed <code>{d.rngSeed ?? "—"}</code> · by {d.createdByName} {formatIst(d.createdAt)}{d.publishedAt ? ` · was published ${formatIst(d.publishedAt)}` : ""} · replaced {formatIst(d.supersededAt)}{d.reason ? ` — ${d.reason}` : ""}<div className="text-muted">{d.entrants.length} entrants; {(d.fixtures ?? []).length} fixtures kept on record</div></li>)}</ul>
            </details>
          )}
        </CardBody>
      </Card>

      {(matches.length > 0 || heats.length > 0) && (
        <Card>
          <CardHeader title="4. Bracket, groups and heats" description="Names in italics wait for an earlier match (“Winner of Match 4”)." />
          <CardBody className="space-y-6">
            {divisions.map((d) => (
              <div key={d ?? "all"} className="space-y-4">
                {d && <h3 className="font-semibold">{d}</h3>}
                {[...new Set(matches.filter((m) => (m.division ?? null) === d && m.group).map((m) => m.group as string))].sort().map((g) => (
                  <StandingsTable key={g} caption={`Group ${g}`} rows={standings(matches.filter((m) => m.group === g && (m.division ?? null) === d), ev.pointsWin, ev.pointsDraw, ev.tieBreakers?.split(","))} />
                ))}
                {ev.format === "LEAGUE" && <StandingsTable caption="League table" rows={standings(matches.filter((m) => (m.division ?? null) === d), ev.pointsWin, ev.pointsDraw, ev.tieBreakers?.split(","))} />}
                {ev.format !== "LEAGUE" && ev.format !== "SWISS" && <BracketView title={ev.format === "DOUBLE_ELIMINATION" ? "Winners' bracket" : "Knockout"} matches={bracketOf((m) => (m.division ?? null) === d && !m.group && (m.bracket === "MAIN" || m.bracket === "THIRD_PLACE" || m.bracket === "WINNERS" || !m.bracket))} />}
                {ev.format === "DOUBLE_ELIMINATION" && <BracketView title="Losers' bracket and grand final" matches={bracketOf((m) => (m.division ?? null) === d && (m.bracket === "LOSERS" || m.bracket === "FINAL"))} />}
              </div>
            ))}
            {heats.length > 0 && (
              <div className="grid gap-3 sm:grid-cols-2">
                {heats.map((h) => (
                  <div key={h.id} className="rounded-xl border border-border p-3 text-small">
                    <p className="font-semibold">{h.roundLabel} · Heat {h.number} {h.publishedAt ? <Badge tone="success">Published</Badge> : <Badge>Not published</Badge>}</p>
                    <p className="text-muted">{h.scheduledAt ? formatIst(h.scheduledAt) : "No time yet"}{h.courtId ? ` · ${courts.find((c) => c.id === h.courtId)?.name ?? ""}` : ""}</p>
                    <ol className="mt-1">{h.lanes.map((l) => <li key={l.id}>Lane {l.lane}: {l.name}</li>)}</ol>
                    {canSchedule && <InlineAction endpoint={ep} body={{ op: "heat-schedule", ...base, heatId: h.id }} label="Set time and place" done="Heat scheduled" variant="ghost" fields={[{ name: "scheduledAt", label: "Start (IST)", type: "datetime" }, { name: "courtId", label: "Track / pool / court", type: "select", options: courts.map((c) => ({ value: c.id, label: `${c.venue.name} · ${c.name}` })) }]} />}
                  </div>
                ))}
              </div>
            )}
            {canManage && groupStageDone && (
              <div className="space-y-2">
                {ties.length > 0 && <Alert tone="warning" title="Ties the tie-breakers can't separate">These need your decision before the knockout can be made.<ul className="list-disc pl-5">{ties.map((t) => <li key={t.id}>{t.text}</li>)}</ul></Alert>}
                <InlineAction endpoint={ep} body={{ op: "knockout-stage", ...base }} label="Make the knockout stage from the group tables" done="Knockout stage created (unpublished)" variant="primary" fields={ties.length ? [
                  ...ties.map((t, i) => ({ name: `firsts.t${i}`, label: `${t.text} Who goes ahead?`, type: "select" as const, required: true, options: t.entrants.map((e) => ({ value: e.key, label: e.name })) })),
                  { name: "reason", label: "Reason for the decision (e.g. drawing of lots, competition rule)", type: "textarea" as const, required: true },
                ] : undefined} />
              </div>
            )}
            {canManage && ev.format === "SWISS" && matches.length > 0 && <InlineAction endpoint={ep} body={{ op: "swiss-next", ...base }} label="Pair the next Swiss round" done="Next round paired (unpublished)" />}
          </CardBody>
        </Card>
      )}

      {canSchedule && rows.length > 0 && (
        <Card>
          <CardHeader title="5. Scheduling" description="Automatic scheduling places unscheduled fixtures in the earliest slots that break no rule, and says why anything couldn't be placed. You can change any fixture afterwards on the match management page." />
          <CardBody className="space-y-3">
            <InlineAction endpoint={ep} body={{ op: "auto-schedule", ...base }} label="Schedule automatically…" done="Scheduling finished: see the report below" fields={[
              { name: "courtIds", label: "Courts to use", type: "multi", required: true, options: courts.map((c) => ({ value: c.id, label: `${c.venue.name} · ${c.name}` })) },
              { name: "from", label: "From (IST)", type: "datetime", required: true },
              { name: "to", label: "Until (IST; empty = two weeks)", type: "datetime" },
              { name: "dayStart", label: "Daily start (HH:MM)", type: "text", required: true },
              { name: "dayEnd", label: "Daily end (HH:MM)", type: "text", required: true },
              { name: "gapMinutes", label: "Changeover between matches on a court (minutes)", type: "number", required: true },
            ]} />
            {courts.length === 0 && <p className="text-small text-warning-fg">No open courts. Add venues and courts first.</p>}
            {lastAuto && autoAfter && (
              <Alert tone={autoAfter.failed.length ? "warning" : "success"} title={`Last automatic scheduling (${formatIst(lastAuto.createdAt)}, ${lastAuto.actorName}): ${autoAfter.scheduled} placed, ${autoAfter.failed.length} not placed`}>
                {autoAfter.failed.length > 0 && <ul className="list-disc pl-5">{autoAfter.failed.slice(0, 20).map((f, i) => <li key={i}>{f}</li>)}</ul>}
              </Alert>
            )}
          </CardBody>
        </Card>
      )}

      <Card>
        <CardHeader title="6. Fixtures" description="Every fixture of this event with its status. Changes after publication are recorded and the teams or athletes involved are told." />
        <CardBody>
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full text-small">
              <thead className="bg-surface-2 text-left"><tr><th className="p-2">#</th><th className="p-2">Round</th><th className="p-2">Fixture</th><th className="p-2">When / where</th><th className="p-2">Status</th><th className="p-2"></th></tr></thead>
              <tbody className="divide-y divide-border">
                {rows.length === 0 && <tr><td colSpan={6} className="p-3 text-muted">No fixtures yet.</td></tr>}
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td className="p-2 font-mono">{r.bye ? r.number : <Link className="underline" href={`/admin/matches/${r.id}`}>{r.number}</Link>}</td>
                    <td className="p-2">{r.round}{r.group ? <div className="text-muted">Group {r.group}</div> : null}</td>
                    <td className="p-2"><span className={r.homeKnown ? "font-semibold" : "italic text-muted"}>{r.home}</span> v <span className={r.awayKnown ? "font-semibold" : "italic text-muted"}>{r.away}</span>{r.notes && <div className="text-muted">Note: {r.notes}</div>}</td>
                    <td className="p-2">{r.scheduledAt ? r.when : <span className="text-muted">Not scheduled</span>}{r.venue && <div className="text-muted">{r.venue}{r.court ? ` · ${r.court}` : ""}</div>}</td>
                    <td className="p-2"><Badge tone={FS_TONE[r.fixtureStatus]}>{r.fixtureLabel}</Badge>{r.statusReason && !r.bye && <div className="text-muted">{r.statusReason}</div>}</td>
                    <td className="space-y-1 p-2">
                      {canManage && !r.bye && ["SCHEDULED", "POSTPONED"].includes(r.status) && <InlineAction endpoint={ep} body={{ op: "replace-entrant", ...base, matchId: r.id }} label="Change entrant…" done="Fixture changed" variant="ghost" fields={[{ name: "side", label: "Side", type: "select", required: true, options: [{ value: "HOME", label: `Home (${r.home})` }, { value: "AWAY", label: `Away (${r.away})` }] }, { name: "entrantKey", label: "Replace with (empty = to be decided)", type: "select", options: entrantOptions }, { name: "reason", label: "Reason", type: "textarea", required: true }]} />}
                      {canManage && !r.bye && <InlineAction endpoint={ep} body={{ op: "notes", ...base, matchId: r.id }} label="Notes" done="Notes saved" variant="ghost" fields={[{ name: "notes", label: "Notes for staff (never public)", type: "textarea" }]} />}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardBody>
      </Card>
    </div>
  );
}

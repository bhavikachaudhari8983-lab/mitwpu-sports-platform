// Part 9: results, review, approval, finalisation, formal corrections, disputes and tournament progression.
//
// A result is a versioned MatchResult record built from the match's score events (never typed over them). It is
// reviewed by someone other than the submitter (when the tournament requires independent approval); only approved
// results advance winners (Part 8 links) and count in standings, unless the tournament explicitly allows provisional
// progression. Corrections after approval go through ResultCorrection and are applied as new reversing/added events.
import { prisma } from "./prisma";
import { ApiError } from "./api";
import { audit, type Actor } from "./audit";
import { advance } from "./competition";
import { configForTournament } from "./match-config";
import { completeMatch, loadOpMatch, moveOp, notifyMatchStaff, notifyParticipants, rulesOf, type OpStatus } from "./match-ops";
import { resultOf, type MatchState } from "./sport-rules";
import { notifyStaff } from "./staff-notifications";

type StaffActor = Actor & { type: "STAFF" };
export const RESULT_TYPES = ["NORMAL", "DRAW", "TIEBREAK", "WALKOVER", "FORFEIT", "DISQUALIFICATION", "ABANDONED"] as const;
export type ResultType = (typeof RESULT_TYPES)[number];
export const RESULT_TYPE_LABEL: Record<string, string> = { NORMAL: "Normal completion", DRAW: "Draw", TIEBREAK: "Decided by tie-breaker", WALKOVER: "Walkover", FORFEIT: "Forfeit", DISQUALIFICATION: "Disqualification", ABANDONED: "Abandoned" };
export const RESULT_STATUS_LABEL: Record<string, string> = { DRAFT: "Draft", SUBMITTED: "Submitted · pending review", APPROVED: "Approved", REJECTED: "Rejected", CORRECTION_REQUIRED: "Correction required", SUPERSEDED: "Superseded", FINALIZED: "Finalised" };

async function liveState(matchId: string): Promise<MatchState> {
  const { stateOf } = await import("./live-scoring");
  return (await stateOf(matchId)).state;
}
const currentResult = (matchId: string) => prisma.matchResult.findFirst({ where: { matchId, status: { not: "SUPERSEDED" } }, orderBy: { version: "desc" } });

async function newVersion(matchId: string) {
  return ((await prisma.matchResult.aggregate({ where: { matchId }, _max: { version: true } }))._max.version ?? 0) + 1;
}

async function assertNextRoundOpen(m: { nextMatchId: string | null; loserNextMatchId: string | null }) {
  for (const id of [m.nextMatchId, m.loserNextMatchId]) {
    if (!id) continue;
    const n = await prisma.match.findUnique({ where: { id }, select: { opStatus: true, status: true, roundLabel: true } });
    if (n && !["SCHEDULED", "CHECK_IN_OPEN", "AWAITING_TEAM_SHEETS", "AWAITING_OFFICIALS", "READY", "POSTPONED"].includes(n.opStatus)) throw new ApiError(409, `The next match (${n.roundLabel}) has already started, so this result can't change.`);
  }
}

/**
 * Submits the result of a completed match from its events. Validates the sport's completion (sets / periods /
 * innings decided, draw allowed, tie-breaker settled). Completes the match first if it is still in progress.
 */
export async function submitResult(matchId: string, notes: string | null, actor: StaffActor, ip: string | null, opts: { source?: "WEB" | "SYNC"; incidentIds?: string[] } = {}) {
  await (await import("./tournament-workflows")).assertMatchOperable(matchId);
  let m = await loadOpMatch(matchId);
  const correcting = m.opStatus === "COMPLETED" && ["UNDER_REVIEW"].includes(m.resultStatus);
  if (!["IN_PROGRESS", "PERIOD_BREAK", "COMPLETED"].includes(m.opStatus)) throw new ApiError(409, m.opStatus === "RESULT_PENDING_REVIEW" ? "A result is already waiting for review." : "Only a completed match can have its result submitted.");
  // Decided first: an undecided match is never closed by trying to submit it.
  const state = await liveState(matchId);
  const res = resultOf(state);
  if (!res) throw new ApiError(409, state.phase === "SHOOTOUT" ? "The match is tied: record the shoot-out / super over / tie-break first." : `The match isn't decided under ${rulesOf(m).label} rules yet (${state.summary || "no score"}).`);
  if (m.opStatus !== "COMPLETED") { await completeMatch(matchId, actor, opts.source ?? "WEB"); m = await loadOpMatch(matchId); }
  const resultType: ResultType = res.winner === "DRAW" ? "DRAW" : res.homeTiebreak != null ? "TIEBREAK" : "NORMAL";
  const version = await newVersion(matchId);
  await prisma.matchResult.updateMany({ where: { matchId, status: "SUBMITTED" }, data: { status: "SUPERSEDED" } }); // rejected / sent-back versions keep their status as history
  const r = await prisma.matchResult.create({ data: { matchId, version, resultType, homeScore: res.homeScore, awayScore: res.awayScore, homeTiebreak: res.homeTiebreak, awayTiebreak: res.awayTiebreak, winner: res.winner, summary: state.summary, notes: notes?.trim() || null, incidentIds: JSON.stringify(opts.incidentIds ?? []), submittedById: actor.id, submittedByName: actor.name } });
  await prisma.match.update({ where: { id: matchId }, data: { ...res, liveState: JSON.stringify(state), resultStatus: "PENDING_CONFIRMATION", refereeNotes: notes?.trim() ? (m.refereeNotes ? `${m.refereeNotes}\n${notes.trim()}` : notes.trim()) : m.refereeNotes, scoredByName: actor.name } });
  await moveOp(matchId, "RESULT_PENDING_REVIEW", actor, { reason: `Result v${version} submitted${correcting ? " (after correction)" : ""}`, source: opts.source });
  await audit({ actor, action: "RESULT_SUBMITTED", entityType: "Match", entityId: matchId, summary: `${m.event.name} ${m.roundLabel}: result v${version} submitted — ${state.summary} (${resultType.toLowerCase()})`, after: { resultId: r.id, ...res }, ip });
  const cfg = await configForTournament(m.event.tournamentId);
  if (cfg.provisionalProgression) await advance(matchId); // explicitly allowed by the tournament
  await notifyMatchStaff(m, { kind: "RESULT_SUBMITTED", title: `Result to review: ${m.event.name}`, body: `${m.roundLabel}: ${state.summary}.`, dedupeKey: `result:${r.id}:submitted` });
  await notifyParticipants(matchId, `Result submitted: ${m.event.sport.name} · ${m.event.name}`, `${m.roundLabel}: ${state.summary}. Awaiting review.`, `result:${r.id}`);
  return r;
}

/**
 * A walkover, forfeit, disqualification or abandonment, recorded by an official with a reason. Goes to review like any
 * result. An abandoned knockout match can't be approved (someone must go through): replay it or record a walkover.
 */
export async function submitSpecialResult(matchId: string, type: "WALKOVER" | "FORFEIT" | "DISQUALIFICATION" | "ABANDONED", winner: "HOME" | "AWAY" | null, reason: string, actor: StaffActor, ip: string | null) {
  const m = await loadOpMatch(matchId);
  if (reason.trim().length < 10) throw new ApiError(400, "Explain the result (at least 10 characters).", { reason: "Required" });
  if (type !== "ABANDONED" && !winner) throw new ApiError(400, "Choose who is awarded the match.", { winner: "Required" });
  if (type === "ABANDONED" && winner) throw new ApiError(400, "An abandoned match has no winner.");
  if (!(m.homeTeamId || m.homeStudentId) || !(m.awayTeamId || m.awayStudentId)) throw new ApiError(409, "Both sides aren't known yet.");
  // Where it comes from: before the match (walkover / forfeit), or during / after play.
  const pre = ["SCHEDULED", "CHECK_IN_OPEN", "AWAITING_TEAM_SHEETS", "AWAITING_OFFICIALS", "READY"].includes(m.opStatus);
  if (pre) {
    if (type === "ABANDONED") throw new ApiError(400, "A match that hasn't started is postponed or cancelled, not abandoned.");
    await moveOp(matchId, "WALKOVER", actor, { reason: `${type.toLowerCase()}: ${reason}`, resultType: type });
  } else if (["IN_PROGRESS", "PERIOD_BREAK", "PAUSED", "SUSPENDED"].includes(m.opStatus)) {
    if (m.opStatus === "PAUSED") await moveOp(matchId, "SUSPENDED", actor, { reason });
    await moveOp(matchId, "COMPLETED", actor, { reason: `${type.toLowerCase()}: ${reason}`, extra: { endedAt: new Date() } });
  } else if (m.opStatus !== "COMPLETED") throw new ApiError(409, "This match already has a result in review or approved. Use a correction instead.");
  const state = await liveState(matchId);
  const version = await newVersion(matchId);
  await prisma.matchResult.updateMany({ where: { matchId, status: "SUBMITTED" }, data: { status: "SUPERSEDED" } }); // rejected / sent-back versions keep their status as history
  const r = await prisma.matchResult.create({ data: { matchId, version, resultType: type, homeScore: type === "ABANDONED" || pre ? null : Math.round(state.home), awayScore: type === "ABANDONED" || pre ? null : Math.round(state.away), winner, summary: `${type.toLowerCase()}${winner ? ` — ${winner === "HOME" ? "home" : "away"} side awarded` : ""}`, notes: reason.trim(), submittedById: actor.id, submittedByName: actor.name } });
  await prisma.match.update({ where: { id: matchId }, data: { winner, homeScore: r.homeScore, awayScore: r.awayScore, homeTiebreak: null, awayTiebreak: null, resultStatus: "PENDING_CONFIRMATION", statusReason: reason.trim() } });
  await moveOp(matchId, "RESULT_PENDING_REVIEW", actor, { reason: `${type.toLowerCase()} submitted`, resultType: type });
  await audit({ actor, action: "RESULT_SUBMITTED", entityType: "Match", entityId: matchId, summary: `${m.event.name} ${m.roundLabel}: ${type.toLowerCase()} submitted${winner ? ` (${winner.toLowerCase()} awarded)` : ""}. ${reason.trim()}`, ip });
  await notifyMatchStaff(m, { kind: "RESULT_SUBMITTED", title: `Result to review: ${m.event.name}`, body: `${m.roundLabel}: ${type.toLowerCase()}.`, dedupeKey: `result:${r.id}:submitted` });
  return r;
}

/** Approves the pending result: counts in standings and advances winners. Independent of the submitter if required. */
/** `imported`: approved at the venue (laptop) and uploaded — the venue referee's approval is kept as made there. */
export async function approveResult(matchId: string, note: string | null, actor: StaffActor, ip: string | null, opts: { imported?: boolean } = {}) {
  await (await import("./tournament-workflows")).assertMatchOperable(matchId);
  const m = await loadOpMatch(matchId);
  const r = await currentResult(matchId);
  if (!r || r.status !== "SUBMITTED" || m.opStatus !== "RESULT_PENDING_REVIEW") throw new ApiError(409, "There is no submitted result waiting for review.");
  const cfg = await configForTournament(m.event.tournamentId);
  if (cfg.independentApproval && r.submittedById === actor.id && !opts.imported) throw new ApiError(403, "This tournament needs the result approved by someone other than the person who submitted it.");
  if (await prisma.dispute.count({ where: { matchId, status: { in: OPEN_DISPUTE } } })) throw new ApiError(409, "This result is disputed. Resolve the dispute first.");
  if (m.event.resultsFinal) throw new ApiError(409, "Results for this event are final.");
  const knockout = !!(m.nextMatchId || m.loserNextMatchId) || ["KNOCKOUT", "DOUBLE_ELIMINATION"].includes(m.event.format ?? "") || m.stage === "KNOCKOUT";
  if (r.resultType === "ABANDONED" && knockout) throw new ApiError(409, "A knockout match must produce a winner. Reschedule the replay, or record a walkover.");
  if (r.winner === "DRAW" && knockout) throw new ApiError(409, "A knockout match can't end in a draw. Record the tie-breaker.");
  await prisma.matchResult.update({ where: { id: r.id }, data: { status: "APPROVED", reviewedById: actor.id, reviewedByName: actor.name, reviewedAt: new Date(), reviewNote: note?.trim() || null } });
  await prisma.match.update({ where: { id: matchId }, data: { resultStatus: r.version > 1 && (await prisma.matchResult.count({ where: { matchId, version: { lt: r.version }, reviewedAt: { not: null } } })) ? "CORRECTED" : "CONFIRMED", confirmedById: actor.id, confirmedAt: new Date(), winner: r.winner } });
  await moveOp(matchId, "RESULT_APPROVED", actor, { reason: `Result v${r.version} approved${note ? `: ${note}` : ""}`, resultType: r.resultType });
  await audit({ actor, action: "RESULT_REVIEWED", entityType: "Match", entityId: matchId, summary: `${m.event.name} ${m.roundLabel}: result v${r.version} approved (${r.summary})`, ip });
  await progress(matchId, actor);
  await notifyParticipants(matchId, `Result approved: ${m.event.sport.name} · ${m.event.name}`, `${m.roundLabel}: ${r.summary}.`, `result:${r.id}:approved`);
}

/** Rejects (with a reason) or asks for a correction. The match returns to Completed for a corrected submission. */
export async function rejectResult(matchId: string, kind: "REJECTED" | "CORRECTION_REQUIRED", note: string, actor: StaffActor, ip: string | null) {
  const m = await loadOpMatch(matchId);
  const r = await currentResult(matchId);
  if (!r || r.status !== "SUBMITTED") throw new ApiError(409, "There is no submitted result waiting for review.");
  if (note.trim().length < 5) throw new ApiError(400, "Say what is wrong.", { note: "Required" });
  await prisma.matchResult.update({ where: { id: r.id }, data: { status: kind, reviewedById: actor.id, reviewedByName: actor.name, reviewedAt: new Date(), reviewNote: note.trim() } });
  await prisma.match.update({ where: { id: matchId }, data: { resultStatus: "UNDER_REVIEW" } });
  await moveOp(matchId, "COMPLETED", actor, { reason: `Result v${r.version} ${kind === "REJECTED" ? "rejected" : "needs correction"}: ${note.trim()}` });
  await audit({ actor, action: "RESULT_REVIEWED", entityType: "Match", entityId: matchId, summary: `${m.event.name} ${m.roundLabel}: result v${r.version} ${kind === "REJECTED" ? "rejected" : "sent back for correction"} — ${note.trim()}`, ip });
  const scorers = m.officials.filter((o) => ["ASSIGNED", "CONFIRMED"].includes(o.status)).map((o) => o.staffId);
  await notifyStaff([...scorers, r.submittedById], { kind: "RESULT_REVIEWED", title: `Result ${kind === "REJECTED" ? "rejected" : "needs correction"}: ${m.event.name}`, body: `${m.roundLabel}: ${note.trim()}`, link: `/admin/matches/${matchId}`, tournamentId: m.event.tournamentId });
}

/** Finalises an approved result. After this, only a formal correction (results.correct) can change it. */
export async function finalizeResult(matchId: string, actor: StaffActor, ip: string | null) {
  const m = await loadOpMatch(matchId);
  const r = await currentResult(matchId);
  if (!r || r.status !== "APPROVED" || m.opStatus !== "RESULT_APPROVED") throw new ApiError(409, "Only an approved result can be finalised.");
  await prisma.matchResult.update({ where: { id: r.id }, data: { status: "FINALIZED", finalizedById: actor.id, finalizedAt: new Date() } });
  await prisma.match.update({ where: { id: matchId }, data: { resultStatus: "FINALIZED" } });
  await audit({ actor, action: "RESULT_REVIEWED", entityType: "Match", entityId: matchId, summary: `${m.event.name} ${m.roundLabel}: result v${r.version} finalised`, ip });
}

// ---------------------------------------------------------------- progression
/**
 * After approval: winners (and double-elimination losers) move on through Part 8's links, group tables update from
 * approved results, and the organisers are told when a new pairing clashes with the next match's schedule or when a
 * group stage is complete and its knockout can be made.
 */
async function progress(matchId: string, actor: Actor) {
  const m = await prisma.match.findUnique({ where: { id: matchId }, include: { event: true } });
  if (!m) return;
  await advance(matchId);
  const problems: string[] = [];
  const { findClashes, plannedMinutes } = await import("./match-management");
  for (const id of [m.nextMatchId, m.loserNextMatchId]) {
    if (!id) continue;
    const n = await prisma.match.findUnique({ where: { id }, include: { event: { select: { name: true, periods: true, periodMinutes: true, breakMinutes: true, sportId: true, sport: { select: { name: true } } } }, court: { include: { venue: true } }, homeTeam: { select: { name: true, members: { select: { studentId: true } } } }, awayTeam: { select: { name: true, members: { select: { studentId: true } } } }, homeStudent: { select: { id: true, fullName: true } }, awayStudent: { select: { id: true, fullName: true } }, officials: { select: { staffId: true, staff: { select: { name: true } } } } } });
    if (!n?.scheduledAt) continue;
    const clashes = await findClashes(n, n.scheduledAt, plannedMinutes(n), n.courtId, n.officials.map((o) => o.staffId));
    for (const c of clashes) if (c.kind === "ENTRANT" || c.kind === "REST") problems.push(`Match ${n.matchNumber} (${n.roundLabel}): ${c.message}`);
  }
  const organisers = m.event.tournamentId ? (await prisma.roleAssignment.findMany({ where: { tournamentId: m.event.tournamentId, role: { in: ["TOURNAMENT_ADMIN", "ORGANIZER"] }, status: "ACTIVE" }, select: { staffId: true } })).map((r) => r.staffId) : [];
  if (problems.length) {
    await notifyStaff(organisers, { kind: "PROGRESSION_CONFLICT", title: `Schedule conflict after a result: ${m.event.name}`, body: problems.join(" "), link: `/admin/tournaments/${m.event.tournamentId}/fixtures/${m.eventId}`, tournamentId: m.event.tournamentId, dedupeKey: `progression:${matchId}:${problems.join("|").slice(0, 80)}` });
    await audit({ actor, action: "FIXTURE_CHANGED", entityType: "Match", entityId: matchId, summary: `Progression created schedule conflicts: ${problems.join(" ")}` });
  }
  if (m.group && m.event.format === "GROUPS_KNOCKOUT") {
    const { countsInStandings } = await import("./result-status");
    const groupMs = await prisma.match.findMany({ where: { eventId: m.eventId, group: { not: null } }, select: { status: true, resultStatus: true, bye: true, winner: true } });
    const allDone = groupMs.every((x) => x.bye || x.status === "CANCELLED" || countsInStandings(x));
    const hasKo = await prisma.match.count({ where: { eventId: m.eventId, group: null } });
    if (allDone && !hasKo) await notifyStaff(organisers, { kind: "GROUP_STAGE_COMPLETE", title: `Group stage complete: ${m.event.name}`, body: "Every group result is approved. Make the knockout stage from the fixtures page.", link: `/admin/tournaments/${m.event.tournamentId}/fixtures/${m.eventId}`, tournamentId: m.event.tournamentId, dedupeKey: `groups-complete:${m.eventId}` });
  }
}

// ---------------------------------------------------------------- formal corrections
export type CorrectionProposal = { reverseEventIds?: string[]; addEvents?: Array<{ kind: string; side?: "HOME" | "AWAY" | null; value?: number | null; extra?: string | null; wicket?: boolean | null; detail?: string | null; studentId?: string | null }>; resultType?: ResultType | null };

/** Requests a correction to a reviewed, approved or finalised result (scoring events reversed / added). */
export async function requestCorrection(matchId: string, reason: string, proposal: CorrectionProposal, actor: StaffActor, ip: string | null) {
  const m = await loadOpMatch(matchId);
  if (!["RESULT_PENDING_REVIEW", "RESULT_APPROVED", "DISPUTED", "COMPLETED"].includes(m.opStatus)) throw new ApiError(409, "Only a completed match's result can be corrected.");
  if (reason.trim().length < 10) throw new ApiError(400, "Explain the correction (at least 10 characters).", { reason: "Required" });
  const rev = proposal.reverseEventIds ?? [], add = proposal.addEvents ?? [];
  if (!rev.length && !add.length) throw new ApiError(400, "Say which scoring events to undo or add.");
  if (rev.length) {
    const found = await prisma.scoreEvent.findMany({ where: { matchId, clientId: { in: rev } }, select: { clientId: true } });
    if (found.length !== new Set(rev).size) throw new ApiError(400, "An event to undo isn't in this match.");
  }
  const c = await prisma.resultCorrection.create({ data: { matchId, reason: reason.trim(), proposal: JSON.stringify({ reverseEventIds: rev, addEvents: add }), requestedById: actor.id, requestedByName: actor.name } });
  await audit({ actor, action: "RESULT_CORRECTION", entityType: "Match", entityId: matchId, summary: `Correction requested for ${m.event.name} ${m.roundLabel}: undo ${rev.length}, add ${add.length} event(s). ${reason.trim()}`, after: { correctionId: c.id }, ip });
  await notifyMatchStaff(m, { kind: "RESULT_CORRECTION", title: `Correction to decide: ${m.event.name}`, body: `${m.roundLabel}: ${reason.trim()}`, dedupeKey: `correction:${c.id}` });
  return c;
}

/**
 * Decides a correction (results.correct, not the requester). Approval applies it: reversal and new events are added
 * (source CORRECTION, originals kept), the score is rebuilt, and a new result version is submitted for review — or,
 * if the result was approved / finalised, approved at once by this decision and progression is redone.
 */
export async function decideCorrection(correctionId: string, approve: boolean, note: string, actor: StaffActor, ip: string | null, matchIdCheck?: string) {
  const c = await prisma.resultCorrection.findUnique({ where: { id: correctionId } });
  if (!c || (matchIdCheck && c.matchId !== matchIdCheck)) throw new ApiError(404, "Correction not found");
  if (c.status !== "REQUESTED") throw new ApiError(409, "Already decided.");
  if (c.requestedById === actor.id) throw new ApiError(403, "The person who requested a correction can't decide it.");
  if (note.trim().length < 5) throw new ApiError(400, "Record the decision.", { note: "Required" });
  const m = await loadOpMatch(c.matchId);
  if (approve) await assertNextRoundOpen(m);
  await prisma.resultCorrection.update({ where: { id: c.id }, data: { status: approve ? "APPROVED" : "REJECTED", decidedById: actor.id, decidedAt: new Date(), decisionNote: note.trim() } });
  await audit({ actor, action: "RESULT_CORRECTION", entityType: "Match", entityId: c.matchId, summary: `Correction ${approve ? "approved" : "rejected"} for ${m.event.name} ${m.roundLabel}: ${note.trim()}`, ip });
  if (!approve) return;
  const p = JSON.parse(c.proposal) as CorrectionProposal;
  const now = new Date();
  let n = 0;
  for (const id of p.reverseEventIds ?? []) {
    await prisma.scoreEvent.create({ data: { matchId: c.matchId, clientId: `corr_${c.id}_r${n++}`, kind: "NOTE", side: "NONE", delta: 0, note: JSON.stringify({ value: null, extra: null, wicket: null, detail: `Correction: ${c.reason}` }), reversesId: id, byId: actor.id, byName: actor.name, at: now, source: "CORRECTION", reason: c.reason } });
  }
  for (const e of p.addEvents ?? []) {
    await prisma.scoreEvent.create({ data: { matchId: c.matchId, clientId: `corr_${c.id}_a${n++}`, kind: e.kind, side: e.side ?? "NONE", delta: Math.round(e.value ?? (e.kind === "POINT" ? 1 : 0)), note: JSON.stringify({ value: e.value ?? null, extra: e.extra ?? null, wicket: e.wicket ?? null, detail: e.detail ?? null }), studentId: e.studentId ?? null, byId: actor.id, byName: actor.name, at: now, source: "CORRECTION", reason: c.reason } });
  }
  const state = await liveState(c.matchId);
  const res = resultOf(state);
  if (!res) throw new ApiError(409, `After the correction the match isn't decided (${state.summary}). Nothing else was changed; add the missing events in another correction.`);
  const prev = await currentResult(c.matchId);
  const version = await newVersion(c.matchId);
  await prisma.matchResult.updateMany({ where: { matchId: c.matchId, status: { in: ["SUBMITTED", "APPROVED", "FINALIZED", "REJECTED", "CORRECTION_REQUIRED"] } }, data: { status: "SUPERSEDED" } });
  const wasApproved = ["RESULT_APPROVED", "DISPUTED"].includes(m.opStatus) && prev && ["APPROVED", "FINALIZED"].includes(prev.status);
  await prisma.matchResult.create({ data: { matchId: c.matchId, version, resultType: res.winner === "DRAW" ? "DRAW" : res.homeTiebreak != null ? "TIEBREAK" : "NORMAL", ...res, summary: state.summary, notes: `Correction: ${c.reason}`, submittedById: c.requestedById, submittedByName: c.requestedByName, status: wasApproved ? "APPROVED" : "SUBMITTED", ...(wasApproved ? { reviewedById: actor.id, reviewedByName: actor.name, reviewedAt: now, reviewNote: `Correction approved: ${note.trim()}` } : {}) } });
  await prisma.match.update({ where: { id: c.matchId }, data: { ...res, liveState: JSON.stringify(state), resultStatus: wasApproved ? "CORRECTED" : "PENDING_CONFIRMATION" } });
  const to: OpStatus = wasApproved ? "RESULT_APPROVED" : "RESULT_PENDING_REVIEW";
  if (m.opStatus === "COMPLETED") await moveOp(c.matchId, "RESULT_PENDING_REVIEW", actor, { reason: `Corrected result v${version}` });
  else if (m.opStatus === "DISPUTED") await moveOp(c.matchId, to, actor, { reason: `Corrected result v${version}` });
  else if (m.opStatus !== to) await moveOp(c.matchId, to, actor, { reason: `Corrected result v${version}` });
  if (wasApproved) await progress(c.matchId, actor);
  await notifyParticipants(c.matchId, `Result corrected: ${m.event.name}`, `${m.roundLabel}: now ${state.summary}. Reason: ${c.reason}`, `correction:${c.id}`);
}

// ---------------------------------------------------------------- disputes
export const DISPUTE_STATUSES = ["SUBMITTED", "PENDING_REVIEW", "UNDER_REVIEW", "INFO_REQUIRED", "ACCEPTED", "REJECTED", "RESOLVED"] as const;
export const OPEN_DISPUTE = ["SUBMITTED", "PENDING_REVIEW", "UNDER_REVIEW", "INFO_REQUIRED", "OPEN"];
export const DISPUTE_LABEL: Record<string, string> = { SUBMITTED: "Submitted", PENDING_REVIEW: "Pending review", UNDER_REVIEW: "Under review", INFO_REQUIRED: "More information needed", ACCEPTED: "Accepted", REJECTED: "Rejected", RESOLVED: "Resolved", OPEN: "Submitted", UPHELD: "Accepted" };

export type Requester = { type: "TEAM"; teamId: string; staff: StaffActor } | { type: "STUDENT"; studentId: string; name: string } | { type: "OFFICIAL"; staff: StaffActor };

/** Who may protest: an official of the match, a team's manager / institution representative, or an athlete in it. */
export async function assertCanDispute(matchId: string, r: Requester) {
  const m = await prisma.match.findUnique({ where: { id: matchId }, select: { homeTeamId: true, awayTeamId: true, homeStudentId: true, awayStudentId: true, homeTeam: { select: { managerId: true, institutionId: true, members: { select: { studentId: true } } } }, awayTeam: { select: { managerId: true, institutionId: true, members: { select: { studentId: true } } } } } });
  if (!m) throw new ApiError(404, "Match not found");
  if (r.type === "STUDENT") {
    const ok = m.homeStudentId === r.studentId || m.awayStudentId === r.studentId || [...(m.homeTeam?.members ?? []), ...(m.awayTeam?.members ?? [])].some((x) => x.studentId === r.studentId);
    if (!ok) throw new ApiError(404, "Match not found");
    return;
  }
  if (r.type === "TEAM") {
    const team = r.teamId === m.homeTeamId ? m.homeTeam : r.teamId === m.awayTeamId ? m.awayTeam : null;
    if (!team) throw new ApiError(404, "Match not found");
    if (team.managerId === r.staff.id) return;
    const { myInstitutionIds } = await import("./permissions");
    if (team.institutionId && (await myInstitutionIds({ id: r.staff.id, role: r.staff.role })).includes(team.institutionId)) return;
    throw new ApiError(403, "Only this team's manager or its institution's representative can protest for it.");
  }
}

function pushHistory(json: string, status: string, by: string, note?: string | null) {
  const h = JSON.parse(json || "[]") as Array<Record<string, unknown>>;
  h.push({ status, at: new Date().toISOString(), by, note: note ?? null });
  return JSON.stringify(h);
}

/** Lodges a protest. It never changes the result by itself; the result is withheld from standings while it is open. */
export async function raiseDispute(matchId: string, r: Requester, input: { reason: string; description?: string | null; evidenceKey?: string | null; evidenceMime?: string | null }, ip: string | null) {
  await assertCanDispute(matchId, r);
  const m = await loadOpMatch(matchId);
  const cfg = await configForTournament(m.event.tournamentId);
  if (!cfg.disputesEnabled) throw new ApiError(409, "Protests aren't permitted in this tournament.");
  if (!["RESULT_PENDING_REVIEW", "RESULT_APPROVED", "COMPLETED"].includes(m.opStatus)) throw new ApiError(409, m.opStatus === "DISPUTED" ? "This result is already disputed. Add to the existing protest." : "Only a played match can be protested.");
  const sub = await prisma.matchResult.findFirst({ where: { matchId }, orderBy: { version: "desc" } });
  const since = sub?.submittedAt ?? m.endedAt ?? new Date();
  if (Date.now() - since.getTime() > cfg.disputeWindowMinutes * 60_000) throw new ApiError(409, `Protests close ${cfg.disputeWindowMinutes} minutes after the result is submitted.`);
  if (input.reason.trim().length < 5) throw new ApiError(400, "Give the reason for the protest.", { reason: "Required" });
  await assertNextRoundOpen(m);
  const who = r.type === "STUDENT" ? r.name : r.staff.name;
  const raisedBy = r.type === "TEAM" ? `${(r.teamId === m.homeTeamId ? m.homeTeam : m.awayTeam)?.name} (${r.staff.name})` : who;
  const d = await prisma.dispute.create({ data: { matchId, raisedBy, reason: input.reason.trim(), description: input.description?.trim() || null, status: "SUBMITTED", requesterType: r.type, requesterTeamId: r.type === "TEAM" ? r.teamId : null, requesterStudentId: r.type === "STUDENT" ? r.studentId : null, requesterStaffId: r.type === "STUDENT" ? null : r.staff.id, evidenceKey: input.evidenceKey ?? null, evidenceMime: input.evidenceMime ?? null, createdById: r.type === "STUDENT" ? r.studentId : r.staff.id, history: pushHistory("[]", "SUBMITTED", who, input.reason.trim()) } });
  await prisma.match.update({ where: { id: matchId }, data: { resultStatus: "DISPUTED" } });
  const sysActor: Actor = r.type === "STUDENT" ? { type: "STUDENT", id: r.studentId, name: r.name } : r.staff;
  await moveOp(matchId, "DISPUTED", sysActor, { reason: `Protest: ${input.reason.trim()}` });
  await audit({ actor: sysActor, action: "DISPUTE_CHANGED", entityType: "Dispute", entityId: d.id, summary: `${m.event.name} ${m.roundLabel}: protest lodged by ${raisedBy} — ${input.reason.trim()}`, ip });
  await notifyMatchStaff(m, { kind: "DISPUTE", title: `Protest: ${m.event.name}`, body: `${m.roundLabel}: ${input.reason.trim()} (by ${raisedBy})`, dedupeKey: `dispute:${d.id}` });
  await notifyParticipants(matchId, `Result disputed: ${m.event.name}`, `${m.roundLabel}: a protest was lodged; the result is under review.`, `dispute:${d.id}`);
  return d;
}

/**
 * Moves a protest through review. ACCEPTED: the result goes back to review and must be fixed through a correction
 * (nothing changes automatically). REJECTED: the earlier result stands (approved again if it was approved).
 */
export async function updateDispute(disputeId: string, to: "PENDING_REVIEW" | "UNDER_REVIEW" | "INFO_REQUIRED" | "ACCEPTED" | "REJECTED" | "RESOLVED", input: { note: string; reviewerId?: string | null }, actor: StaffActor, ip: string | null, matchIdCheck?: string) {
  const d = await prisma.dispute.findUnique({ where: { id: disputeId } });
  if (!d || (matchIdCheck && d.matchId !== matchIdCheck)) throw new ApiError(404, "Dispute not found");
  const status = d.status === "OPEN" ? "SUBMITTED" : d.status === "UPHELD" ? "ACCEPTED" : d.status;
  const MOVES: Record<string, string[]> = { SUBMITTED: ["PENDING_REVIEW", "UNDER_REVIEW", "INFO_REQUIRED", "ACCEPTED", "REJECTED"], PENDING_REVIEW: ["UNDER_REVIEW", "INFO_REQUIRED", "ACCEPTED", "REJECTED"], UNDER_REVIEW: ["INFO_REQUIRED", "ACCEPTED", "REJECTED"], INFO_REQUIRED: ["UNDER_REVIEW", "ACCEPTED", "REJECTED"], ACCEPTED: ["RESOLVED"], REJECTED: ["RESOLVED"], RESOLVED: [] };
  if (!MOVES[status]?.includes(to)) throw new ApiError(409, `A protest that is ${DISPUTE_LABEL[status].toLowerCase()} can't become ${DISPUTE_LABEL[to].toLowerCase()}.`);
  if (input.note.trim().length < 5) throw new ApiError(400, "Record a note for this step.", { note: "Required" });
  if (d.requesterStaffId === actor.id && (to === "ACCEPTED" || to === "REJECTED")) throw new ApiError(403, "The person who lodged a protest can't decide it.");
  await prisma.dispute.update({ where: { id: disputeId }, data: { status: to, history: pushHistory(d.history, to, actor.name, input.note.trim()), ...(input.reviewerId ? { assignedReviewerId: input.reviewerId } : {}), ...(to === "INFO_REQUIRED" ? { infoRequest: input.note.trim() } : {}), ...(to === "ACCEPTED" || to === "REJECTED" ? { decisionReason: input.note.trim(), resolution: input.note.trim(), resolvedById: actor.id, resolvedAt: new Date() } : {}) } });
  await audit({ actor, action: "DISPUTE_CHANGED", entityType: "Dispute", entityId: disputeId, summary: `Protest → ${DISPUTE_LABEL[to].toLowerCase()}: ${input.note.trim()}`, ip });
  if (to === "ACCEPTED" || to === "REJECTED") {
    const open = await prisma.dispute.count({ where: { matchId: d.matchId, status: { in: OPEN_DISPUTE } } });
    if (!open) {
      const r = await currentResult(d.matchId);
      if (to === "ACCEPTED") {
        await prisma.match.update({ where: { id: d.matchId }, data: { resultStatus: "UNDER_REVIEW" } });
        await moveOp(d.matchId, "RESULT_PENDING_REVIEW", actor, { reason: `Protest accepted: ${input.note.trim()} — result to be corrected` });
        if (r && ["APPROVED", "FINALIZED"].includes(r.status)) await prisma.matchResult.update({ where: { id: r.id }, data: { status: "SUBMITTED" } });
      } else if (r && ["APPROVED", "FINALIZED"].includes(r.status)) {
        await prisma.match.update({ where: { id: d.matchId }, data: { resultStatus: r.status === "FINALIZED" ? "FINALIZED" : "CONFIRMED" } });
        await moveOp(d.matchId, "RESULT_APPROVED", actor, { reason: `Protest rejected: ${input.note.trim()}` });
      } else {
        await prisma.match.update({ where: { id: d.matchId }, data: { resultStatus: "PENDING_CONFIRMATION" } });
        await moveOp(d.matchId, "RESULT_PENDING_REVIEW", actor, { reason: `Protest rejected: ${input.note.trim()}` });
      }
    }
  }
}

/** The requester answers a request for more information. */
export async function answerDispute(disputeId: string, r: Requester, response: string, ip: string | null) {
  const d = await prisma.dispute.findUnique({ where: { id: disputeId } });
  if (!d) throw new ApiError(404, "Dispute not found");
  await assertCanDispute(d.matchId, r);
  const mine = r.type === "STUDENT" ? d.requesterStudentId === r.studentId : d.requesterStaffId === r.staff.id || (r.type === "TEAM" && d.requesterTeamId === r.teamId);
  if (!mine) throw new ApiError(403, "Only the person or team who lodged the protest can answer.");
  if (d.status !== "INFO_REQUIRED") throw new ApiError(409, "No information was requested.");
  if (response.trim().length < 5) throw new ApiError(400, "Write your answer.", { response: "Required" });
  const who = r.type === "STUDENT" ? r.name : r.staff.name;
  await prisma.dispute.update({ where: { id: disputeId }, data: { status: "UNDER_REVIEW", infoResponse: response.trim(), history: pushHistory(d.history, "UNDER_REVIEW", who, `Answer: ${response.trim()}`) } });
  await audit({ actor: r.type === "STUDENT" ? { type: "STUDENT", id: r.studentId, name: r.name } : r.staff, action: "DISPUTE_CHANGED", entityType: "Dispute", entityId: disputeId, summary: "Protest: requested information provided", ip });
}

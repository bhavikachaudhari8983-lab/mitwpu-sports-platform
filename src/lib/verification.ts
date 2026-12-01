// Verification & eligibility (Part 6). One case per athlete per tournament. Its checklist is generated from that
// tournament's published rules (Part 4) and the athlete's events; nothing is assumed from the governing body or scope.
// Three things stay separate: the registration status (Part 5), the verification status (has everything been checked?)
// and the eligibility result (does the athlete meet the rules?), each with plain-language reasons.
// Evidence is reused, never duplicated: the athlete profile checked at the desk, registration documents and
// declarations (Part 5), institution records (Part 2).
// (Relative imports only.)
import { prisma } from "./prisma";
import { ageOn } from "./age";
import type { Actor } from "./audit";
import { notifyStudent } from "./notifications";
import { notifyStaff, reviewersOf } from "./staff-notifications";
import { requirementApplies, type ConfigSnapshot, type Participant } from "./tournament-config-versions";
import { PROFILE_FIELDS } from "./tournament-settings";
import { contextOf, type Context } from "./registration-rules";

export const REQ_STATUSES = ["NOT_STARTED", "PENDING", "UNDER_REVIEW", "VERIFIED", "REJECTED", "NEEDS_CORRECTION", "INELIGIBLE", "EXEMPT", "NOT_APPLICABLE", "EXPIRED"] as const;
export type ReqStatus = (typeof REQ_STATUSES)[number];
export const REQ_LABEL: Record<ReqStatus, string> = {
  NOT_STARTED: "Not started", PENDING: "Pending", UNDER_REVIEW: "Under review", VERIFIED: "Verified", REJECTED: "Rejected", NEEDS_CORRECTION: "Needs correction",
  INELIGIBLE: "Ineligible", EXEMPT: "Exempt", NOT_APPLICABLE: "Not applicable", EXPIRED: "Expired",
};
export const REQ_TONE: Record<string, "success" | "info" | "warning" | "danger" | "neutral"> = {
  NOT_STARTED: "neutral", PENDING: "info", UNDER_REVIEW: "info", VERIFIED: "success", REJECTED: "danger", NEEDS_CORRECTION: "warning", INELIGIBLE: "danger", EXEMPT: "success", NOT_APPLICABLE: "neutral", EXPIRED: "warning",
};
export const CASE_STATUSES = ["NOT_STARTED", "PENDING", "UNDER_REVIEW", "VERIFIED", "NEEDS_CORRECTION", "REJECTED"] as const;
export const CASE_LABEL: Record<string, string> = { NOT_STARTED: "Not started", PENDING: "Pending", UNDER_REVIEW: "Under review", VERIFIED: "Verified", NEEDS_CORRECTION: "Needs correction", REJECTED: "Rejected" };
export const ELIGIBILITY = ["ELIGIBLE", "PENDING", "INELIGIBLE", "NEEDS_CORRECTION", "EXEMPT", "NOT_APPLICABLE"] as const;
export type Eligibility = (typeof ELIGIBILITY)[number];
export const ELIGIBILITY_LABEL: Record<string, string> = { ELIGIBLE: "Eligible", PENDING: "Pending verification", INELIGIBLE: "Ineligible", NEEDS_CORRECTION: "Needs correction", EXEMPT: "Exempt", NOT_APPLICABLE: "Not applicable" };
export const ELIGIBILITY_TONE: Record<string, "success" | "info" | "warning" | "danger" | "neutral"> = { ELIGIBLE: "success", PENDING: "info", INELIGIBLE: "danger", NEEDS_CORRECTION: "warning", EXEMPT: "success", NOT_APPLICABLE: "neutral" };
export const METHOD_LABEL: Record<string, string> = { AUTOMATIC: "Automatic", DOCUMENT_CHECK: "Document review", OFFICIAL_CHECK: "Checked by an official", INSTITUTION_CONFIRMATION: "Institution representative", SELF_DECLARATION: "Participant declaration" };
const DONE: readonly string[] = ["VERIFIED", "EXEMPT", "NOT_APPLICABLE"];
const LIVE_ENTRY = ["SUBMITTED", "PENDING_REVIEW", "PENDING_DOCUMENTS", "CORRECTION_REQUESTED", "RESUBMITTED", "APPROVED", "WAITLISTED", "PENDING_VERIFICATION", "INCOMPLETE"];

/** Institution confirmation in force: as configured, or (unset) required exactly when it is a review step. */
export function institutionConfirmationMode(reg: Context["reg"]): "REQUIRED" | "OPTIONAL" | "NOT_REQUIRED" {
  return (reg.institutionConfirmation as "REQUIRED" | "OPTIONAL" | "NOT_REQUIRED" | null | undefined) ?? (reg.approvalSteps?.includes("INSTITUTION") ? "REQUIRED" : "NOT_REQUIRED");
}

// ---------------------------------------------------------------- what the case looks at
type Data = Awaited<ReturnType<typeof gather>>;
async function gather(tournamentId: string, studentId: string) {
  const [student, entries, teams] = await Promise.all([
    prisma.student.findUnique({ where: { id: studentId }, select: { id: true, fullName: true, status: true, statusReason: true, dob: true, dobLocked: true, gender: true, studentType: true, isOurUniversity: true, institutionId: true, aiuStudentId: true, nsrsId: true, apaarId: true, prn: true, sportsId: true, institution: { select: { id: true, officialName: true, status: true } } } }),
    prisma.registration.findMany({ where: { tournamentId, studentId }, select: { id: true, eventId: true, status: true, type: true, submittedAt: true, regNumber: true } }),
    prisma.team.findMany({ where: { tournamentId, members: { some: { studentId } } }, select: { id: true, eventId: true, status: true, submittedAt: true, name: true } }),
  ]);
  const live = entries.filter((e) => LIVE_ENTRY.includes(e.status) && (e.submittedAt || e.status === "PENDING_VERIFICATION"));
  const liveTeams = teams.filter((t) => LIVE_ENTRY.includes(t.status) && t.submittedAt);
  const regIds = entries.map((e) => e.id);
  const [docs, profileDocs, declarations] = await Promise.all([
    prisma.registrationDocument.findMany({ where: { OR: [{ registrationId: { in: regIds } }, { teamId: { in: liveTeams.map((t) => t.id) } }], status: { not: "REPLACED" } }, orderBy: { createdAt: "desc" } }),
    prisma.document.findMany({ where: { studentId }, select: { type: true } }),
    prisma.registrationDeclaration.findMany({ where: { registrationId: { in: regIds } }, select: { requirementId: true } }),
  ]);
  return { student, entries, live, liveTeams, docs, profileDocs, declarations, eventIds: [...new Set([...live.map((e) => e.eventId), ...liveTeams.map((t) => t.eventId)])] };
}

type Def = { key: string; source: string; kind: string; label: string; category: string | null; method: string; verifier: string | null; mandatory: boolean; eventId: string | null; failureHandling: string; ruleSource: string | null; definition: string; criterion?: ConfigSnapshot["criteria"][number]; requirement?: ConfigSnapshot["requirements"][number] };
/** The checklist for this athlete in this tournament: only what the published rules require for their category/events. */
export function requirementDefs(ctx: Context, d: Data): Def[] {
  const st = d.student!;
  const host = st.isOurUniversity || (!!st.institutionId && st.institutionId === ctx.t.hostInstitutionId);
  const who: Participant = { isHost: host, studentType: st.studentType, dob: st.dob, institutionId: st.institutionId, profile: { aiuStudentId: st.aiuStudentId, nsrsId: st.nsrsId, apaarId: st.apaarId, prn: st.prn }, eventIds: d.eventIds };
  const defs: Def[] = [
    { key: "SYS:REGISTRATION", source: "SYSTEM", kind: "REGISTRATION", label: "Registration submitted", category: "PARTICIPATION", method: "AUTOMATIC", verifier: null, mandatory: true, eventId: null, failureHandling: "BLOCK", ruleSource: null, definition: "{}" },
    { key: "SYS:PROFILE", source: "SYSTEM", kind: "PROFILE", label: "Identity and athlete profile verified at the sports office desk", category: "IDENTITY", method: "OFFICIAL_CHECK", verifier: "VERIFICATION_OFFICER", mandatory: true, eventId: null, failureHandling: "BLOCK", ruleSource: "Platform rule: every athlete's identity is verified once", definition: "{}" },
  ];
  const mode = institutionConfirmationMode(ctx.reg);
  if (mode !== "NOT_REQUIRED" && !host) defs.push({ key: "SYS:INSTITUTION", source: "SYSTEM", kind: "INSTITUTION_CONFIRMATION", label: "Institution confirms the athlete represents it", category: "INSTITUTION", method: "INSTITUTION_CONFIRMATION", verifier: "INSTITUTION_REPRESENTATIVE", mandatory: mode === "REQUIRED", eventId: null, failureHandling: "BLOCK", ruleSource: "Tournament setting: institution confirmation", definition: JSON.stringify({ mode }) });
  for (const c of ctx.config.criteria) {
    if (!requirementApplies(c, who, ctx.config.events)) continue;
    const method = c.kind === "MANUAL" ? (c.validationMethod === "AUTOMATIC" ? "OFFICIAL_CHECK" : c.validationMethod) : c.kind === "PROFILE_FIELD" && c.validationMethod !== "AUTOMATIC" ? c.validationMethod : "AUTOMATIC";
    defs.push({ key: `C:${c.id}`, source: "CRITERION", kind: c.kind, label: c.name, category: c.category, method, verifier: c.verifier, mandatory: c.mandatory, eventId: c.eventId, failureHandling: c.failureHandling, ruleSource: c.ruleSource, definition: JSON.stringify({ kind: c.kind, params: c.params, mandatory: c.mandatory, failureHandling: c.failureHandling, eventId: c.eventId, sportId: c.sportId, validationMethod: c.validationMethod }), criterion: c });
  }
  for (const r of ctx.config.requirements) {
    if (r.appliesTo !== "PARTICIPANT" || !requirementApplies(r, who, ctx.config.events)) continue;
    const decl = r.kind === "DECLARATION" || r.kind === "CONSENT";
    defs.push({ key: `R:${r.id}`, source: "REQUIREMENT", kind: r.kind, label: r.name, category: decl ? "DECLARATION" : "DOCUMENTS", method: decl ? "SELF_DECLARATION" : "DOCUMENT_CHECK", verifier: decl ? null : "VERIFICATION_OFFICER", mandatory: r.mandatory, eventId: r.eventId, failureHandling: r.mandatory ? "BLOCK" : "WARN", ruleSource: r.ruleSource, definition: JSON.stringify({ kind: r.kind, docType: r.docType, mandatory: r.mandatory, eventId: r.eventId, sportId: r.sportId }), requirement: r });
  }
  return defs;
}

/** Automatic result for a line (or null: it needs a person). Never consults today's date for age. */
export function automaticResult(def: Def, d: Data, now = new Date()): { status: ReqStatus; detail: string } | null {
  const st = d.student!;
  switch (def.kind) {
    case "REGISTRATION": {
      const n = d.live.length + d.liveTeams.length;
      return n ? { status: "VERIFIED", detail: `${n} registration(s) submitted` } : { status: "NOT_STARTED", detail: "No submitted registration in this tournament" };
    }
    case "PROFILE":
      if (st.status === "APPROVED") return { status: "VERIFIED", detail: "Identity, age and profile documents verified at the desk" };
      if (st.status === "REJECTED") return { status: "REJECTED", detail: `The athlete profile was rejected${st.statusReason ? `: ${st.statusReason}` : ""}` };
      if (st.status === "FLAGGED") return { status: "NEEDS_CORRECTION", detail: st.statusReason ?? "The profile was flagged at the desk" };
      if (st.status === "DRAFT") return { status: "NOT_STARTED", detail: "The athlete profile hasn't been submitted" };
      return { status: "PENDING", detail: st.status === "VERIFIED" ? "Verified at the desk, waiting for final approval" : "Waiting for the sports office desk" };
    case "INSTITUTION_CONFIRMATION":
      if (!st.institutionId) return { status: "NEEDS_CORRECTION", detail: "The athlete isn't linked to an institution in the registry" };
      if (d.live.length && d.live.every((e) => e.type === "DELEGATION")) return { status: "VERIFIED", detail: "Entered by the institution itself" };
      return null;
    case "AGE_RANGE": {
      const p = def.criterion?.params ?? {};
      const cutoff = String(p.cutoffDate ?? "");
      if (!st.dob) return { status: "PENDING", detail: "Date of birth not verified yet" };
      const age = ageOn(st.dob, cutoff);
      const min = p.minAge as number | null | undefined, max = p.maxAge as number | null | undefined;
      const range = min != null && max != null ? `${min}–${max}` : min != null ? `at least ${min}` : `at most ${max}`;
      const ok = !((min != null && age < min) || (max != null && age > max));
      const note = `Age on ${cutoff} (configured cut-off): ${age}; required ${range}`;
      if (!st.dobLocked) return { status: "UNDER_REVIEW", detail: `${note}. The date of birth isn't yet confirmed from an official document.` };
      if (ok) return { status: "VERIFIED", detail: note };
      if (def.failureHandling === "BLOCK") return { status: "INELIGIBLE", detail: `Does not meet the configured age requirement. ${note}.` };
      if (def.failureHandling === "FLAG") return { status: "UNDER_REVIEW", detail: `Flagged for review. ${note}.` };
      return { status: "VERIFIED", detail: `Warning only. ${note}.` };
    }
    case "PROFILE_FIELD": {
      const f = String(def.criterion?.params.field ?? "");
      const v = (st as Record<string, unknown>)[f];
      const name = PROFILE_FIELDS[f as keyof typeof PROFILE_FIELDS] ?? f;
      if (!v) return { status: "NEEDS_CORRECTION", detail: `Enter the ${name}` };
      return def.method === "AUTOMATIC" ? { status: "VERIFIED", detail: `${name} provided` } : null;
    }
    case "INSTITUTION_VERIFIED": {
      const inst = st.institution;
      if (!inst) return { status: "NEEDS_CORRECTION", detail: "The athlete isn't linked to an institution in the registry" };
      if (inst.status === "VERIFIED") return { status: "VERIFIED", detail: `${inst.officialName} is verified in the registry` };
      if (["REJECTED", "SUSPENDED", "ARCHIVED", "MERGED"].includes(inst.status)) return { status: def.failureHandling === "BLOCK" ? "INELIGIBLE" : "UNDER_REVIEW", detail: `${inst.officialName} is ${inst.status.toLowerCase()} in the registry` };
      return { status: "PENDING", detail: `${inst.officialName} is waiting for verification by the sports office` };
    }
    case "DOCUMENT": case "FORM": {
      const r = def.requirement!;
      const doc = d.docs.find((x) => x.requirementId === r.id);
      if (!doc) {
        if (r.docType && d.profileDocs.some((p) => p.type === r.docType)) return st.status === "APPROVED" ? { status: "VERIFIED", detail: "In the athlete profile, checked at the desk" } : { status: "PENDING", detail: "In the athlete profile, waiting for the desk" };
        return { status: "NOT_STARTED", detail: "Not uploaded" };
      }
      if (doc.status === "ACCEPTED" && doc.expiresAt && doc.expiresAt < now) return { status: "EXPIRED", detail: `Expired on ${doc.expiresAt.toISOString().slice(0, 10)}: upload a current one` };
      if (doc.status === "ACCEPTED") return { status: "VERIFIED", detail: `Verified${doc.expiresAt ? ` (valid until ${doc.expiresAt.toISOString().slice(0, 10)})` : ""}` };
      if (doc.status === "REJECTED") return { status: "REJECTED", detail: doc.reviewNote ? `Rejected: ${doc.reviewNote}` : "Rejected" };
      if (doc.status === "NEEDS_CORRECTION") return { status: "NEEDS_CORRECTION", detail: doc.reviewNote ?? "Needs correction" };
      return { status: "PENDING", detail: "Uploaded, pending review" };
    }
    case "DECLARATION": case "CONSENT":
      return d.declarations.some((x) => x.requirementId === def.requirement!.id) ? { status: "VERIFIED", detail: "Submitted by the participant" } : { status: "NOT_STARTED", detail: "Not accepted yet" };
  }
  return null; // manual criteria: a person decides
}

/** Overall verification status and eligibility, with reasons. Optional lines never block; one pending item ≠ eligible. */
export function evaluate(reqs: Array<{ label: string; status: string; mandatory: boolean; detail: string | null; source: string; active: boolean }>, exempt: string | null) {
  const active = reqs.filter((r) => r.active);
  const must = active.filter((r) => r.mandatory);
  const line = (r: { label: string; detail: string | null; status: string }) => `${r.label}: ${r.detail ?? REQ_LABEL[r.status as ReqStatus] ?? r.status}`;
  const ineligible = must.filter((r) => r.status === "INELIGIBLE" || (r.status === "REJECTED" && r.source !== "REQUIREMENT"));
  const correct = must.filter((r) => r.status === "NEEDS_CORRECTION" || r.status === "EXPIRED" || (r.status === "REJECTED" && r.source === "REQUIREMENT"));
  const pending = must.filter((r) => !DONE.includes(r.status) && !ineligible.includes(r) && !correct.includes(r));
  const notStarted = must.find((r) => r.source === "SYSTEM" && r.label.startsWith("Registration") && r.status === "NOT_STARTED");
  let eligibility: Eligibility, reasons: string[];
  if (exempt) { eligibility = "EXEMPT"; reasons = [`Exempted by the organiser: ${exempt}`]; }
  else if (ineligible.length) { eligibility = "INELIGIBLE"; reasons = ineligible.map(line); }
  else if (correct.length) { eligibility = "NEEDS_CORRECTION"; reasons = [...correct, ...pending].map(line); }
  else if (pending.length) { eligibility = "PENDING"; reasons = pending.map(line); }
  else { eligibility = "ELIGIBLE"; reasons = ["Every configured requirement is met"]; }
  const anyRejected = must.some((r) => r.status === "REJECTED" && r.source !== "REQUIREMENT");
  const status = notStarted ? "NOT_STARTED" : anyRejected ? "REJECTED" : correct.length ? "NEEDS_CORRECTION" : pending.length ? (pending.some((r) => r.status === "UNDER_REVIEW" || r.status === "PENDING") ? "UNDER_REVIEW" : "PENDING") : "VERIFIED";
  for (const r of active.filter((x) => !x.mandatory && !DONE.includes(x.status))) reasons.push(`(optional) ${line(r)}`);
  return { status, eligibility, reasons };
}

// ---------------------------------------------------------------- building / refreshing a case
export type SyncOpts = { actor?: Actor; reason?: string; quiet?: boolean };
const actorFields = (a?: Actor) => ({ actorId: a && a.type !== "SYSTEM" ? a.id : null, actorName: a && a.type !== "SYSTEM" ? a.name : "System", actorType: a?.type ?? "SYSTEM" });

/**
 * Creates or refreshes the athlete's case for this tournament from the published rules. New rules add lines; changed
 * rules reset their line for reverification (previous decision kept in the history); removed rules make lines inactive.
 * Automatic lines are re-evaluated; decisions made by people stay. Returns null when the athlete has no registration
 * in the tournament and no case yet.
 */
export async function syncCase(tournamentId: string, studentId: string, o: SyncOpts = {}) {
  const [ctx, d] = await Promise.all([contextOf(tournamentId), gather(tournamentId, studentId)]);
  if (!d.student) return null;
  let c = await prisma.verificationCase.findUnique({ where: { tournamentId_studentId: { tournamentId, studentId } }, include: { requirements: true } });
  if (!c && !d.live.length && !d.liveTeams.length) return null;
  const isNew = !c;
  if (!c) {
    try { c = await prisma.verificationCase.create({ data: { tournamentId, studentId, institutionId: d.student.institutionId, configVersion: ctx.version }, include: { requirements: true } }); }
    catch { c = await prisma.verificationCase.findUniqueOrThrow({ where: { tournamentId_studentId: { tournamentId, studentId } }, include: { requirements: true } }); }
    await prisma.verificationReview.create({ data: { caseId: c.id, action: "CREATED", comments: `Case created from the published rules${ctx.version ? ` (version ${ctx.version})` : " (settings not yet published: current draft)"}`, configVersion: ctx.version, ...actorFields(o.actor) } });
  }
  const versionChanged = !isNew && c.configVersion !== ctx.version;
  const defs = requirementDefs(ctx, d);
  const changes: string[] = [];
  for (const def of defs) {
    const ex = c.requirements.find((r) => r.key === def.key);
    const auto = automaticResult(def, d);
    const base = { source: def.source, kind: def.kind, label: def.label, category: def.category, method: def.method, verifier: def.verifier, mandatory: def.mandatory, eventId: def.eventId, failureHandling: def.failureHandling, ruleSource: def.ruleSource, definition: def.definition };
    if (!ex) {
      const status = auto?.status ?? "PENDING";
      const r = await prisma.verificationRequirement.create({ data: { caseId: c.id, key: def.key, ...base, status, detail: auto?.detail ?? (def.method === "INSTITUTION_CONFIRMATION" ? "Waiting for the institution's representative" : "Waiting for an officer's review"), addedInVersion: ctx.version } }).catch(() => null);
      if (r && !isNew) { changes.push(`added: ${def.label}`); await prisma.verificationReview.create({ data: { caseId: c.id, requirementId: r.id, action: "RULE_CHANGE", toStatus: status, comments: `New requirement${ctx.version ? ` in settings version ${ctx.version}` : ""}`, configVersion: ctx.version, ...actorFields(o.actor) } }); }
      continue;
    }
    const redefined = ex.definition !== def.definition || ex.mandatory !== def.mandatory;
    if (redefined || !ex.active) {
      const status = auto?.status ?? "PENDING";
      await prisma.verificationRequirement.update({ where: { id: ex.id }, data: { ...base, active: true, manual: false, status, detail: auto?.detail ?? "The rule changed: waiting for review again", decidedById: null, decidedByName: null, decidedAt: null } });
      changes.push(`${ex.active ? "changed" : "required again"}: ${def.label}`);
      await prisma.verificationReview.create({ data: { caseId: c.id, requirementId: ex.id, action: "RULE_CHANGE", fromStatus: ex.status, toStatus: status, comments: `${ex.active ? "Rule changed" : "Required again"}${ctx.version ? ` (settings version ${ctx.version})` : ""}: reverification required. Previous result: ${REQ_LABEL[ex.status as ReqStatus] ?? ex.status}${ex.decidedByName ? ` by ${ex.decidedByName}` : ""}.`, configVersion: ctx.version, ...actorFields(o.actor) } });
      continue;
    }
    // Automatic lines follow the data; a person's decision stays (documents always follow their review).
    const follow = def.source === "REQUIREMENT" || (def.source === "SYSTEM" && def.kind !== "INSTITUTION_CONFIRMATION") || !ex.manual;
    if (auto && follow && (auto.status !== ex.status || auto.detail !== ex.detail)) {
      await prisma.verificationRequirement.update({ where: { id: ex.id }, data: { ...base, status: auto.status, detail: auto.detail, manual: false } });
      if (auto.status !== ex.status) await prisma.verificationReview.create({ data: { caseId: c.id, requirementId: ex.id, action: "AUTOMATIC", fromStatus: ex.status, toStatus: auto.status, method: def.method, comments: auto.detail, ...actorFields() } });
    } else if (auto && def.kind === "INSTITUTION_CONFIRMATION" && auto.status === "VERIFIED" && ex.status !== "VERIFIED" && !ex.manual) {
      await prisma.verificationRequirement.update({ where: { id: ex.id }, data: { status: "VERIFIED", detail: auto.detail } });
    } else await prisma.verificationRequirement.update({ where: { id: ex.id }, data: base });
  }
  for (const ex of c.requirements.filter((r) => r.active && !defs.some((d2) => d2.key === r.key))) {
    await prisma.verificationRequirement.update({ where: { id: ex.id }, data: { active: false } });
    changes.push(`no longer required: ${ex.label}`);
    await prisma.verificationReview.create({ data: { caseId: c.id, requirementId: ex.id, action: "RULE_CHANGE", fromStatus: ex.status, comments: `No longer required${ctx.version ? ` (settings version ${ctx.version})` : ""}; kept for the record`, configVersion: ctx.version, ...actorFields(o.actor) } });
  }
  const reqs = await prisma.verificationRequirement.findMany({ where: { caseId: c.id } });
  const ev = evaluate(reqs, c.exemptReason);
  const reverify = !isNew && changes.length > 0;
  const snapshot = JSON.stringify({ version: ctx.version, criteria: ctx.config.criteria.filter((x) => defs.some((d2) => d2.key === `C:${x.id}`)), requirements: ctx.config.requirements.filter((x) => defs.some((d2) => d2.key === `R:${x.id}`)), institutionConfirmation: institutionConfirmationMode(ctx.reg) });
  const updated = await prisma.verificationCase.update({
    where: { id: c.id },
    data: { status: ev.status, eligibility: ev.eligibility, reasons: JSON.stringify(ev.reasons), configVersion: ctx.version, ruleSnapshot: snapshot, institutionId: d.student.institutionId, evaluatedAt: new Date(), ...(reverify ? { needsReverification: true, reverifyReason: `${o.reason ?? (versionChanged ? `Rules changed to version ${ctx.version}` : "Rules changed")}: ${changes.join("; ")}` } : {}) },
  });
  if (reverify && !o.quiet) {
    await notifyStudent(studentId, "TOURNAMENT_UPDATE", { title: `${ctx.t.name}: eligibility requirements changed`, body: `The tournament's rules changed (${changes.join("; ")}). Check your verification status.`, link: "/registrations", tournamentId });
  }
  if (c.eligibility !== ev.eligibility || isNew) await eligibilityChanged(updated.id, isNew ? "NONE" : c.eligibility, ev.eligibility, ev.reasons, o);
  return updated;
}

/** Every case of an athlete (after a profile decision at the desk, a profile field change…). */
export async function syncStudent(studentId: string, o: SyncOpts = {}) {
  const ts = new Set([
    ...(await prisma.registration.findMany({ where: { studentId, tournamentId: { not: null } }, select: { tournamentId: true } })).map((r) => r.tournamentId!),
    ...(await prisma.teamMember.findMany({ where: { studentId, team: { tournamentId: { not: null } } }, select: { team: { select: { tournamentId: true } } } })).map((m) => m.team.tournamentId!),
    ...(await prisma.verificationCase.findMany({ where: { studentId }, select: { tournamentId: true } })).map((x) => x.tournamentId),
  ]);
  for (const t of ts) await syncCase(t, studentId, o).catch((e) => console.error("[verification] sync failed", e));
}
/** Cases touched by a registration change (an entry's athlete, or every member of a team). */
export async function syncForRegistration(kind: "entry" | "team", id: string, o: SyncOpts = {}) {
  if (kind === "entry") {
    const r = await prisma.registration.findUnique({ where: { id }, select: { tournamentId: true, studentId: true } });
    if (r?.tournamentId) await syncCase(r.tournamentId, r.studentId, o).catch((e) => console.error("[verification] sync failed", e));
    return;
  }
  const t = await prisma.team.findUnique({ where: { id }, select: { tournamentId: true, members: { select: { studentId: true } } } });
  if (t?.tournamentId) for (const m of t.members) await syncCase(t.tournamentId, m.studentId, o).catch((e) => console.error("[verification] sync failed", e));
}
/** After the settings are published: refresh every case; report how many changed (nothing is silently invalidated). */
export async function reverifyTournament(tournamentId: string, version: number | null, actor: Actor) {
  const cases = await prisma.verificationCase.findMany({ where: { tournamentId }, select: { studentId: true, needsReverification: true } });
  let affected = 0;
  for (const c of cases) {
    const before = await prisma.verificationReview.count({ where: { case: { tournamentId, studentId: c.studentId }, action: "RULE_CHANGE" } });
    await syncCase(tournamentId, c.studentId, { actor, reason: `Settings version ${version} published` });
    const after = await prisma.verificationReview.count({ where: { case: { tournamentId, studentId: c.studentId }, action: "RULE_CHANGE" } });
    if (after > before) affected++;
  }
  if (affected) await notifyStaff(await reviewersOf(tournamentId), { kind: "VERIFICATION", title: `${affected} verification case(s) need reverification`, body: `Settings version ${version} changed eligibility requirements. Previous decisions are kept in each case's history.`, link: `/admin/tournaments/${tournamentId}/verification?reverify=1`, tournamentId });
  return { cases: cases.length, affected };
}

/** Eligibility changed: tell the athlete; let registrations and teams waiting on eligibility move on (Part 5). */
async function eligibilityChanged(caseId: string, from: string, to: string, reasons: string[], o: SyncOpts) {
  const c = await prisma.verificationCase.findUniqueOrThrow({ where: { id: caseId }, include: { tournament: { select: { name: true } } } });
  if (from !== to && !o.quiet && ["ELIGIBLE", "INELIGIBLE", "NEEDS_CORRECTION", "EXEMPT"].includes(to)) {
    await notifyStudent(c.studentId, "TOURNAMENT_UPDATE", { title: `${c.tournament.name}: ${ELIGIBILITY_LABEL[to]}`, body: reasons.join("\n").slice(0, 900), link: "/registrations", tournamentId: c.tournamentId });
  }
  await prisma.verificationReview.create({ data: { caseId, action: "ELIGIBILITY", fromStatus: from === "NONE" ? null : from, toStatus: to, comments: reasons.join(" · ").slice(0, 2000), ...actorFields(o.actor) } });
  // Registrations move on only when a person's decision (a desk check, a requirement review, an exemption) completed
  // the eligibility — never because a case was just created or recalculated by the system at submission.
  if ((to === "ELIGIBLE" || to === "EXEMPT") && from !== "NONE" && o.actor?.type === "STAFF") {
    const { afterEligibility } = await import("./registration-review");
    await afterEligibility(c.tournamentId, c.studentId, o.actor ?? { type: "SYSTEM" }).catch((e) => console.error("[verification] registration follow-up failed", e));
  }
  if (from === "ELIGIBLE" && to !== "ELIGIBLE" && to !== "EXEMPT") {
    // Part 7: approved squads with this player are flagged for the organiser's re-review.
    await (await import("./squad-management")).flagSquadsForReview(c.tournamentId, c.studentId, `A player is no longer eligible (${ELIGIBILITY_LABEL[to]}): ${reasons.join("; ")}`).catch((e) => console.error("[squads] flag failed", e));
    // Teams that include this athlete: their managers and the reviewers are told (approved squads are not changed automatically).
    const teams = await prisma.team.findMany({ where: { tournamentId: c.tournamentId, members: { some: { studentId: c.studentId } }, status: { notIn: ["WITHDRAWN", "CANCELLED", "REJECTED"] } }, select: { id: true, name: true, managerId: true } });
    for (const t of teams) await notifyStaff([...(t.managerId ? [t.managerId] : []), ...(await reviewersOf(c.tournamentId))], { kind: "VERIFICATION", title: `${t.name}: a player is no longer eligible`, body: reasons.join(" · ").slice(0, 900), link: `/admin/tournaments/${c.tournamentId}/registrations/team/${t.id}`, tournamentId: c.tournamentId });
  }
}

/** Eligibility for Part 5's ELIGIBILITY step (and future squad checks): the case result, or — for athletes without a
 *  case yet — the profile verification at the desk. */
export async function isEligible(tournamentId: string | null, studentId: string, profileStatus: string | null | undefined): Promise<boolean> {
  if (!tournamentId) return profileStatus === "APPROVED";
  const c = await prisma.verificationCase.findUnique({ where: { tournamentId_studentId: { tournamentId, studentId } }, select: { eligibility: true } });
  return c ? c.eligibility === "ELIGIBLE" || c.eligibility === "EXEMPT" : profileStatus === "APPROVED";
}

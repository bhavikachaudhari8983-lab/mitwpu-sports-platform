import { z } from "zod";
import { route, ok, parseJson, clientIp, ApiError } from "@/lib/api";
import { requireStaffApi, staffActor } from "@/lib/rbac";
import { can } from "@/lib/permissions";
import {
  SECTIONS, attachRulebook, confirmRulebook, createRulebook, detachRulebook, linkGoverningBody, moveRule, removeCriterion, removeDeadline, removeRequirement, removeRule,
  saveCriterion, saveDeadline, saveRequirement, saveRule, saveSection, setAgeCutoff, setEntryFee, setInstitutionRole, updateEventConfig, type Section,
} from "@/lib/tournament-settings";
import { buildSnapshot, configProblems, decideConfig, effectiveConfig, publishConfig, setRequiresApproval, submitConfig, withdrawConfig } from "@/lib/tournament-config-versions";
import { addEvent } from "@/lib/tournament-workflows";
import { audit } from "@/lib/audit";
import { moveFormField, removeFormField, saveFormField } from "@/lib/registration-forms";

/** The settings form sends flat values: options one per line, validation as "validation.x" fields. */
function normaliseField(d: Record<string, unknown>) {
  const out: Record<string, unknown> = { ...d };
  if (typeof d.options === "string") out.options = d.options.split("\n").map((x) => x.trim()).filter(Boolean);
  const v = (typeof d.validation === "object" && d.validation ? { ...(d.validation as Record<string, unknown>) } : {}) as Record<string, unknown>;
  for (const k of ["min", "max", "minLength", "maxLength"]) if (v[k] === "" || v[k] === undefined || v[k] === null) delete v[k]; else v[k] = Number(v[k]);
  for (const k of ["format", "minDate", "maxDate"]) if (!v[k]) delete v[k];
  if (v.integer === false || v.integer === "") delete v.integer;
  out.validation = v;
  for (const k of ["sportId", "eventId", "gender", "description"]) if (out[k] === "") out[k] = null;
  return out;
}

const id = z.string().min(1).max(64);
const opt = z.string().max(4000).nullish();
const schema = z.union([
  z.object({ op: z.literal("section"), section: z.enum(SECTIONS as [Section, ...Section[]]), data: z.record(z.string(), z.unknown()) }),
  z.object({ op: z.literal("institution-role"), institutionId: id, role: z.enum(["CO_HOST", "ORGANISING"]), add: z.boolean() }),
  z.object({ op: z.literal("governing-body"), governingBodyId: id, role: z.string().max(30).default("PRIMARY"), reference: opt, notes: opt, link: z.boolean() }),
  z.object({ op: z.literal("create-rulebook"), title: z.string().max(200), governingBodyId: z.string().max(64).nullish(), sportId: z.string().max(64).nullish(), competitionType: opt, edition: opt, version: z.string().max(60), effectiveDate: opt, expiryDate: opt, sourceUrl: opt, documentType: z.string().max(30), applicability: opt, notes: opt, previousVersionId: z.string().max(64).nullish() }),
  z.object({ op: z.literal("attach-rulebook"), rulebookId: id, sportId: z.string().max(64).nullish() }),
  z.object({ op: z.literal("confirm-rulebook"), linkId: id }),
  z.object({ op: z.literal("detach-rulebook"), linkId: id, reason: z.string().max(1000) }),
  z.object({ op: z.literal("rule"), id: z.string().max(64).nullish(), category: z.string().max(30), title: z.string().max(200), body: z.string().max(10000), mandatory: z.boolean().optional(), published: z.boolean().optional(), rulebookId: z.string().max(64).nullish(), rulebookSection: opt, sportId: z.string().max(64).nullish(), eventId: z.string().max(64).nullish() }),
  z.object({ op: z.literal("remove-rule"), id }),
  z.object({ op: z.literal("move-rule"), id, dir: z.enum(["up", "down"]) }),
  z.object({ op: z.literal("criterion"), id: z.string().max(64).nullish(), name: z.string().max(200), description: opt, category: z.string().max(30), kind: z.string().max(30), params: z.record(z.string(), z.unknown()).optional(), mandatory: z.boolean().optional(), validationMethod: z.string().max(30), evidence: opt, verifier: z.string().max(40), participantCategory: z.string().max(30).optional(), sportId: z.string().max(64).nullish(), eventId: z.string().max(64).nullish(), failureHandling: z.string().max(10).optional(), ruleSource: opt, rulebookId: z.string().max(64).nullish(), notes: opt }),
  z.object({ op: z.literal("remove-criterion"), id }),
  z.object({ op: z.literal("requirement"), id: z.string().max(64).nullish(), kind: z.string().max(20), name: z.string().max(200), description: opt, docType: z.string().max(40).nullish(), appliesTo: z.string().max(20).optional(), participantCategory: z.string().max(30).optional(), sportId: z.string().max(64).nullish(), eventId: z.string().max(64).nullish(), mandatory: z.boolean().optional(), deadline: z.string().max(20).nullish(), formats: opt, verification: z.string().max(10).optional(), ruleSource: opt, version: opt }),
  z.object({ op: z.literal("remove-requirement"), id }),
  z.object({ op: z.literal("deadline"), id: z.string().max(64).nullish(), kind: z.string().max(30), label: opt, at: z.string().max(20), eventId: z.string().max(64).nullish(), reason: opt }),
  z.object({ op: z.literal("remove-deadline"), id, reason: z.string().max(1000) }),
  z.object({ op: z.literal("event"), eventId: id, name: z.string().max(80).optional(), gender: z.string().max(10).optional(), ageCategoryId: z.string().max(64).nullish(), maxEntries: z.coerce.number().int().nullish(), rosterMin: z.coerce.number().int().nullish(), rosterMax: z.coerce.number().int().nullish(), substitutesMax: z.coerce.number().int().nullish(), active: z.boolean().optional() }),
  z.object({ op: z.literal("add-event"), sportId: id, name: z.string().max(80), gender: z.enum(["MALE", "FEMALE", "MIXED"]) }),
  z.object({ op: z.literal("age-cutoff"), date: z.string().max(10).nullable() }),
  z.object({ op: z.literal("fee"), fee: z.coerce.number().int().nullable() }),
  z.object({ op: z.literal("publish"), reason: opt, confirmImpact: z.boolean().optional() }),
  z.object({ op: z.literal("submit"), note: opt }),
  z.object({ op: z.literal("withdraw") }),
  z.object({ op: z.literal("decide"), decision: z.enum(["APPROVED", "REJECTED", "CHANGES_REQUESTED"]), comments: opt }),
  z.object({ op: z.literal("requires-approval"), on: z.boolean() }),
  z.object({ op: z.literal("form-field") }).passthrough(),
  z.object({ op: z.literal("remove-form-field"), id }),
  z.object({ op: z.literal("move-form-field"), id, dir: z.enum(["up", "down"]) }),
]);

/** ?problems=1 → readiness; ?export=1 → the published (or draft) configuration as a JSON download. */
export const GET = route<{ params: Promise<{ id: string }> }>(async (req, { params }) => {
  const { id: tid } = await params;
  const staff = await requireStaffApi(["ADMIN", "OFFICIAL", "MEDICAL", "COACH"]);
  if (!(await can(staff, "tournament_settings.view", { tournamentId: tid }))) throw new ApiError(404, "Tournament not found.");
  const u = new URL(req.url);
  if (u.searchParams.get("export")) {
    if (!(await can(staff, "tournament_settings.export", { tournamentId: tid }))) throw new ApiError(403, "You do not have permission to do this.");
    const which = u.searchParams.get("export") === "draft" ? { config: await buildSnapshot(tid), version: null, published: false } : await effectiveConfig(tid);
    await audit({ actor: staffActor(staff), action: "DATA_EXPORTED", entityType: "Tournament", entityId: tid, summary: `Tournament settings exported (${which.published ? `version ${which.version}` : "draft"})`, ip: clientIp(req) });
    return new Response(JSON.stringify(which, null, 2), { headers: { "Content-Type": "application/json", "Content-Disposition": `attachment; filename="tournament-settings-${tid}${which.version ? `-v${which.version}` : "-draft"}.json"`, "Cache-Control": "private, no-store" } });
  }
  return ok(await configProblems(tid));
});

/** Settings & rules of one tournament. Every operation checks its own permission for this tournament in the service. */
export const POST = route<{ params: Promise<{ id: string }> }>(async (req, { params }) => {
  const { id: tid } = await params;
  const staff = await requireStaffApi(["ADMIN", "OFFICIAL", "MEDICAL", "COACH"]);
  if (!(await can(staff, "tournament_settings.view", { tournamentId: tid }))) throw new ApiError(404, "Tournament not found.");
  const actor = { ...staffActor(staff), type: "STAFF" as const, id: staff.id, name: staff.name, role: staff.role };
  const ip = clientIp(req);
  const input = await parseJson(req, schema);
  try {
    switch (input.op) {
      case "section": return ok(await saveSection(tid, input.section, input.data, actor, ip));
      case "institution-role": await setInstitutionRole(tid, input.institutionId, input.role, input.add, actor, ip); break;
      case "governing-body": await linkGoverningBody(tid, input.governingBodyId, input, input.link, actor, ip); break;
      case "create-rulebook": { const { op: _op, ...data } = input; return ok({ id: (await createRulebook({ ...data, forTournamentId: tid }, actor, ip)).id }, { status: 201 }); }
      case "attach-rulebook": await attachRulebook(tid, input.rulebookId, input.sportId ?? null, actor, ip); break;
      case "confirm-rulebook": await confirmRulebook(tid, input.linkId, actor, ip); break;
      case "detach-rulebook": await detachRulebook(tid, input.linkId, input.reason, actor, ip); break;
      case "rule": { const { op: _op, id: rid, ...data } = input; await saveRule(tid, rid ?? null, data, actor, ip); break; }
      case "remove-rule": await removeRule(tid, input.id, actor, ip); break;
      case "move-rule": await moveRule(tid, input.id, input.dir, actor, ip); break;
      case "criterion": { const { op: _op, id: cid, ...data } = input; await saveCriterion(tid, cid ?? null, data, actor, ip); break; }
      case "remove-criterion": await removeCriterion(tid, input.id, actor, ip); break;
      case "requirement": { const { op: _op, id: rid, ...data } = input; await saveRequirement(tid, rid ?? null, data, actor, ip); break; }
      case "remove-requirement": await removeRequirement(tid, input.id, actor, ip); break;
      case "deadline": { const { op: _op, id: did, ...data } = input; await saveDeadline(tid, did ?? null, data, actor, ip); break; }
      case "remove-deadline": await removeDeadline(tid, input.id, input.reason, actor, ip); break;
      case "event": { const { op: _op, eventId, ...data } = input; return ok(await updateEventConfig(tid, eventId, data, actor, ip)); }
      case "add-event":
        if (!(await can(staff, "tournament_settings.manage_events", { tournamentId: tid }))) throw new ApiError(403, "You do not have permission to do this.");
        return ok({ id: (await addEvent(tid, input, actor, ip)).id }, { status: 201 });
      case "age-cutoff": await setAgeCutoff(tid, input.date, actor, ip); break;
      case "fee": await setEntryFee(tid, input.fee, actor, ip); break;
      case "publish": return ok(await publishConfig(tid, { reason: input.reason, confirmImpact: input.confirmImpact }, actor, ip));
      case "submit": await submitConfig(tid, input.note ?? null, actor, ip); break;
      case "withdraw": await withdrawConfig(tid, actor); break;
      case "decide": await decideConfig(tid, input.decision, input.comments ?? null, actor, ip); break;
      case "requires-approval": await setRequiresApproval(tid, input.on, actor, ip); break;
      case "form-field": { const { op: _op, ...data } = input as Record<string, unknown>; return ok(await saveFormField(tid, normaliseField(data), actor, ip)); }
      case "remove-form-field": await removeFormField(tid, input.id, actor, ip); break;
      case "move-form-field": await moveFormField(tid, input.id, input.dir, actor, ip); break;
    }
  } catch (e) {
    const x = e as ApiError & { impact?: unknown; changes?: unknown };
    if (e instanceof ApiError && x.impact) return Response.json({ error: e.message, impact: x.impact, changes: x.changes }, { status: 409 });
    throw e;
  }
  return ok({ ok: true });
});

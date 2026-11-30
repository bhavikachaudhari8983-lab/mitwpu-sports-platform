"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { AlertTriangle, ArrowLeft, ArrowRight, Check, Plus, Save, Send, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox, Field, Input, Select, Textarea, fieldA11y } from "@/components/ui/field";
import { Alert } from "@/components/ui/badge";
import { useToast } from "@/components/ui/toast";

type Opt = { value: string; label: string; hint?: string };

async function post(url: string, body: unknown) {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
  const json = res ? await res.json().catch(() => ({})) : { error: "Network error. Nothing was saved." };
  return { ok: !!res?.ok, status: res?.status ?? 0, json: json as Record<string, unknown> & { error?: string; fieldErrors?: Record<string, string> } };
}
function notifyText(n: unknown): string {
  if (!n || typeof n !== "object") return "";
  const x = n as { inApp?: number; emailStatus?: string; institutionEmailStatus?: string; institutionEmails?: number };
  const parts = [`${x.inApp ?? 0} athlete notice(s) in the portal`];
  parts.push(x.institutionEmailStatus === "NOT_CONFIGURED" ? "email not set up (nothing emailed)" : x.institutionEmailStatus === "DEMO" ? "demo mode: emails only logged" : x.institutionEmailStatus === "NO_RECIPIENTS" ? "no institution contacts to email" : `${x.institutionEmails ?? 0} institution email(s): ${String(x.institutionEmailStatus).toLowerCase()}`);
  return parts.join(" · ");
}

// ---------------------------------------------------------------- generic workflow form (manage page)
export type FieldSpec = { name: string; label: string; type: "text" | "textarea" | "date" | "datetime" | "select" | "checkbox"; options?: Opt[]; hint?: string; required?: boolean; value?: string | boolean };

/**
 * One lifecycle action: fields, an optional confirmation checkbox, conflict acknowledgement when the server reports
 * conflicts, and the notification result after success. Plain data in (rendered from server pages).
 */
export function ActionForm({ endpoint, op, fields, submitLabel, tone = "primary", confirmText, disabledReason, done, backTo }: { endpoint: string; op: string; fields: FieldSpec[]; submitLabel: string; tone?: "primary" | "danger"; confirmText?: string; disabledReason?: string | null; done: string; backTo: string }) {
  const router = useRouter();
  const toast = useToast();
  const [v, setV] = useState<Record<string, string | boolean>>(() => Object.fromEntries(fields.map((f) => [f.name, f.value ?? (f.type === "checkbox" ? false : "")])));
  const [confirm, setConfirm] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [conflicts, setConflicts] = useState<Record<string, unknown> | null>(null);
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const missing = fields.some((f) => f.required && f.type !== "checkbox" && !String(v[f.name] ?? "").trim());
  async function submit() {
    setBusy(true);
    const body: Record<string, unknown> = { op };
    for (const f of fields) {
      const val = v[f.name];
      body[f.name] = f.type === "checkbox" ? !!val : typeof val === "string" ? (val.trim() === "" ? (f.type === "date" || f.type === "datetime" ? null : undefined) : val.trim()) : val;
    }
    // Fields named "group.key" are sent as an object: e.g. eventDates.<eventId> → { eventDates: { <eventId>: date } }.
    for (const k of Object.keys(body)) {
      const dot = k.indexOf(".");
      if (dot < 1) continue;
      const g = k.slice(0, dot), sub = k.slice(dot + 1);
      const orig = fields.find((f) => f.name === k);
      const val = body[k];
      delete body[k];
      if (orig && String(orig.value ?? "") === String(val ?? "")) continue; // unchanged: not sent
      body[g] = { ...((body[g] as Record<string, unknown>) ?? {}), [sub]: val ?? null };
    }
    if (confirmText) body.confirm = confirm;
    if (conflicts && ack) body.acknowledgeConflicts = true;
    const r = await post(endpoint, body);
    setBusy(false);
    if (!r.ok) {
      setErrors(r.json.fieldErrors ?? {});
      if (r.json.conflicts) setConflicts(r.json.conflicts as Record<string, unknown>);
      toast.error("Not done", r.json.error ?? "Try again.");
      return;
    }
    const note = notifyText(r.json.notification);
    toast.success(done, note || undefined);
    setResult(note || null);
    router.push(backTo);
    router.refresh();
  }
  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      {fields.map((f) => (
        f.type === "checkbox" ? (
          <Checkbox key={f.name} id={`af-${f.name}`} label={f.label} checked={!!v[f.name]} onChange={(e) => setV({ ...v, [f.name]: e.target.checked })} />
        ) : (
          <Field key={f.name} id={`af-${f.name}`} label={`${f.label}${f.required ? "" : " (optional)"}`} hint={f.hint} error={errors[f.name]}>
            {f.type === "textarea" ? <Textarea {...fieldA11y(`af-${f.name}`, errors[f.name], !!f.hint)} rows={3} value={String(v[f.name] ?? "")} onChange={(e) => setV({ ...v, [f.name]: e.target.value })} />
              : f.type === "select" ? <Select {...fieldA11y(`af-${f.name}`, errors[f.name], !!f.hint)} value={String(v[f.name] ?? "")} onChange={(e) => setV({ ...v, [f.name]: e.target.value })}>{!f.required && <option value="">—</option>}{f.options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</Select>
                : <Input {...fieldA11y(`af-${f.name}`, errors[f.name], !!f.hint)} type={f.type === "datetime" ? "datetime-local" : f.type} value={String(v[f.name] ?? "")} onChange={(e) => setV({ ...v, [f.name]: e.target.value })} />}
          </Field>
        )
      ))}
      {conflicts && (
        <Alert tone="warning" icon={<AlertTriangle className="size-5" aria-hidden />} title="These dates conflict with existing records">
          <ul className="list-disc pl-5 text-small">
            {Number(conflicts.matchesOutside) > 0 && <li>{String(conflicts.matchesOutside)} scheduled match(es) fall outside the new dates. They are not moved automatically: reschedule them in match management.</li>}
            {Array.isArray(conflicts.eventsOutside) && conflicts.eventsOutside.length > 0 && <li>Event dates outside the new range: {(conflicts.eventsOutside as string[]).join(", ")}</li>}
            {Array.isArray(conflicts.overlapping) && (conflicts.overlapping as Array<{ name: string; venue: string }>).map((o, i) => <li key={i}>Overlaps {o.name} at {o.venue}</li>)}
          </ul>
          <Checkbox id="af-ack" label="I've reviewed these conflicts; save anyway" checked={ack} onChange={(e) => setAck(e.target.checked)} />
        </Alert>
      )}
      {confirmText && <Checkbox id="af-confirm" label={confirmText} checked={confirm} onChange={(e) => setConfirm(e.target.checked)} />}
      {errors.confirm && <p className="text-small text-danger-fg">{errors.confirm}</p>}
      {disabledReason && <Alert tone="warning">{disabledReason}</Alert>}
      {result && <p className="text-small text-muted">{result}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant={tone === "danger" ? "danger" : "primary"} loading={busy} disabled={!!disabledReason || missing || (!!confirmText && !confirm) || (!!conflicts && !ack)}>{submitLabel}</Button>
        <Link href={backTo} className="inline-flex min-h-11 items-center rounded-lg px-4 font-medium hover:bg-surface-2">Cancel</Link>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------- creation wizard
export type WizardInitial = Record<string, unknown> & { sportIds: string[]; additionalVenueIds: string[] };
export type WizardProps = {
  tournamentId: string | null;
  startStep: number;
  isAdmin: boolean;
  published: boolean;
  initial: WizardInitial;
  sports: Opt[];
  venues: Opt[];
  institutions: Opt[];
  categories: Opt[];
  competitionTypes: Opt[];
  scopes: Opt[];
  visibilities: Opt[];
  staff: Opt[];
  roles: Opt[];
  assignments: Array<{ id: string; label: string }>;
  events: Array<{ id: string; label: string }>;
  config: Record<string, string>;
  problems: string[];
  canPublish: boolean;
  canSubmit: boolean;
};
const STEPS = ["Basic information", "Competition", "Dates", "Venue", "Organiser & staff", "Configuration", "Review"];

/** Seven steps, each saved to the server; unsaved typing is kept in this browser until saved. */
export function TournamentWizard(p: WizardProps) {
  const router = useRouter();
  const toast = useToast();
  const [step, setStep] = useState(Math.min(Math.max(p.startStep, 1), 7));
  const storeKey = `tournament-wizard:${p.tournamentId ?? "new"}`;
  const [f, setF] = useState<WizardInitial>(p.initial);
  // Restore typing that wasn't saved (after the first render, so server and browser render the same HTML).
  useEffect(() => {
    try { const saved = window.localStorage.getItem(storeKey); if (saved) setF((cur) => ({ ...cur, ...JSON.parse(saved) })); } catch { /* ignore */ }
  }, [storeKey]);
  const [cfg, setCfg] = useState<Record<string, string>>(p.config);
  const [dirty, setDirty] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [dups, setDups] = useState<Array<{ id: string; name: string }> | null>(null);
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [assign, setAssign] = useState({ staffId: "", role: "ORGANIZER" });
  const [ev, setEv] = useState({ sportId: "", name: "", gender: "MIXED" });
  const first = useRef(true);
  useEffect(() => { if (first.current) { first.current = false; return; } setDirty(true); try { window.localStorage.setItem(storeKey, JSON.stringify(f)); } catch { /* storage full */ } }, [f, storeKey]);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (dirty) { e.preventDefault(); e.returnValue = ""; } };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.type === "checkbox" ? (e.target as HTMLInputElement).checked : e.target.value });
  const sv = (k: string) => String(f[k] ?? "");
  const ep = `/api/admin/tournaments/${p.tournamentId ?? "new"}/lifecycle`;

  const stepData: Record<number, () => Record<string, unknown>> = {
    1: () => ({ name: f.name, shortName: f.shortName, code: f.code, description: f.description, edition: f.edition, season: f.season, category: f.category, sportIds: f.sportIds }),
    2: () => ({ scope: f.scope, competitionType: f.competitionType, hostInstitutionId: f.hostInstitutionId, governingBody: f.governingBody, formatSummary: f.formatSummary }),
    3: () => ({ startDate: f.startDate, endDate: f.endDate, registrationOpensAt: f.registrationOpensAt, registrationClosesAt: f.registrationClosesAt, timezone: f.timezone, hasRegistration: f.hasRegistration !== false }),
    4: () => ({ primaryVenueId: f.primaryVenueId, additionalVenueIds: f.additionalVenueIds, venueDetails: f.venueDetails, venueText: f.venueText }),
    5: () => ({}),
    6: () => ({ visibility: f.visibility, requiresApproval: !!f.requiresApproval, participantLimit: f.participantLimit === "" ? null : f.participantLimit, teamLimit: f.teamLimit === "" ? null : f.teamLimit }),
    7: () => ({}),
  };
  async function save(next: number | "stay" | "done") {
    if (p.published && (step === 3 || step === 4)) { setStep(typeof next === "number" ? next : step); return; }
    setBusy("save");
    const r = await post(ep, { op: "wizard", step, data: stepData[step](), acknowledgeDuplicates: ack });
    if (r.ok && step === 6) {
      const c = await post(ep, { op: "config", config: Object.fromEntries(Object.entries(cfg).map(([k, val]) => [k, k === "entryFee" ? (val === "" ? null : Number(val)) : val || null])) });
      if (!c.ok) { setBusy(null); setErrors(c.json.fieldErrors ?? {}); toast.error("Configuration not saved", c.json.error ?? ""); return; }
    }
    setBusy(null);
    if (!r.ok) {
      setErrors(r.json.fieldErrors ?? {});
      if (r.json.candidates) setDups(r.json.candidates as Array<{ id: string; name: string }>);
      toast.error("Not saved", r.json.error ?? "Try again.");
      return;
    }
    setErrors({});
    setDirty(false);
    try { window.localStorage.removeItem(storeKey); } catch { /* ignore */ }
    toast.success("Saved");
    const id = (r.json.id as string) ?? p.tournamentId;
    if (!p.tournamentId && id) { router.replace(`/admin/tournaments/${id}/edit?step=${typeof next === "number" ? next : 1}`); return; }
    if (next === "done") router.push(`/admin/tournaments/${id}`);
    else if (typeof next === "number") setStep(next);
    router.refresh();
  }
  async function action(body: Record<string, unknown>, key: string, ok: string) {
    setBusy(key);
    const r = await post(ep, body);
    setBusy(null);
    if (!r.ok) { setErrors(r.json.fieldErrors ?? {}); toast.error("Not done", r.json.error ?? ""); return false; }
    toast.success(ok, notifyText(r.json.notification) || undefined);
    router.refresh();
    return true;
  }
  const toggle = (k: "sportIds" | "additionalVenueIds", val: string, on: boolean) => setF({ ...f, [k]: on ? [...f[k], val] : f[k].filter((x) => x !== val) });
  const chosenSports = useMemo(() => p.sports.filter((s) => f.sportIds.includes(s.value)), [p.sports, f.sportIds]);

  return (
    <div className="space-y-6">
      <ol className="flex flex-wrap gap-2" aria-label="Steps">
        {STEPS.map((label, i) => (
          <li key={label}>
            <button type="button" disabled={!p.tournamentId && i > 0} onClick={() => setStep(i + 1)} aria-current={step === i + 1 ? "step" : undefined}
              className={`rounded-full px-3 py-1.5 text-small font-medium ${step === i + 1 ? "bg-tint text-tint-fg" : "border border-border hover:bg-surface-2 disabled:opacity-50"}`}>{i + 1}. {label}</button>
          </li>
        ))}
      </ol>
      {dirty && <p className="text-small text-muted">Unsaved changes are kept in this browser until you save.</p>}
      <div className="rounded-xl border border-border bg-surface p-4 sm:p-6">
        {step === 1 && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="w-name" label="Official tournament name" error={errors.name} required className="sm:col-span-2"><Input {...fieldA11y("w-name", errors.name)} value={sv("name")} onChange={set("name")} /></Field>
            {dups && dups.length > 0 && (
              <Alert tone="warning" title="A tournament with this name already exists this season" className="sm:col-span-2">
                <ul className="list-disc pl-5 text-small">{dups.map((d) => <li key={d.id}><Link className="underline" href={`/admin/tournaments/${d.id}`} target="_blank">{d.name}</Link></li>)}</ul>
                <Checkbox id="w-ack" label="This is a different tournament" checked={ack} onChange={(e) => setAck(e.target.checked)} />
              </Alert>
            )}
            <Field id="w-short" label="Short name"><Input id="w-short" value={sv("shortName")} onChange={set("shortName")} /></Field>
            <Field id="w-code" label="Tournament code" hint="Generated if left empty, e.g. MWS-2027-HIU" error={errors.code}><Input {...fieldA11y("w-code", errors.code, true)} value={sv("code")} onChange={set("code")} className="font-mono uppercase" /></Field>
            <Field id="w-season" label="Season" hint="e.g. 2027-28" error={errors.season} required><Input {...fieldA11y("w-season", errors.season, true)} value={sv("season")} onChange={set("season")} /></Field>
            <Field id="w-edition" label="Edition / year"><Input id="w-edition" value={sv("edition")} onChange={set("edition")} placeholder="e.g. 5th edition" /></Field>
            <Field id="w-cat" label="Category" error={errors.category}><Select {...fieldA11y("w-cat", errors.category)} value={sv("category")} onChange={set("category")}><option value="">Choose…</option>{p.categories.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</Select></Field>
            <Field id="w-desc" label="Description" className="sm:col-span-2"><Textarea id="w-desc" rows={3} value={sv("description")} onChange={set("description")} /></Field>
            <fieldset className="sm:col-span-2"><legend className="font-semibold">Sport(s)</legend>{errors.sportIds && <p className="text-small text-danger-fg">{errors.sportIds}</p>}
              <div className="mt-2 grid gap-1 sm:grid-cols-3">{p.sports.map((s) => <Checkbox key={s.value} id={`w-sp-${s.value}`} label={s.label} checked={f.sportIds.includes(s.value)} onChange={(e) => toggle("sportIds", s.value, e.target.checked)} />)}</div>
            </fieldset>
          </div>
        )}
        {step === 2 && (
          <div className="grid gap-4 sm:grid-cols-2">
            <p className="text-small text-muted sm:col-span-2">These are separate on purpose: who may take part, who hosts, who governs and the format don&apos;t decide each other.</p>
            <Field id="w-scope" label="Participation scope" error={errors.scope} required><Select {...fieldA11y("w-scope", errors.scope)} value={sv("scope")} onChange={set("scope")}>{p.scopes.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</Select></Field>
            <Field id="w-ct" label="Competition type"><Select id="w-ct" value={sv("competitionType")} onChange={set("competitionType")}><option value="">—</option>{p.competitionTypes.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</Select></Field>
            <Field id="w-host" label="Host institution" hint="From the institution registry" error={errors.hostInstitutionId}><Select {...fieldA11y("w-host", errors.hostInstitutionId, true)} value={sv("hostInstitutionId")} onChange={set("hostInstitutionId")}><option value="">Not set</option>{p.institutions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</Select></Field>
            <Field id="w-gov" label="Governing body (if any)" hint="e.g. AIU"><Input id="w-gov" value={sv("governingBody")} onChange={set("governingBody")} /></Field>
            <Field id="w-fmt" label="Format (overall)" hint="Each event still sets its own format" className="sm:col-span-2"><Input id="w-fmt" value={sv("formatSummary")} onChange={set("formatSummary")} placeholder="e.g. League stage then knockout" /></Field>
          </div>
        )}
        {step === 3 && (p.published ? (
          <p>Dates of a published tournament change through <Link className="underline" href={`/admin/tournaments/${p.tournamentId}/manage?action=change-dates`}>Change dates</Link>, so the old dates and the reason are kept.</p>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="w-start" label="Start date" error={errors.startDate}><Input {...fieldA11y("w-start", errors.startDate)} type="date" value={sv("startDate")} onChange={set("startDate")} /></Field>
            <Field id="w-end" label="End date" error={errors.endDate}><Input {...fieldA11y("w-end", errors.endDate)} type="date" value={sv("endDate")} onChange={set("endDate")} /></Field>
            <Checkbox id="w-hasreg" className="sm:col-span-2" label="Participants register through the platform (switch off for e.g. an invitational with fixed squads)" checked={f.hasRegistration !== false} onChange={(e) => setF({ ...f, hasRegistration: e.target.checked })} />
            {f.hasRegistration !== false && (<>
              <Field id="w-ro" label="Registration opens" error={errors.registrationOpensAt}><Input {...fieldA11y("w-ro", errors.registrationOpensAt)} type="datetime-local" value={sv("registrationOpensAt")} onChange={set("registrationOpensAt")} /></Field>
              <Field id="w-rc" label="Registration deadline" error={errors.registrationClosesAt}><Input {...fieldA11y("w-rc", errors.registrationClosesAt)} type="datetime-local" value={sv("registrationClosesAt")} onChange={set("registrationClosesAt")} /></Field>
            </>)}
            <Field id="w-tz" label="Time zone" hint="Times above are in this zone" error={errors.timezone}><Input {...fieldA11y("w-tz", errors.timezone, true)} value={sv("timezone")} onChange={set("timezone")} /></Field>
          </div>
        ))}
        {step === 4 && (p.published ? (
          <p>Venues of a published tournament change through <Link className="underline" href={`/admin/tournaments/${p.tournamentId}/manage?action=venue`}>Change venue</Link>, with a reason and history.</p>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="w-pv" label="Main venue" hint={p.venues.length ? undefined : "No venues yet: add them in Venues & courts"}><Select id="w-pv" value={sv("primaryVenueId")} onChange={set("primaryVenueId")}><option value="">Not set</option>{p.venues.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</Select></Field>
            <Field id="w-vd" label="Main venue details"><Input id="w-vd" value={sv("venueDetails")} onChange={set("venueDetails")} placeholder="Gate, parking, halls used" /></Field>
            <fieldset className="sm:col-span-2"><legend className="font-semibold">Additional venues</legend><div className="mt-2 grid gap-1 sm:grid-cols-3">{p.venues.filter((v) => v.value !== f.primaryVenueId).map((v) => <Checkbox key={v.value} id={`w-av-${v.value}`} label={v.label} checked={f.additionalVenueIds.includes(v.value)} onChange={(e) => toggle("additionalVenueIds", v.value, e.target.checked)} />)}</div></fieldset>
            <Field id="w-vt" label="Venue information for the public page" className="sm:col-span-2"><Textarea id="w-vt" rows={2} value={sv("venueText")} onChange={set("venueText")} /></Field>
          </div>
        ))}
        {step === 5 && (
          <div className="space-y-4">
            <p className="text-small text-muted">Roles apply to this tournament only. Publishing needs a tournament administrator or organiser.</p>
            {!p.tournamentId ? <p>Save step 1 first.</p> : (<>
              <ul className="divide-y divide-border rounded-lg border border-border">
                {p.assignments.length === 0 && <li className="p-3 text-small text-muted">No staff yet.</li>}
                {p.assignments.map((a) => <li key={a.id} className="flex items-center justify-between gap-2 p-3"><span>{a.label}</span><Button size="sm" variant="ghost" icon={<X className="size-4" aria-hidden />} onClick={() => { const reason = window.prompt("Why remove this role? (kept in the history)"); if (reason && reason.trim().length >= 3) void action({ op: "revoke-staff", assignmentId: a.id, reason }, `rv-${a.id}`, "Role removed"); }}>Remove</Button></li>)}
              </ul>
              <div className="flex flex-wrap items-end gap-2">
                <Field id="w-as" label="Staff member"><Select id="w-as" value={assign.staffId} onChange={(e) => setAssign({ ...assign, staffId: e.target.value })}><option value="">Choose…</option>{p.staff.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}</Select></Field>
                <Field id="w-ar" label="Role"><Select id="w-ar" value={assign.role} onChange={(e) => setAssign({ ...assign, role: e.target.value })}>{p.roles.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}</Select></Field>
                <Button icon={<Plus className="size-4" aria-hidden />} disabled={!assign.staffId} loading={busy === "assign"} onClick={() => void action({ op: "assign-staff", staffId: assign.staffId, role: assign.role }, "assign", "Assigned")}>Assign</Button>
              </div>
            </>)}
          </div>
        )}
        {step === 6 && (
          <div className="grid gap-4 sm:grid-cols-2">
            <fieldset className="sm:col-span-2"><legend className="font-semibold">Visibility</legend>
              {p.visibilities.map((o) => (
                <label key={o.value} className="mt-2 flex cursor-pointer items-start gap-3 rounded-lg border border-border p-3">
                  <input type="radio" name="w-vis" value={o.value} checked={sv("visibility") === o.value} onChange={set("visibility")} className="mt-1" />
                  <span><span className="font-semibold">{o.label}</span><span className="block text-small text-muted">{o.hint}</span></span>
                </label>
              ))}
            </fieldset>
            {p.isAdmin && <Checkbox id="w-appr" className="sm:col-span-2" label="Needs approval by a platform administrator before publishing" checked={!!f.requiresApproval} onChange={(e) => setF({ ...f, requiresApproval: e.target.checked })} />}
            <Field id="w-pl" label="Participant limit" error={errors.participantLimit}><Input {...fieldA11y("w-pl", errors.participantLimit)} inputMode="numeric" value={sv("participantLimit")} onChange={set("participantLimit")} /></Field>
            <Field id="w-tl" label="Team limit" error={errors.teamLimit}><Input {...fieldA11y("w-tl", errors.teamLimit)} inputMode="numeric" value={sv("teamLimit")} onChange={set("teamLimit")} /></Field>
            <Field id="w-docs" label="Required documents" hint="Comma-separated, e.g. BONAFIDE,COLLEGE_ID" error={errors.requiredDocs} className="sm:col-span-2"><Input {...fieldA11y("w-docs", errors.requiredDocs, true)} value={cfg.requiredDocs ?? ""} onChange={(e) => setCfg({ ...cfg, requiredDocs: e.target.value })} className="font-mono" /></Field>
            <Field id="w-rules" label="Rules" className="sm:col-span-2"><Textarea id="w-rules" rows={3} value={cfg.rulesText ?? ""} onChange={(e) => setCfg({ ...cfg, rulesText: e.target.value })} /></Field>
            <Field id="w-cn" label="Contact person"><Input id="w-cn" value={cfg.contactName ?? ""} onChange={(e) => setCfg({ ...cfg, contactName: e.target.value })} /></Field>
            <Field id="w-ce" label="Contact email" error={errors.contactEmail}><Input {...fieldA11y("w-ce", errors.contactEmail)} type="email" value={cfg.contactEmail ?? ""} onChange={(e) => setCfg({ ...cfg, contactEmail: e.target.value })} /></Field>
            <Field id="w-oc" label="Organising committee" hint="One person per line" className="sm:col-span-2"><Textarea id="w-oc" rows={2} value={cfg.organisingCommittee ?? ""} onChange={(e) => setCfg({ ...cfg, organisingCommittee: e.target.value })} /></Field>
            {p.tournamentId && (
              <div className="space-y-2 sm:col-span-2">
                <p className="font-semibold">Events</p>
                {p.events.length ? <ul className="list-disc pl-5 text-small">{p.events.map((e) => <li key={e.id}>{e.label}</li>)}</ul> : <p className="text-small text-muted">No events yet. Publishing needs at least one.</p>}
                <div className="flex flex-wrap items-end gap-2">
                  <Field id="w-es" label="Sport"><Select id="w-es" value={ev.sportId} onChange={(e) => setEv({ ...ev, sportId: e.target.value })}><option value="">Choose…</option>{(chosenSports.length ? chosenSports : p.sports).map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}</Select></Field>
                  <Field id="w-en" label="Event name"><Input id="w-en" value={ev.name} onChange={(e) => setEv({ ...ev, name: e.target.value })} placeholder="e.g. Men's singles" /></Field>
                  <Field id="w-eg" label="Category"><Select id="w-eg" value={ev.gender} onChange={(e) => setEv({ ...ev, gender: e.target.value })}><option value="MALE">Men</option><option value="FEMALE">Women</option><option value="MIXED">Mixed / open</option></Select></Field>
                  <Button variant="outline" icon={<Plus className="size-4" aria-hidden />} disabled={!ev.sportId || ev.name.trim().length < 2} loading={busy === "event"} onClick={async () => { if (await action({ op: "add-event", ...ev }, "event", "Event added")) setEv({ ...ev, name: "" }); }}>Add event</Button>
                </div>
              </div>
            )}
          </div>
        )}
        {step === 7 && (
          <div className="space-y-4">
            <dl className="grid gap-3 sm:grid-cols-2">
              {[["Name", sv("name")], ["Code", sv("code") || "(generated)"], ["Season / edition", `${sv("season")} ${sv("edition")}`], ["Category", p.categories.find((c) => c.value === f.category)?.label ?? "—"],
                ["Sport(s)", chosenSports.map((s) => s.label).join(", ") || "—"], ["Participation", p.scopes.find((s) => s.value === f.scope)?.label ?? "—"], ["Host", p.institutions.find((i) => i.value === f.hostInstitutionId)?.label ?? "—"],
                ["Governing body", sv("governingBody") || "—"], ["Dates", `${sv("startDate") || "?"} to ${sv("endDate") || "?"}`], ["Registration", f.hasRegistration === false ? "Not used" : `${sv("registrationOpensAt") || "?"} → ${sv("registrationClosesAt") || "?"}`],
                ["Main venue", p.venues.find((v) => v.value === f.primaryVenueId)?.label ?? "—"], ["Visibility", p.visibilities.find((v) => v.value === f.visibility)?.label ?? "—"], ["Approval", f.requiresApproval ? "Required" : "Not required"],
                ["Staff", p.assignments.map((a) => a.label).join("; ") || "—"], ["Events", String(p.events.length)]].map(([k, val]) => (
                <div key={k}><dt className="text-small text-muted">{k}</dt><dd className="font-medium">{val}</dd></div>
              ))}
            </dl>
            {p.problems.length > 0 ? <Alert tone="warning" title="Still needed before publishing">{p.problems.join("; ")}.</Alert> : <Alert tone="success">Everything needed for publishing is in place.</Alert>}
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" icon={<Save className="size-4" aria-hidden />} onClick={() => router.push(`/admin/tournaments/${p.tournamentId}`)}>Save as draft and close</Button>
              {p.canSubmit && <Button icon={<Send className="size-4" aria-hidden />} disabled={p.problems.length > 0} loading={busy === "submit"} onClick={async () => { if (await action({ op: "submit" }, "submit", "Submitted for approval")) router.push(`/admin/tournaments/${p.tournamentId}`); }}>Submit for approval</Button>}
              {p.canPublish && <Button icon={<Check className="size-4" aria-hidden />} disabled={p.problems.length > 0} loading={busy === "publish"} onClick={async () => { if (await action({ op: "publish" }, "publish", "Published")) router.push(`/admin/tournaments/${p.tournamentId}`); }}>Publish</Button>}
            </div>
          </div>
        )}
      </div>
      {step < 7 && (
        <div className="flex flex-wrap gap-2">
          {step > 1 && <Button variant="ghost" icon={<ArrowLeft className="size-4" aria-hidden />} onClick={() => setStep(step - 1)}>Back</Button>}
          <Button icon={<ArrowRight className="size-4" aria-hidden />} loading={busy === "save"} onClick={() => void save(step + 1)}>Save and continue</Button>
          {p.tournamentId && <Button variant="outline" icon={<Save className="size-4" aria-hidden />} loading={busy === "save"} onClick={() => void save("done")}>Save and close</Button>}
        </div>
      )}
    </div>
  );
}

/** Logo / banner upload with preview (images only, checked again on the server). */
export function TournamentImageUpload({ tournamentId, kind, current, canEdit }: { tournamentId: string; kind: "logo" | "banner"; current: string | null; canEdit: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [v, setV] = useState(0);
  async function upload(file: File) {
    if (file.size > 3 * 1024 * 1024) return toast.error("Too large", "The limit is 3 MB.");
    const fd = new FormData();
    fd.set("file", file);
    fd.set("kind", kind);
    setBusy(true);
    const res = await fetch(`/api/admin/tournaments/${tournamentId}/image`, { method: "POST", body: fd }).catch(() => null);
    setBusy(false);
    const json = res ? await res.json().catch(() => ({})) : {};
    if (!res?.ok) return toast.error("Not uploaded", json.error ?? "Network error. Nothing was saved.");
    toast.success(kind === "logo" ? "Logo updated" : "Banner updated");
    setV((x) => x + 1);
    router.refresh();
  }
  return (
    <div className="space-y-2">
      <p className="text-small font-semibold">{kind === "logo" ? "Logo" : "Banner"}</p>
      {/* eslint-disable-next-line @next/next/no-img-element -- permission-checked image route; the optimiser would fetch without the viewer's session */}
      {current ? <img src={`${current}&v=${v}`} alt={kind === "logo" ? "Tournament logo" : "Tournament banner"} className={kind === "logo" ? "size-20 rounded-lg border border-border object-contain bg-white" : "h-24 w-full rounded-lg border border-border object-cover"} /> : <p className="text-small text-muted">None yet.</p>}
      {canEdit && (<>
        <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" aria-label={`Choose a ${kind}`} onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); e.target.value = ""; }} />
        <Button size="sm" variant="outline" loading={busy} onClick={() => input.current?.click()}>{current ? "Replace" : "Upload"} {kind}</Button>
      </>)}
    </div>
  );
}

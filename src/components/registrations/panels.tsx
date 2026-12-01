"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Send, Upload, UserPlus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox, Field, Input, Select, Textarea, fieldA11y } from "@/components/ui/field";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/components/ui/toast";
import { FieldInput, shape, type SField } from "@/components/tournaments/settings-panels";

type Values = Record<string, unknown>;
async function post(url: string, body: unknown) {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
  const json = (res ? await res.json().catch(() => ({})) : { error: "Network error: nothing was saved. Check your connection and try again." }) as Record<string, unknown> & { error?: string; fieldErrors?: Record<string, string> };
  return { ok: !!res?.ok, status: res?.status ?? 0, json };
}

/** A button that either acts at once (with an optional confirm) or opens a small form for a reason / details. */
export function InlineAction({ endpoint, body, label, done, fields, variant = "outline", confirmText, goTo, disabled }: { endpoint: string; body: Values; label: string; done: string; fields?: SField[]; variant?: "primary" | "outline" | "ghost" | "danger"; confirmText?: string; goTo?: string; disabled?: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [v, setV] = useState<Values>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  async function run(extra: Values) {
    setBusy(true);
    const r = await post(endpoint, { ...body, ...extra });
    setBusy(false);
    if (!r.ok) { setErrors(r.json.fieldErrors ?? {}); toast.error("Not done", r.json.error ?? ""); return; }
    setErrors({}); setOpen(false); setV({});
    toast.success(done);
    if (goTo) router.push(goTo); else router.refresh();
  }
  if (!fields?.length) return <Button size="sm" variant={variant} loading={busy} disabled={disabled} onClick={() => { if (confirmText && !window.confirm(confirmText)) return; void run({}); }}>{label}</Button>;
  if (!open) return <Button size="sm" variant={variant} disabled={disabled} onClick={() => setOpen(true)}>{label}</Button>;
  return (
    <form className="grid w-full gap-3 rounded-lg border border-border p-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); void run(shape(fields, v)); }}>
      {fields.map((f) => <FieldInput key={f.name} f={f} v={v} set={(k, x) => setV((c) => ({ ...c, [k]: x }))} err={errors[f.name]} idp={`${String(body.op)}-${label}`} />)}
      <div className="flex gap-2 sm:col-span-2"><Button type="submit" size="sm" variant={variant === "danger" ? "danger" : "primary"} loading={busy}>{label}</Button><Button type="button" size="sm" variant="ghost" icon={<X className="size-4" aria-hidden />} onClick={() => setOpen(false)}>Cancel</Button></div>
    </form>
  );
}

// ---------------------------------------------------------------- applicant: the dynamic form
export type FormFieldDef = { key: string; label: string; description: string | null; fieldType: string; required: boolean; options: string[]; validation: Record<string, unknown> };
export function DynamicForm({ kind, id, fields, answers, editable, lockedKeys }: { kind: "entry" | "team"; id: string; fields: FormFieldDef[]; answers: Values; editable: boolean; lockedKeys?: string[] | null }) {
  const router = useRouter();
  const toast = useToast();
  const shown = fields.filter((f) => f.fieldType !== "FILE");
  const [v, setV] = useState<Values>(() => Object.fromEntries(shown.map((f) => [f.key, answers[f.key] ?? (f.fieldType === "MULTI_SELECT" ? [] : f.fieldType === "CHECKBOX" || f.fieldType === "DECLARATION" ? false : "")])));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  if (!shown.length) return null;
  const can = (k: string) => editable && (!lockedKeys || lockedKeys.includes(k));
  const set = (k: string, x: unknown) => setV((c) => ({ ...c, [k]: x }));
  return (
    <form className="space-y-3" onSubmit={async (e) => {
      e.preventDefault();
      const answersOut: Values = {};
      for (const f of shown) if (can(f.key)) answersOut[f.key] = f.fieldType === "NUMBER" && v[f.key] !== "" ? Number(v[f.key]) : v[f.key] === "" ? null : v[f.key];
      setBusy(true);
      const r = await post("/api/registrations", { op: "answers", kind, id, answers: answersOut });
      setBusy(false);
      if (!r.ok) { setErrors(r.json.fieldErrors ?? {}); toast.error("Not saved", r.json.error ?? ""); return; }
      setErrors({}); toast.success("Saved", "Your answers are saved. You can come back and finish later."); router.refresh();
    }}>
      <div className="grid gap-3 sm:grid-cols-2">
        {shown.map((f) => {
          const fid = `q-${f.key}`, err = errors[f.key], dis = !can(f.key);
          const lbl = `${f.label}${f.required ? "" : " (optional)"}`;
          if (f.fieldType === "CHECKBOX" || f.fieldType === "DECLARATION") return <div key={f.key} className="sm:col-span-2"><Checkbox id={fid} label={f.fieldType === "DECLARATION" ? `I confirm: ${f.label}` : lbl} checked={!!v[f.key]} disabled={dis} onChange={(e) => set(f.key, e.target.checked)} />{f.description && <p className="text-small text-muted">{f.description}</p>}{err && <p className="text-small text-danger-fg">{err}</p>}</div>;
          if (f.fieldType === "MULTI_SELECT" || f.fieldType === "RADIO") {
            const cur = v[f.key];
            return <fieldset key={f.key} className="sm:col-span-2" disabled={dis}><legend className="text-small font-medium">{lbl}</legend>{f.description && <p className="text-small text-muted">{f.description}</p>}{err && <p className="text-small text-danger-fg">{err}</p>}
              <div className="mt-1 grid gap-1 sm:grid-cols-3">{f.options.map((o) => f.fieldType === "RADIO"
                ? <label key={o} className="flex items-center gap-2 text-small"><input type="radio" name={fid} checked={cur === o} onChange={() => set(f.key, o)} /> {o}</label>
                : <Checkbox key={o} id={`${fid}-${o}`} label={o} checked={((cur as string[]) ?? []).includes(o)} onChange={(e) => set(f.key, e.target.checked ? [...((cur as string[]) ?? []), o] : ((cur as string[]) ?? []).filter((x) => x !== o))} />)}</div></fieldset>;
          }
          return (
            <Field key={f.key} id={fid} label={lbl} hint={f.description ?? undefined} error={err} className={f.fieldType === "LONG_TEXT" ? "sm:col-span-2" : undefined}>
              {f.fieldType === "LONG_TEXT" ? <Textarea {...fieldA11y(fid, err, !!f.description)} rows={3} disabled={dis} value={String(v[f.key] ?? "")} onChange={(e) => set(f.key, e.target.value)} />
                : f.fieldType === "SELECT" ? <Select {...fieldA11y(fid, err, !!f.description)} disabled={dis} value={String(v[f.key] ?? "")} onChange={(e) => set(f.key, e.target.value)}><option value="">—</option>{f.options.map((o) => <option key={o} value={o}>{o}</option>)}</Select>
                  : <Input {...fieldA11y(fid, err, !!f.description)} disabled={dis} type={f.fieldType === "DATE" ? "date" : f.fieldType === "EMAIL" ? "email" : f.fieldType === "PHONE" ? "tel" : "text"} inputMode={f.fieldType === "NUMBER" ? "decimal" : undefined} value={String(v[f.key] ?? "")} onChange={(e) => set(f.key, e.target.value)} />}
            </Field>
          );
        })}
      </div>
      {editable && <Button type="submit" size="sm" loading={busy} icon={<Check className="size-4" aria-hidden />}>Save answers</Button>}
    </form>
  );
}

export type DocLineView = { key: string; label: string; requirementId: string | null; fieldKey: string | null; mandatory: boolean; formats: string | null; fromProfile: boolean; doc: { id: string; originalName: string; status: string; reviewNote: string | null } | null; history: number };
export function DocumentList({ kind, id, lines, uploadable }: { kind: "entry" | "team"; id: string; lines: DocLineView[]; uploadable: string[] | "all" | null }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const refs = useRef<Record<string, HTMLInputElement | null>>({});
  if (!lines.length) return <p className="text-small text-muted">This registration asks for no documents.</p>;
  async function upload(l: DocLineView, file: File) {
    if (file.size > 10 * 1024 * 1024) return toast.error("Too large", "The file is larger than 10 MB.");
    setBusy(l.key);
    const fd = new FormData();
    fd.set("file", file);
    if (l.requirementId) fd.set("requirementId", l.requirementId);
    if (l.fieldKey) fd.set("fieldKey", l.fieldKey);
    const res = await fetch(`/api/registrations/${kind}/${id}/documents`, { method: "POST", body: fd }).catch(() => null);
    setBusy(null);
    const json = res ? await res.json().catch(() => ({})) : { error: "Network error: the file wasn't uploaded. Try again." };
    if (!res?.ok) return toast.error("Not uploaded", (json as { error?: string }).error ?? "");
    toast.success("Uploaded", l.label);
    router.refresh();
  }
  return (
    <ul className="divide-y divide-border rounded-xl border border-border">
      {lines.map((l) => {
        const can = uploadable === "all" || (uploadable ?? []).includes(l.requirementId ?? l.fieldKey ?? "");
        return (
          <li key={l.key} className="flex flex-wrap items-center justify-between gap-2 p-3">
            <div className="min-w-0">
              <p className="font-semibold">{l.label} {l.mandatory ? <Badge tone="neutral">Required</Badge> : <Badge tone="neutral">Optional</Badge>}</p>
              <p className="text-small text-muted">
                {l.fromProfile ? "Provided in your athlete profile" : l.doc ? <>Uploaded: <a className="underline underline-offset-4" href={`/api/registration-docs/${l.doc.id}`} target="_blank" rel="noreferrer">{l.doc.originalName}</a> · {l.doc.status === "ACCEPTED" ? "accepted" : l.doc.status === "REJECTED" ? "rejected — upload a new file" : "waiting for review"}{l.history > 1 ? ` · ${l.history - 1} earlier version(s) kept` : ""}</> : "Not uploaded yet"}
                {l.formats ? `. Accepted: ${l.formats}.` : ". PDF, JPG, PNG or WEBP, up to 10 MB."}
              </p>
              {l.doc?.status === "REJECTED" && l.doc.reviewNote && <p className="text-small text-danger-fg">Reviewer: {l.doc.reviewNote}</p>}
            </div>
            {can && <>
              <input ref={(el) => { refs.current[l.key] = el; }} type="file" accept="application/pdf,image/jpeg,image/png,image/webp" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void upload(l, f); }} />
              <Button size="sm" variant="outline" loading={busy === l.key} icon={<Upload className="size-4" aria-hidden />} onClick={() => refs.current[l.key]?.click()}>{l.doc ? "Replace" : "Upload"}</Button>
            </>}
          </li>
        );
      })}
    </ul>
  );
}

export function SubmitPanel({ kind, id, status, problems, canSubmit, canResubmit, canWithdraw, withdrawalRequested }: { kind: "entry" | "team"; id: string; status: string; problems: Record<string, string>; canSubmit: boolean; canResubmit: boolean; canWithdraw: boolean; withdrawalRequested: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [response, setResponse] = useState("");
  const list = Object.values(problems);
  const draft = status === "DRAFT" || status === "STARTED";
  async function send(body: Values, done: string) {
    setBusy(true);
    const r = await post("/api/registrations", body);
    setBusy(false);
    if (!r.ok) return toast.error("Not sent", r.json.error ?? "");
    toast.success(done, r.json.waitlisted ? "Capacity was reached, so you're on the waitlist." : "");
    router.refresh();
  }
  return (
    <div className="space-y-3 rounded-xl border border-border p-4">
      {(draft || status === "CORRECTION_REQUESTED") && (list.length
        ? <div><p className="font-semibold">Still needed before you can {draft ? "submit" : "resubmit"}:</p><ul className="ml-5 list-disc text-small">{list.map((p) => <li key={p}>{p}</li>)}</ul></div>
        : <p className="text-small text-success-fg">Everything required is filled in.</p>)}
      {draft && canSubmit && <Button loading={busy} disabled={list.length > 0} icon={<Send className="size-4" aria-hidden />} onClick={() => { if (window.confirm("Submit this registration? Submitting doesn't approve it: the organisers review it first.")) void send({ op: "submit", kind, id }, "Submitted"); }}>Submit registration</Button>}
      {status === "CORRECTION_REQUESTED" && canResubmit && (
        <div className="space-y-2">
          <Field id="resubmit-response" label="What did you change? (the reviewer sees this)"><Textarea id="resubmit-response" rows={2} value={response} onChange={(e) => setResponse(e.target.value)} /></Field>
          <Button loading={busy} disabled={list.length > 0 || response.trim().length < 2} icon={<Send className="size-4" aria-hidden />} onClick={() => void send({ op: "resubmit", kind, id, response }, "Resubmitted")}>Resubmit</Button>
        </div>
      )}
      {canWithdraw && !["WITHDRAWN", "CANCELLED", "REJECTED", "DISQUALIFIED"].includes(status) && !withdrawalRequested && (
        <InlineAction endpoint="/api/registrations" body={{ op: "withdraw", kind, id }} label={draft ? "Discard this draft" : "Withdraw"} done={draft ? "Draft discarded" : "Done"} variant="danger" fields={[{ name: "reason", label: draft ? "Why are you discarding it?" : "Why are you withdrawing?", type: "textarea", required: true }]} />
      )}
      {withdrawalRequested && <p className="text-small text-warning-fg">You asked to withdraw. The organiser will decide.</p>}
    </div>
  );
}

export function DeclarationList({ kind, id, needed, accepted, editable }: { kind: "entry" | "team"; id: string; needed: Array<{ id: string; name: string; description: string | null; mandatory: boolean }>; accepted: string[]; editable: boolean }) {
  if (!needed.length) return null;
  return (
    <ul className="divide-y divide-border rounded-xl border border-border">
      {needed.map((d) => (
        <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
          <div><p className="font-semibold">{d.name} {d.mandatory && <Badge tone="neutral">Required</Badge>}</p>{d.description && <p className="text-small text-muted">{d.description}</p>}</div>
          {accepted.includes(d.id) ? <Badge tone="success">Accepted</Badge> : editable ? <InlineAction endpoint="/api/registrations" body={{ op: "declare", kind, id, requirementId: d.id }} label="I accept" done="Accepted" variant="primary" confirmText={`Accept: ${d.name}?`} /> : <Badge tone="warning">Not accepted</Badge>}
        </li>
      ))}
    </ul>
  );
}

export function TeamDetails({ id, initial, editable }: { id: string; initial: { name: string; shortName: string; coachName: string; contactPhone: string }; editable: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [v, setV] = useState(initial);
  const [busy, setBusy] = useState(false);
  return (
    <form className="grid gap-3 sm:grid-cols-2" onSubmit={async (e) => {
      e.preventDefault(); setBusy(true);
      const r = await post("/api/registrations", { op: "team-details", id, ...v });
      setBusy(false);
      if (!r.ok) return toast.error("Not saved", r.json.error ?? "");
      toast.success("Saved"); router.refresh();
    }}>
      <fieldset disabled={!editable} className="contents">
        <Field id="t-name" label="Team name"><Input id="t-name" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} /></Field>
        <Field id="t-short" label="Short name (scoreboards)"><Input id="t-short" maxLength={5} value={v.shortName} onChange={(e) => setV({ ...v, shortName: e.target.value })} /></Field>
        <Field id="t-coach" label="Coach (optional)"><Input id="t-coach" value={v.coachName} onChange={(e) => setV({ ...v, coachName: e.target.value })} /></Field>
        <Field id="t-phone" label="Contact phone (optional)"><Input id="t-phone" value={v.contactPhone} onChange={(e) => setV({ ...v, contactPhone: e.target.value })} /></Field>
      </fieldset>
      {editable && <div><Button type="submit" size="sm" loading={busy}>Save team details</Button></div>}
    </form>
  );
}

export function SquadEditor({ id, members, captainId, editable, athletes, bySportsId }: { id: string; members: Array<{ studentId: string; name: string; sportsId: string | null; verified: boolean }>; captainId: string | null; editable: boolean; athletes?: Array<{ id: string; label: string }>; bySportsId: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [pick, setPick] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  async function act(body: Values, key: string, done: string) {
    setBusy(key);
    const r = await post("/api/registrations", { op: "member", id, ...body });
    setBusy(null);
    if (!r.ok) return toast.error("Not done", r.json.error ?? "");
    toast.success(done); setPick(""); router.refresh();
  }
  return (
    <div className="space-y-2">
      <ul className="divide-y divide-border rounded-xl border border-border">
        {members.length === 0 && <li className="p-3 text-small text-muted">No players yet.</li>}
        {members.map((m) => (
          <li key={m.studentId} className="flex flex-wrap items-center justify-between gap-2 p-3">
            <span>{m.name} {m.sportsId && <span className="text-small text-muted">· {m.sportsId}</span>} {captainId === m.studentId && <Badge tone="info">Captain</Badge>} {m.verified ? <Badge tone="success">Verified</Badge> : <Badge tone="warning">Not verified yet</Badge>}</span>
            {editable && <span className="flex gap-1">{captainId !== m.studentId && <Button size="sm" variant="ghost" loading={busy === `c${m.studentId}`} onClick={() => void act({ action: "captain", studentId: m.studentId }, `c${m.studentId}`, "Captain set")}>Make captain</Button>}<Button size="sm" variant="ghost" loading={busy === `r${m.studentId}`} onClick={() => void act({ action: "remove", studentId: m.studentId }, `r${m.studentId}`, "Removed")}>Remove</Button></span>}
          </li>
        ))}
      </ul>
      {editable && (
        <div className="flex flex-wrap items-end gap-2">
          {bySportsId || !athletes ? (
            <Field id="add-sid" label="Add a player by Sports ID"><Input id="add-sid" value={pick} onChange={(e) => setPick(e.target.value)} placeholder="SS-26-…" /></Field>
          ) : (
            <Field id="add-ath" label="Add a player from your institution"><Select id="add-ath" value={pick} onChange={(e) => setPick(e.target.value)}><option value="">Choose an athlete…</option>{athletes.filter((a) => !members.some((m) => m.studentId === a.id)).map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}</Select></Field>
          )}
          <Button size="sm" variant="outline" disabled={!pick.trim()} loading={busy === "add"} icon={<UserPlus className="size-4" aria-hidden />} onClick={() => void act(bySportsId || !athletes ? { action: "add", sportsId: pick } : { action: "add", studentId: pick }, "add", "Player added")}>Add</Button>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- starting registrations
export function StartEntry({ eventId, label = "Register" }: { eventId: string; label?: string }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  return <Button size="sm" loading={busy} onClick={async () => {
    setBusy(true);
    const r = await post("/api/registrations", { op: "start", eventId });
    setBusy(false);
    if (!r.ok) return toast.error("Can't start", r.json.error ?? "");
    router.push(`/registrations/${r.json.id as string}`);
  }}>{label}</Button>;
}
export function InstitutionStart({ delegationId, athletes, events, teamEvents }: { delegationId: string; athletes: Array<{ id: string; label: string }>; events: Array<{ id: string; label: string }>; teamEvents: Array<{ id: string; label: string }> }) {
  const router = useRouter();
  const toast = useToast();
  const [a, setA] = useState({ studentId: "", eventId: "" });
  const [t, setT] = useState({ eventId: "", name: "", shortName: "" });
  const [busy, setBusy] = useState<string | null>(null);
  async function go(body: Values, key: string, to: (id: string) => string) {
    setBusy(key);
    const r = await post("/api/registrations", body);
    setBusy(null);
    if (!r.ok) return toast.error("Can't start", r.json.error ?? "");
    router.push(to(r.json.id as string));
  }
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <div className="space-y-2 rounded-xl border border-border p-4">
        <h3 className="font-semibold">Enter an athlete in an individual event</h3>
        {athletes.length === 0 ? <p className="text-small text-muted">No athletes of your institution have a submitted athlete profile yet. Athletes create their profile once (identity is verified for every tournament); then you can enter them here.</p> : <>
          <Field id="ia" label="Athlete (your institution only)"><Select id="ia" value={a.studentId} onChange={(e) => setA({ ...a, studentId: e.target.value })}><option value="">Choose…</option>{athletes.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</Select></Field>
          <Field id="ie" label="Event"><Select id="ie" value={a.eventId} onChange={(e) => setA({ ...a, eventId: e.target.value })}><option value="">Choose…</option>{events.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</Select></Field>
          <Button size="sm" disabled={!a.studentId || !a.eventId} loading={busy === "a"} onClick={() => void go({ op: "start-institution", delegationId, ...a }, "a", (id) => `/portal/registrations/entry/${id}`)}>Start registration</Button>
        </>}
      </div>
      <div className="space-y-2 rounded-xl border border-border p-4">
        <h3 className="font-semibold">Register a team</h3>
        {teamEvents.length === 0 ? <p className="text-small text-muted">This tournament has no team events open to your delegation.</p> : <>
          <Field id="te" label="Team event"><Select id="te" value={t.eventId} onChange={(e) => setT({ ...t, eventId: e.target.value })}><option value="">Choose…</option>{teamEvents.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</Select></Field>
          <div className="grid gap-2 sm:grid-cols-2"><Field id="tn" label="Team name"><Input id="tn" value={t.name} onChange={(e) => setT({ ...t, name: e.target.value })} /></Field><Field id="ts" label="Short name (2–5)"><Input id="ts" maxLength={5} value={t.shortName} onChange={(e) => setT({ ...t, shortName: e.target.value })} /></Field></div>
          <Button size="sm" disabled={!t.eventId || t.name.trim().length < 2 || t.shortName.trim().length < 2} loading={busy === "t"} onClick={() => void go({ op: "register-team", delegationId, ...t }, "t", (id) => `/portal/registrations/team/${id}`)}>Create team registration</Button>
        </>}
      </div>
    </div>
  );
}

export function MarkNoticesRead() {
  const router = useRouter();
  return <Button size="sm" variant="ghost" onClick={async () => { await post("/api/account/notices", {}); router.refresh(); }}>Mark all as read</Button>;
}

/** Uploads one file (multipart "file") to a URL, then refreshes. */
export function UploadButton({ url, label, accept = "application/pdf,image/jpeg,image/png,image/webp" }: { url: string; label: string; accept?: string }) {
  const router = useRouter();
  const toast = useToast();
  const ref = useRef<HTMLInputElement | null>(null);
  const [busy, setBusy] = useState(false);
  return <>
    <input ref={ref} type="file" accept={accept} className="hidden" onChange={async (e) => {
      const f = e.target.files?.[0]; e.target.value = "";
      if (!f) return;
      setBusy(true);
      const fd = new FormData(); fd.set("file", f);
      const res = await fetch(url, { method: "POST", body: fd }).catch(() => null);
      setBusy(false);
      const json = res ? await res.json().catch(() => ({})) : { error: "Network error: nothing was uploaded." };
      if (!res?.ok) return toast.error("Not uploaded", (json as { error?: string }).error ?? "");
      toast.success("Uploaded"); router.refresh();
    }} />
    <Button size="sm" variant="outline" loading={busy} icon={<Upload className="size-4" aria-hidden />} onClick={() => ref.current?.click()}>{label}</Button>
  </>;
}

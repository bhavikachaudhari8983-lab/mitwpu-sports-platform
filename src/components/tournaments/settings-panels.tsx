"use client";

import { useUnsavedChanges } from "@/lib/use-unsaved";
import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, Check, Pencil, Plus, Trash2, Upload, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox, Field, Input, Select, Textarea, fieldA11y } from "@/components/ui/field";
import { Alert, Badge } from "@/components/ui/badge";
import { useToast } from "@/components/ui/toast";

type Opt = { value: string; label: string };
export type SField = {
  name: string; label: string; hint?: string; required?: boolean;
  type: "text" | "textarea" | "number" | "date" | "datetime" | "select" | "checkbox" | "multi";
  options?: Opt[];
  /** show only when another field has one of these values, e.g. { kind: ["AGE_RANGE"] } */
  showIf?: Record<string, string[]>;
};
type Values = Record<string, unknown>;

async function post(url: string, body: unknown) {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
  const json = (res ? await res.json().catch(() => ({})) : { error: "Network error. Nothing was saved." }) as Record<string, unknown> & { error?: string; fieldErrors?: Record<string, string> };
  return { ok: !!res?.ok, json };
}
/** Turns flat "params.x" fields into nested objects and empty strings into null. */
export function shape(fields: SField[], v: Values) {
  const out: Values = {};
  for (const f of fields) {
    if (f.showIf && !Object.entries(f.showIf).every(([k, vals]) => vals.includes(String(v[k] ?? "")))) continue;
    let val = v[f.name];
    if (typeof val === "string") val = val.trim() === "" ? null : f.type === "number" ? Number(val) : val.trim();
    if (f.name.includes(".")) { const [g, k] = f.name.split("."); out[g] = { ...((out[g] as Values) ?? {}), [k]: val }; } else out[f.name] = val;
  }
  return out;
}

export function FieldInput({ f, v, set, err, idp }: { f: SField; v: Values; set: (k: string, x: unknown) => void; err?: string; idp: string }) {
  const id = `${idp}-${f.name.replace(".", "-")}`;
  if (f.showIf && !Object.entries(f.showIf).every(([k, vals]) => vals.includes(String(v[k] ?? "")))) return null;
  if (f.type === "checkbox") return <Checkbox id={id} label={f.label} checked={!!v[f.name]} onChange={(e) => set(f.name, e.target.checked)} />;
  if (f.type === "multi") {
    const cur = (v[f.name] as string[]) ?? [];
    return (
      <fieldset className="sm:col-span-2"><legend className="text-small font-medium">{f.label}{f.required ? " *" : ""}</legend>{f.hint && <p className="text-small text-muted">{f.hint}</p>}{err && <p className="text-small text-danger-fg">{err}</p>}
        <div className="mt-1 grid gap-1 sm:grid-cols-3">{f.options?.map((o) => <Checkbox key={o.value} id={`${id}-${o.value}`} label={o.label} checked={cur.includes(o.value)} onChange={(e) => set(f.name, e.target.checked ? [...cur, o.value] : cur.filter((x) => x !== o.value))} />)}</div>
      </fieldset>
    );
  }
  return (
    <Field id={id} label={`${f.label}${f.required ? "" : " (optional)"}`} hint={f.hint} error={err} className={f.type === "textarea" ? "sm:col-span-2" : undefined}>
      {f.type === "textarea" ? <Textarea {...fieldA11y(id, err, !!f.hint)} rows={3} value={String(v[f.name] ?? "")} onChange={(e) => set(f.name, e.target.value)} />
        : f.type === "select" ? <Select {...fieldA11y(id, err, !!f.hint)} value={String(v[f.name] ?? "")} onChange={(e) => set(f.name, e.target.value)}>{!f.required && <option value="">—</option>}{f.options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</Select>
          : <Input {...fieldA11y(id, err, !!f.hint)} type={f.type === "datetime" ? "datetime-local" : f.type === "number" ? "text" : f.type} inputMode={f.type === "number" ? "numeric" : undefined} value={String(v[f.name] ?? "")} onChange={(e) => set(f.name, e.target.value)} />}
    </Field>
  );
}

/** A settings section: shows unsaved changes, validates on the server, keeps the page. */
export function SectionForm({ endpoint, body, fields, initial, submitLabel = "Save", disabled, note }: { endpoint: string; body: Values; fields: SField[]; initial: Values; submitLabel?: string; disabled?: string | null; note?: string }) {
  const router = useRouter();
  const toast = useToast();
  const [v, setV] = useState<Values>(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const dirty = useMemo(() => JSON.stringify(v) !== JSON.stringify(initial), [v, initial]);
  useUnsavedChanges(dirty && !busy);
  const set = (k: string, x: unknown) => setV((cur) => ({ ...cur, [k]: x }));
  return (
    <form className="space-y-4" onSubmit={async (e) => {
      e.preventDefault();
      setBusy(true);
      const shaped = shape(fields, v);
      const r = await post(endpoint, body.op === "section" ? { ...body, data: shaped } : { ...body, ...shaped });
      setBusy(false);
      if (!r.ok) { setErrors(r.json.fieldErrors ?? {}); toast.error("Not saved", r.json.error ?? ""); return; }
      setErrors({});
      toast.success("Saved", (r.json.warning as string) || "Publish the settings to make the change official.");
      router.refresh();
    }}>
      <fieldset disabled={!!disabled} className="grid gap-3 sm:grid-cols-2">
        {fields.map((f) => <FieldInput key={f.name} f={f} v={v} set={set} err={errors[f.name.split(".").pop()!] ?? errors[f.name]} idp={String(body.section ?? body.op)} />)}
      </fieldset>
      {note && <p className="text-small text-muted">{note}</p>}
      {disabled ? <p className="text-small text-muted">{disabled}</p> : (
        <div className="flex items-center gap-3">
          <Button type="submit" loading={busy} disabled={!dirty} icon={<Check className="size-4" aria-hidden />}>{submitLabel}</Button>
          {dirty && <><span className="text-small text-warning-fg" role="status">Unsaved changes</span><Button type="button" variant="ghost" size="sm" onClick={() => { setV(initial); setErrors({}); }}>Discard changes</Button></>}
        </div>
      )}
    </form>
  );
}

export type Row = { id: string; title: string; subtitle?: string; badges?: Array<{ label: string; tone?: "success" | "info" | "warning" | "danger" | "neutral" }>; values: Values; canMove?: boolean };
/** List editor: add, edit, remove (and reorder). Used for rules, criteria, documents and deadlines. */
export function EntityList({ endpoint, op, removeOp, moveOp, fields, rows, empty, addLabel, removeReason, disabled, idKey = "id", removeExtra, allowRemove = true, allowAdd = true }: { endpoint: string; op: string; removeOp: string; moveOp?: string; fields: SField[]; rows: Row[]; empty: string; addLabel: string; removeReason?: boolean; disabled?: string | null; idKey?: string; removeExtra?: Values; allowRemove?: boolean; allowAdd?: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const [v, setV] = useState<Values>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const set = (k: string, x: unknown) => setV((cur) => ({ ...cur, [k]: x }));
  async function send(body: Values, key: string, done: string) {
    setBusy(key);
    const r = await post(endpoint, body);
    setBusy(null);
    if (!r.ok) { setErrors(r.json.fieldErrors ?? {}); toast.error("Not saved", r.json.error ?? ""); return false; }
    setErrors({});
    toast.success(done);
    router.refresh();
    return true;
  }
  const form = (
    <form className="grid gap-3 rounded-lg border border-border p-3 sm:grid-cols-2" onSubmit={async (e) => { e.preventDefault(); if (await send({ op, ...(editing && editing !== "new" ? { [idKey]: editing } : {}), ...shape(fields, v) }, "save", editing === "new" ? "Added" : "Saved")) setEditing(null); }}>
      {fields.map((f) => <FieldInput key={f.name} f={f} v={v} set={set} err={errors[f.name.split(".").pop()!] ?? errors[f.name]} idp={`${op}-${editing}`} />)}
      <div className="flex gap-2 sm:col-span-2"><Button type="submit" size="sm" loading={busy === "save"}>{editing === "new" ? "Add" : "Save"}</Button><Button type="button" size="sm" variant="ghost" icon={<X className="size-4" aria-hidden />} onClick={() => setEditing(null)}>Cancel</Button></div>
    </form>
  );
  return (
    <div className="space-y-2">
      <ul className="divide-y divide-border rounded-xl border border-border">
        {rows.length === 0 && <li className="p-3 text-small text-muted">{empty}</li>}
        {rows.map((r, i) => (
          <li key={r.id} className="p-3">
            {editing === r.id ? form : (
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0"><p className="font-semibold">{r.title} {r.badges?.map((b, j) => <Badge key={j} tone={b.tone ?? "neutral"} className="ml-1">{b.label}</Badge>)}</p>{r.subtitle && <p className="whitespace-pre-line text-small text-muted">{r.subtitle}</p>}</div>
                {!disabled && (
                  <div className="flex shrink-0 gap-1">
                    {moveOp && r.canMove !== false && <><Button size="sm" variant="ghost" aria-label="Move up" disabled={i === 0} icon={<ArrowUp className="size-4" aria-hidden />} onClick={() => void send({ op: moveOp, id: r.id, dir: "up" }, `m${r.id}`, "Moved")} /><Button size="sm" variant="ghost" aria-label="Move down" disabled={i === rows.length - 1} icon={<ArrowDown className="size-4" aria-hidden />} onClick={() => void send({ op: moveOp, id: r.id, dir: "down" }, `m${r.id}`, "Moved")} /></>}
                    <Button size="sm" variant="ghost" icon={<Pencil className="size-4" aria-hidden />} onClick={() => { setV(r.values); setErrors({}); setEditing(r.id); }}>Edit</Button>
                    {allowRemove && <Button size="sm" variant="ghost" icon={<Trash2 className="size-4" aria-hidden />} loading={busy === `r${r.id}`} onClick={() => { let reason: string | null = null; if (removeReason) { reason = window.prompt("Why is this removed? (kept in the history)"); if (!reason || reason.trim().length < 3) return; } else if (!window.confirm(`Remove “${r.title}”? It stays in the history.`)) return; void send({ op: removeOp, [idKey]: r.id, ...(removeExtra ?? {}), ...(reason ? { reason } : {}) }, `r${r.id}`, "Removed"); }}>Remove</Button>}
                  </div>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
      {disabled ? <p className="text-small text-muted">{disabled}</p> : editing === "new" ? form : !allowAdd ? null : <Button size="sm" variant="outline" icon={<Plus className="size-4" aria-hidden />} onClick={() => { setV({}); setErrors({}); setEditing("new"); }}>{addLabel}</Button>}
    </div>
  );
}

/** Small action button (POST), optional prompt for a reason. */
export function ActButton({ endpoint, body, label, done, variant = "outline", prompt }: { endpoint: string; body: Values; label: string; done: string; variant?: "primary" | "outline" | "ghost" | "danger"; prompt?: string }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  return (
    <Button size="sm" variant={variant} loading={busy} onClick={async () => {
      let extra = {};
      if (prompt) { const r = window.prompt(prompt); if (!r || r.trim().length < 3) return; extra = { reason: r, comments: r }; }
      setBusy(true);
      const r = await post(endpoint, { ...body, ...extra });
      setBusy(false);
      if (!r.ok) return toast.error("Not done", r.json.error ?? "");
      toast.success(done);
      router.refresh();
    }}>{label}</Button>
  );
}

/** Publish with reason; when people are affected, show the impact and ask for explicit confirmation. */
export function PublishPanel({ endpoint, hasPublished, canPublish, blocked }: { endpoint: string; hasPublished: boolean; canPublish: boolean; blocked: string | null }) {
  const router = useRouter();
  const toast = useToast();
  const [reason, setReason] = useState("");
  const [impact, setImpact] = useState<{ impact: Record<string, number>; changes: Array<{ area: string; item: string; field: string }> } | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!canPublish) return null;
  return (
    <div className="space-y-3 rounded-xl border border-border p-4">
      <p className="font-semibold">Publish these settings</p>
      <p className="text-small text-muted">Publishing saves a new numbered version. Registration and verification use the published version; earlier versions stay readable. Existing entries and delegations are never changed or invalidated automatically.</p>
      {blocked && <Alert tone="warning">{blocked}</Alert>}
      {hasPublished && <Field id="pub-reason" label="What changed and why (people affected see this)"><Textarea id="pub-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>}
      {impact && (
        <Alert tone="warning" title="People are already affected">
          <p className="text-small">{impact.impact.entries} entr{impact.impact.entries === 1 ? "y" : "ies"} ({impact.impact.approved} approved), {impact.impact.delegations} delegation(s), {impact.impact.submittedTeams} submitted team(s). Changes that may affect them:</p>
          <ul className="mt-1 list-disc pl-5 text-small">{impact.changes.slice(0, 15).map((c, i) => <li key={i}>{c.area}: {c.item} — {c.field}</li>)}</ul>
          <Checkbox id="pub-confirm" label="I've reviewed the impact. Existing entries stay as they are; affected people will be told." checked={confirm} onChange={(e) => setConfirm(e.target.checked)} />
        </Alert>
      )}
      <Button disabled={!!blocked || (hasPublished && reason.trim().length < 5) || (!!impact && !confirm)} loading={busy} onClick={async () => {
        setBusy(true);
        const r = await post(endpoint, { op: "publish", reason: reason || null, confirmImpact: confirm });
        setBusy(false);
        if (!r.ok) { if (r.json.impact) setImpact({ impact: r.json.impact as Record<string, number>, changes: (r.json.changes as Array<{ area: string; item: string; field: string }>) ?? [] }); toast.error("Not published", r.json.error ?? ""); return; }
        toast.success(`Version ${r.json.version} published`);
        setImpact(null); setConfirm(false); setReason("");
        router.refresh();
      }}>Publish new version</Button>
    </div>
  );
}

/** Rulebook document upload (PDF / image up to 15 MB; checked on the server). */
export function RulebookUpload({ rulebookId }: { rulebookId: string }) {
  const router = useRouter();
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  return (
    <>
      <input ref={input} type="file" accept="application/pdf,image/jpeg,image/png,image/webp" className="sr-only" aria-label="Choose the rulebook file" onChange={async (e) => {
        const f = e.target.files?.[0]; e.target.value = "";
        if (!f) return;
        const fd = new FormData(); fd.set("file", f);
        setBusy(true);
        const res = await fetch(`/api/admin/rulebooks/${rulebookId}/file`, { method: "POST", body: fd }).catch(() => null);
        setBusy(false);
        const j = res ? await res.json().catch(() => ({})) : {};
        if (!res?.ok) return toast.error("Not uploaded", j.error ?? "Network error.");
        toast.success("Document uploaded");
        router.refresh();
      }} />
      <Button size="sm" variant="outline" loading={busy} icon={<Upload className="size-4" aria-hidden />} onClick={() => input.current?.click()}>Upload document</Button>
    </>
  );
}

"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { AlertTriangle, Check, Plus, Search, Send, Trash2, Upload, X } from "lucide-react";
import { api } from "@/lib/client-api";
import { Button } from "@/components/ui/button";
import { Checkbox, Field, Input, Select, Textarea, fieldA11y } from "@/components/ui/field";
import { Alert } from "@/components/ui/badge";
import { useToast } from "@/components/ui/toast";

type Opt = { value: string; label: string };
type Candidate = { id: string; officialName: string; city: string | null; status: string; score: number; matchedOn: string };

/** POST helper: toast on success / failure, field errors, refresh. Returns data, or null on failure. */
export function useSend() {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [candidates, setCandidates] = useState<Candidate[] | null>(null);
  async function send<T = { ok: true }>(url: string, body: unknown, key: string, success?: string): Promise<T | null> {
    setBusy(key);
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    setBusy(null);
    const json = res ? await res.json().catch(() => ({})) : {};
    if (!res || !res.ok) {
      toast.error("Not done", json.error ?? "Network error. Try again.");
      setErrors(json.fieldErrors ?? {});
      setCandidates(json.candidates ?? null);
      return null;
    }
    setErrors({});
    setCandidates(null);
    if (success) toast.success(success);
    router.refresh();
    return json as T;
  }
  return { send, busy, errors, candidates, setCandidates };
}

function DuplicateList({ candidates, href }: { candidates: Candidate[]; href?: (id: string) => string }) {
  return (
    <Alert tone="warning" icon={<AlertTriangle className="size-5" aria-hidden />} title="Possible duplicates in the registry">
      <ul className="mt-1 space-y-1 text-small">
        {candidates.map((c) => (
          <li key={c.id}>
            {href ? <Link href={href(c.id)} className="font-semibold underline" target="_blank">{c.officialName}</Link> : <span className="font-semibold">{c.officialName}</span>}
            {c.city ? `, ${c.city}` : ""} · {Math.round(c.score * 100)}% similar (matched “{c.matchedOn}”) · {c.status.toLowerCase().replace("_", " ")}
          </li>
        ))}
      </ul>
    </Alert>
  );
}

// ---------------------------------------------------------------- registry: create / edit
export type InstitutionFormValues = Record<string, string>;
const CONTACT: Array<[string, string]> = [
  ["website", "Official website"], ["officialEmail", "Official email"], ["officialPhone", "Official phone"], ["country", "Country"], ["state", "State"], ["city", "City"],
  ["address", "Address"], ["postalCode", "Postal code"], ["sportsDeptName", "Sports department name"], ["sportsDeptEmail", "Sports department email"], ["sportsDeptPhone", "Sports department phone"],
  ["sportsHeadName", "Head of sports department"], ["sportsCoordinatorName", "Sports coordinator"], ["contactPersonName", "Official contact person"], ["contactPersonEmail", "Contact person email"], ["contactPersonPhone", "Contact person phone"],
];

/** Create or edit an institution; checks for similar names while typing and asks for confirmation when needed. */
export function InstitutionForm({ initial, id, types, parents, mode, identityLocked = false, endpoint = "/api/admin/institutions", onDone }: { initial?: InstitutionFormValues; id?: string; types: Opt[]; parents: Opt[]; mode: "create" | "edit"; identityLocked?: boolean; endpoint?: string; onDone?: (id?: string) => void }) {
  const empty: InstitutionFormValues = { officialName: "", shortName: "", type: "", parentId: "", externalCodes: "", country: "India", ...Object.fromEntries(CONTACT.filter(([k]) => k !== "country").map(([k]) => [k, ""])) };
  const [f, setF] = useState<InstitutionFormValues>({ ...empty, ...initial });
  const [ack, setAck] = useState(false);
  const [live, setLive] = useState<Candidate[]>([]);
  const { send, busy, errors, candidates } = useSend();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (identityLocked || f.officialName.trim().length < 3 || (mode === "edit" && f.officialName === initial?.officialName)) { setLive([]); return; }
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      const r = await api<{ candidates: Candidate[] }>(`/api/admin/institutions?similar=${encodeURIComponent(f.officialName)}${id ? `&exclude=${id}` : ""}`);
      if (r.ok) setLive(r.data.candidates);
    }, 400);
  }, [f.officialName, id, identityLocked, initial?.officialName, mode]);
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  const shown = candidates ?? live;
  return (
    <form
      className="grid gap-3 sm:grid-cols-2"
      onSubmit={async (e) => {
        e.preventDefault();
        const body: Record<string, unknown> = Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v.trim() === "" ? null : v.trim()]));
        if (identityLocked) for (const k of ["officialName", "shortName", "type", "parentId", "externalCodes"]) delete body[k];
        const payload = endpoint.includes("/portal") ? { op: "update-institution", id, ...body } : mode === "create" ? { op: "create", ...body, acknowledgeDuplicates: ack } : { op: "update", id, ...body, acknowledgeDuplicates: ack };
        const r = await send<{ id?: string }>(endpoint, payload, "save", mode === "create" ? "Institution added" : "Saved");
        if (r) onDone?.(r.id);
      }}
    >
      {!identityLocked && (
        <>
          <Field id="in-name" label="Official name" error={errors.officialName} required className="sm:col-span-2"><Input {...fieldA11y("in-name", errors.officialName)} value={f.officialName} onChange={set("officialName")} /></Field>
          {shown.length > 0 && (
            <div className="sm:col-span-2 space-y-2">
              <DuplicateList candidates={shown} href={(x) => `/admin/institutions/${x}`} />
              <Checkbox id="in-ack" label="I checked these; this is a different institution" checked={ack} onChange={(e) => setAck(e.target.checked)} />
            </div>
          )}
          <Field id="in-short" label="Short name" hint="e.g. MIT-WPU, COEP" error={errors.shortName}><Input {...fieldA11y("in-short", errors.shortName, true)} value={f.shortName} onChange={set("shortName")} /></Field>
          <Field id="in-type" label="Type" error={errors.type} required>
            <Select {...fieldA11y("in-type", errors.type)} value={f.type} onChange={set("type")}>
              <option value="">Choose…</option>
              {types.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
            </Select>
          </Field>
          <Field id="in-parent" label="Affiliated with (optional)" error={errors.parentId}>
            <Select {...fieldA11y("in-parent", errors.parentId)} value={f.parentId} onChange={set("parentId")}>
              <option value="">No affiliation</option>
              {parents.filter((p) => p.value !== id).map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
            </Select>
          </Field>
          <Field id="in-codes" label="Official codes (optional)" hint="AISHE / UGC / AIU references" error={errors.externalCodes}><Input {...fieldA11y("in-codes", errors.externalCodes, true)} value={f.externalCodes} onChange={set("externalCodes")} /></Field>
        </>
      )}
      {CONTACT.map(([k, label]) => (
        <Field key={k} id={`in-${k}`} label={label} error={errors[k]} className={k === "address" ? "sm:col-span-2" : undefined}>
          {k === "address" ? <Textarea {...fieldA11y(`in-${k}`, errors[k])} rows={2} value={f[k] ?? ""} onChange={set(k)} /> : <Input {...fieldA11y(`in-${k}`, errors[k])} value={f[k] ?? ""} onChange={set(k)} type={k.toLowerCase().includes("email") ? "email" : "text"} />}
        </Field>
      ))}
      <div className="sm:col-span-2"><Button type="submit" loading={busy === "save"} icon={<Check className="size-4" aria-hidden />}>{mode === "create" ? "Add institution" : "Save changes"}</Button></div>
    </form>
  );
}

// ---------------------------------------------------------------- generic action with optional reason
export type ActionSpec = { value: string; label: string; needsReason?: boolean; tone?: "primary" | "danger" | "outline"; extra?: "method" };
/** A row of actions; the ones that need a reason (or a verification method) open a small form first. */
export function ActionBar({ endpoint, base, actionKey = "action", reasonKey = "reason", actions, methods, reasonLabel = "Reason (kept in the history)", successLabel = "Done" }: { endpoint: string; base: Record<string, unknown>; actionKey?: string; reasonKey?: string; actions: ActionSpec[]; methods?: Opt[]; reasonLabel?: string; successLabel?: string }) {
  const { send, busy, errors } = useSend();
  // Plain data in, so server pages can render it. A verification method sends the text as notes.
  const body = (action: string, reason: string, m: string) => ({ ...base, [actionKey]: action, ...(reason ? { [reasonKey]: reason } : {}), ...(m ? { method: m, notes: reason || undefined } : {}) });
  const [open, setOpen] = useState<ActionSpec | null>(null);
  const [reason, setReason] = useState("");
  const [method, setMethod] = useState(methods?.[0]?.value ?? "");
  if (!actions.length) return null;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {actions.map((a) => (
          <Button key={a.value} size="sm" variant={a.tone === "danger" ? "danger" : a.tone === "primary" ? "primary" : "outline"} loading={busy === a.value}
            onClick={() => (a.needsReason || a.extra ? (setOpen(a), setReason("")) : void send(endpoint, body(a.value, "", ""), a.value, successLabel))}>
            {a.label}
          </Button>
        ))}
      </div>
      {open && (
        <form className="grid gap-2 rounded-lg border border-border p-3 sm:grid-cols-[1fr_auto]" onSubmit={async (e) => { e.preventDefault(); if (await send(endpoint, body(open.value, reason, open.extra === "method" ? method : ""), open.value, successLabel)) setOpen(null); }}>
          {open.extra === "method" && methods && (
            <Field id="ab-method" label="How was it verified?" className="sm:col-span-2">
              <Select {...fieldA11y("ab-method")} value={method} onChange={(e) => setMethod(e.target.value)}>{methods.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}</Select>
            </Field>
          )}
          <Field id="ab-reason" label={open.extra === "method" ? "Notes (optional)" : reasonLabel} error={errors.reason ?? errors.note} className="sm:col-span-2">
            <Textarea {...fieldA11y("ab-reason", errors.reason ?? errors.note)} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
          <div className="flex gap-2">
            <Button type="submit" size="sm" variant={open.tone === "danger" ? "danger" : "primary"} loading={busy === open.value} disabled={!!open.needsReason && reason.trim().length < 3}>{open.label}</Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(null)}>Cancel</Button>
          </div>
        </form>
      )}
    </div>
  );
}

/** Small one-field form (alias, etc.). */
export function InlineForm({ endpoint, base, label, button, field = "value", success }: { endpoint: string; base: Record<string, unknown>; label: string; button: string; field?: string; success: string }) {
  const body = (v: string) => ({ ...base, [field]: v });
  const { send, busy, errors } = useSend();
  const [v, setV] = useState("");
  return (
    <form className="flex flex-wrap items-end gap-2" onSubmit={async (e) => { e.preventDefault(); if (await send(endpoint, body(v), "inline", success)) setV(""); }}>
      <Field id={`if-${field}`} label={label} error={errors[field]}><Input {...fieldA11y(`if-${field}`, errors[field])} value={v} onChange={(e) => setV(e.target.value)} /></Field>
      <Button type="submit" size="sm" variant="outline" loading={busy === "inline"} disabled={v.trim().length < 2}>{button}</Button>
    </form>
  );
}

/** Merge this institution into another (choose the surviving record). */
export function MergeForm({ sourceId, options }: { sourceId: string; options: Opt[] }) {
  const { send, busy, errors } = useSend();
  const router = useRouter();
  const [target, setTarget] = useState("");
  const [reason, setReason] = useState("");
  const [confirm, setConfirm] = useState(false);
  return (
    <form className="grid gap-3 sm:grid-cols-2" onSubmit={async (e) => { e.preventDefault(); const r = await send<{ moved: Record<string, number> }>("/api/admin/institutions", { op: "merge", sourceId, targetId: target, reason }, "merge", "Merged"); if (r) router.push(`/admin/institutions/${target}`); }}>
      <Field id="mg-target" label="Merge this record into" hint="The other record survives; this one is kept as “merged” and its names become aliases.">
        <Select {...fieldA11y("mg-target", undefined, true)} value={target} onChange={(e) => setTarget(e.target.value)}>
          <option value="">Choose the surviving institution…</option>
          {options.filter((o) => o.value !== sourceId).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </Select>
      </Field>
      <Field id="mg-reason" label="Reason" error={errors.reason}><Input {...fieldA11y("mg-reason", errors.reason)} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      <Checkbox id="mg-confirm" className="sm:col-span-2" label="I reviewed both records: they are the same institution. Athletes, teams, representatives, invitations, delegations and documents move to the surviving record." checked={confirm} onChange={(e) => setConfirm(e.target.checked)} />
      <div><Button type="submit" variant="danger" size="sm" loading={busy === "merge"} disabled={!target || !confirm || reason.trim().length < 3}>Merge</Button></div>
    </form>
  );
}

// ---------------------------------------------------------------- documents
/** Upload a document (validated on the server: PDF / JPG / PNG / WebP, up to 5 MB). */
export function DocumentUpload({ target, types, replacesId, compact }: { target: { institutionId?: string; representativeId?: string; delegationId?: string }; types: Opt[]; replacesId?: string; compact?: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [type, setType] = useState(types[0]?.value ?? "");
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  async function upload(file: File) {
    if (file.size > 5 * 1024 * 1024) return toast.error("Too large", "The limit is 5 MB.");
    const form = new FormData();
    form.set("file", file);
    form.set("type", type);
    for (const [k, v] of Object.entries(target)) if (v) form.set(k, v);
    if (replacesId) form.set("replacesId", replacesId);
    setBusy(true);
    const res = await fetch("/api/institution-docs", { method: "POST", body: form }).catch(() => null);
    setBusy(false);
    const json = res ? await res.json().catch(() => ({})) : {};
    if (!res?.ok) return toast.error("Not uploaded", json.error ?? "Network error. Nothing was saved.");
    toast.success("Uploaded");
    router.refresh();
  }
  return (
    <div className={compact ? "inline-flex items-end gap-2" : "flex flex-wrap items-end gap-2"}>
      {!replacesId && types.length > 1 && (
        <Field id={`du-type-${target.delegationId ?? target.representativeId ?? target.institutionId}`} label="Document type">
          <Select id={`du-type-${target.delegationId ?? target.representativeId ?? target.institutionId}`} value={type} onChange={(e) => setType(e.target.value)}>{types.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}</Select>
        </Field>
      )}
      <input ref={input} type="file" accept="application/pdf,image/jpeg,image/png,image/webp" className="sr-only" aria-label="Choose a file" onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); e.target.value = ""; }} />
      <Button size="sm" variant="outline" icon={<Upload className="size-4" aria-hidden />} loading={busy} onClick={() => input.current?.click()}>{replacesId ? "Replace" : "Upload"}</Button>
    </div>
  );
}

// ---------------------------------------------------------------- invitations (organisers)
export function InviteInstitutions({ tournamentId }: { tournamentId: string }) {
  const toast = useToast();
  const router = useRouter();
  const [q, setQ] = useState("");
  const [found, setFound] = useState<Array<{ id: string; officialName: string; shortName: string | null; city: string | null; type: string }>>([]);
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [deadline, setDeadline] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ invited: string[]; skipped: Array<{ name: string; reason: string }>; emailStatus: string } | null>(null);
  useEffect(() => {
    const t = setTimeout(async () => {
      const r = await api<{ institutions: typeof found }>(`/api/admin/tournaments/${tournamentId}/institutions?q=${encodeURIComponent(q)}`);
      if (r.ok) setFound(r.data.institutions);
    }, 300);
    return () => clearTimeout(t);
  }, [q, tournamentId]);
  return (
    <div className="space-y-3 rounded-xl border border-border bg-surface p-4">
      <p className="font-semibold">Invite institutions</p>
      <p className="text-small text-muted">Only verified institutions from the registry can be invited. Each institution gets one invitation per tournament.</p>
      <Field id="inv-q" label="Search the registry">
        <div className="relative"><Search className="absolute left-3 top-3 size-4 text-muted" aria-hidden /><Input id="inv-q" className="pl-9" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, short name or city" /></div>
      </Field>
      <ul className="max-h-60 divide-y divide-border overflow-y-auto rounded-lg border border-border">
        {found.length === 0 && <li className="p-3 text-small text-muted">No verified institutions match.</li>}
        {found.map((i) => (
          <li key={i.id} className="p-2">
            <Checkbox id={`pick-${i.id}`} label={`${i.officialName}${i.shortName ? ` (${i.shortName})` : ""}${i.city ? ` · ${i.city}` : ""}`} checked={!!picked[i.id]} onChange={(e) => setPicked((p) => { const n = { ...p }; if (e.target.checked) n[i.id] = i.officialName; else delete n[i.id]; return n; })} />
          </li>
        ))}
      </ul>
      {Object.keys(picked).length > 0 && <p className="text-small">Selected: {Object.values(picked).join(", ")}</p>}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field id="inv-deadline" label="Respond by (optional)"><Input id="inv-deadline" type="date" value={deadline} onChange={(e) => setDeadline(e.target.value)} /></Field>
        <Field id="inv-msg" label="Message (optional)" className="sm:col-span-2"><Textarea id="inv-msg" rows={2} value={message} onChange={(e) => setMessage(e.target.value)} /></Field>
      </div>
      <Button icon={<Send className="size-4" aria-hidden />} loading={busy} disabled={!Object.keys(picked).length} onClick={async () => {
        setBusy(true);
        const r = await api<NonNullable<typeof result>>(`/api/admin/tournaments/${tournamentId}/institutions`, { body: { op: "invite", institutionIds: Object.keys(picked), deadline: deadline || null, message: message || undefined } });
        setBusy(false);
        if (!r.ok) return toast.error("Not sent", r.error);
        setResult(r.data);
        setPicked({});
        toast.success(`${r.data.invited.length} invited`);
        router.refresh();
      }}>Invite selected</Button>
      {result && (
        <Alert tone={result.emailStatus === "SENT" ? "success" : "info"} title={`${result.invited.length} invitation(s) created`}>
          <p className="text-small">{result.emailStatus === "SENT" ? "Emailed to the institutions' contacts." : result.emailStatus === "DEMO" ? "Demo mode: emails were only logged, not sent." : "Email delivery is not set up: invitations are visible in the institutions' portal only. Let them know another way."}</p>
          {result.skipped.length > 0 && <ul className="mt-1 list-disc pl-5 text-small">{result.skipped.map((s, i) => <li key={i}>{s.name}: {s.reason}</li>)}</ul>}
        </Alert>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- portal: request to represent
export function RepresentativeRequestForm({ repTypes, instTypes, existing }: { repTypes: Opt[]; instTypes: Opt[]; existing?: { id: string; repType: string; fullName: string; designation: string; officialEmail: string; phone: string | null; authorizationInfo: string | null } }) {
  const { send, busy, errors, candidates } = useSend();
  const [q, setQ] = useState("");
  const [found, setFound] = useState<Array<{ id: string; officialName: string; city: string | null; status: string }>>([]);
  const [inst, setInst] = useState<{ id: string; name: string } | null>(null);
  const [proposing, setProposing] = useState(false);
  const [ni, setNi] = useState({ officialName: "", shortName: "", type: "", city: "", state: "", website: "", officialEmail: "" });
  const [ack, setAck] = useState(false);
  const [f, setF] = useState({ repType: existing?.repType ?? repTypes[0]?.value ?? "", fullName: existing?.fullName ?? "", designation: existing?.designation ?? "", officialEmail: existing?.officialEmail ?? "", phone: existing?.phone ?? "", authorizationInfo: existing?.authorizationInfo ?? "" });
  useEffect(() => {
    if (existing || q.trim().length < 2) { setFound([]); return; }
    const t = setTimeout(async () => { const r = await api<{ institutions: typeof found }>(`/api/portal?search=${encodeURIComponent(q)}`); if (r.ok) setFound(r.data.institutions); }, 300);
    return () => clearTimeout(t);
  }, [q, existing]);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  const body = (submit: boolean) => existing ? { op: "update-request", id: existing.id, ...f, phone: f.phone || null, authorizationInfo: f.authorizationInfo || null } : { op: "request", ...f, phone: f.phone || null, authorizationInfo: f.authorizationInfo || null, institutionId: inst?.id ?? null, newInstitution: proposing ? { ...ni, shortName: ni.shortName || null, city: ni.city || null, state: ni.state || null, website: ni.website || null, officialEmail: ni.officialEmail || null } : null, acknowledgeDuplicates: ack, submit };
  return (
    <form className="space-y-4" onSubmit={(e) => e.preventDefault()}>
      {!existing && (
        <div className="space-y-2">
          <p className="font-semibold">1. Your institution</p>
          {inst ? (
            <p>{inst.name} <Button size="sm" variant="ghost" onClick={() => setInst(null)}>Change</Button></p>
          ) : !proposing ? (
            <>
              <Field id="rq-search" label="Search for your institution" error={errors.institutionId}><Input {...fieldA11y("rq-search", errors.institutionId)} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Type at least 2 letters" /></Field>
              <ul className="divide-y divide-border rounded-lg border border-border">
                {found.map((i) => <li key={i.id}><button type="button" className="w-full p-2 text-left hover:bg-surface-2" onClick={() => setInst({ id: i.id, name: i.officialName })}>{i.officialName}{i.city ? ` · ${i.city}` : ""} <span className="text-small text-muted">({i.status.toLowerCase().replace("_", " ")})</span></button></li>)}
                {q.trim().length >= 2 && found.length === 0 && <li className="p-2 text-small text-muted">Not found.</li>}
              </ul>
              <Button size="sm" variant="outline" icon={<Plus className="size-4" aria-hidden />} onClick={() => setProposing(true)}>My institution isn&apos;t listed</Button>
            </>
          ) : (
            <div className="grid gap-3 rounded-lg border border-border p-3 sm:grid-cols-2">
              <p className="text-small text-muted sm:col-span-2">Propose your institution. The sports office checks it before anyone can act for it.</p>
              <Field id="ni-name" label="Official name" error={errors.officialName} className="sm:col-span-2"><Input {...fieldA11y("ni-name", errors.officialName)} value={ni.officialName} onChange={(e) => setNi({ ...ni, officialName: e.target.value })} /></Field>
              {candidates && candidates.length > 0 && (
                <div className="sm:col-span-2 space-y-2">
                  <DuplicateList candidates={candidates} />
                  <p className="text-small">If one of these is yours, go back and search for it. Otherwise confirm:</p>
                  <Checkbox id="ni-ack" label="My institution is not in this list" checked={ack} onChange={(e) => setAck(e.target.checked)} />
                </div>
              )}
              <Field id="ni-short" label="Short name"><Input id="ni-short" value={ni.shortName} onChange={(e) => setNi({ ...ni, shortName: e.target.value })} /></Field>
              <Field id="ni-type" label="Type" error={errors.type}><Select id="ni-type" value={ni.type} onChange={(e) => setNi({ ...ni, type: e.target.value })}><option value="">Choose…</option>{instTypes.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}</Select></Field>
              <Field id="ni-city" label="City"><Input id="ni-city" value={ni.city} onChange={(e) => setNi({ ...ni, city: e.target.value })} /></Field>
              <Field id="ni-state" label="State"><Input id="ni-state" value={ni.state} onChange={(e) => setNi({ ...ni, state: e.target.value })} /></Field>
              <Field id="ni-web" label="Official website" error={errors.website}><Input id="ni-web" value={ni.website} onChange={(e) => setNi({ ...ni, website: e.target.value })} placeholder="https://" /></Field>
              <Field id="ni-email" label="Official email" error={errors.officialEmail}><Input id="ni-email" type="email" value={ni.officialEmail} onChange={(e) => setNi({ ...ni, officialEmail: e.target.value })} /></Field>
              <div className="sm:col-span-2"><Button size="sm" variant="ghost" onClick={() => setProposing(false)}>Back to search</Button></div>
            </div>
          )}
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <p className="font-semibold sm:col-span-2">{existing ? "Your details" : "2. Your details"}</p>
        <Field id="rq-type" label="Your role" error={errors.repType}><Select {...fieldA11y("rq-type", errors.repType)} value={f.repType} onChange={set("repType")}>{repTypes.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}</Select></Field>
        <Field id="rq-name" label="Full name" error={errors.fullName}><Input {...fieldA11y("rq-name", errors.fullName)} value={f.fullName} onChange={set("fullName")} /></Field>
        <Field id="rq-desig" label="Official designation" error={errors.designation}><Input {...fieldA11y("rq-desig", errors.designation)} value={f.designation} onChange={set("designation")} /></Field>
        <Field id="rq-email" label="Official email" hint="Your institution email, not a personal one" error={errors.officialEmail}><Input {...fieldA11y("rq-email", errors.officialEmail, true)} type="email" value={f.officialEmail} onChange={set("officialEmail")} /></Field>
        <Field id="rq-phone" label="Phone (optional)" error={errors.phone}><Input {...fieldA11y("rq-phone", errors.phone)} value={f.phone} onChange={set("phone")} /></Field>
        <Field id="rq-auth" label="Who authorised you? (optional)" hint="e.g. appointed by the Registrar, letter no. 12/2026" className="sm:col-span-2"><Textarea id="rq-auth" rows={2} value={f.authorizationInfo} onChange={set("authorizationInfo")} /></Field>
      </div>
      <div className="flex flex-wrap gap-2">
        {existing ? (
          <Button loading={busy === "save"} onClick={() => void send("/api/portal", body(false), "save", "Saved")}>Save changes</Button>
        ) : (
          <>
            <Button loading={busy === "submit"} disabled={!inst && !proposing} icon={<Send className="size-4" aria-hidden />} onClick={() => void send("/api/portal", body(true), "submit", "Request submitted")}>Submit for review</Button>
            <Button variant="outline" loading={busy === "draft"} disabled={!inst && !proposing} onClick={() => void send("/api/portal", body(false), "draft", "Saved as draft")}>Save as draft</Button>
          </>
        )}
      </div>
    </form>
  );
}

// ---------------------------------------------------------------- portal: delegation editor
export function DelegationEditor({ id, initial, events, editable }: { id: string; initial: { name: string; contactName: string; contactEmail: string; contactPhone: string; plannedParticipants: string; notes: string; eventIds: string[]; managers: Array<{ name: string; email: string; phone: string }> }; events: Opt[]; editable: boolean }) {
  const { send, busy, errors } = useSend();
  const [f, setF] = useState(initial);
  const [decl, setDecl] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  const payload = () => ({ op: "update-delegation", id, name: f.name || null, contactName: f.contactName || null, contactEmail: f.contactEmail || null, contactPhone: f.contactPhone || null, notes: f.notes || null, plannedParticipants: f.plannedParticipants ? Number(f.plannedParticipants) : null, eventIds: f.eventIds, managers: f.managers.filter((m) => m.name || m.email).map((m) => ({ ...m, phone: m.phone || null })) });
  return (
    <form className="space-y-5" onSubmit={(e) => e.preventDefault()}>
      <fieldset disabled={!editable} className="space-y-5">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field id="dl-name" label="Delegation name"><Input id="dl-name" value={f.name} onChange={set("name")} /></Field>
          <Field id="dl-planned" label="Expected participants" error={errors.plannedParticipants}><Input {...fieldA11y("dl-planned", errors.plannedParticipants)} inputMode="numeric" value={f.plannedParticipants} onChange={set("plannedParticipants")} /></Field>
          <Field id="dl-cname" label="Contact person" error={errors.contactName}><Input {...fieldA11y("dl-cname", errors.contactName)} value={f.contactName} onChange={set("contactName")} /></Field>
          <Field id="dl-cemail" label="Contact email" error={errors.contactEmail}><Input {...fieldA11y("dl-cemail", errors.contactEmail)} type="email" value={f.contactEmail} onChange={set("contactEmail")} /></Field>
          <Field id="dl-cphone" label="Contact phone"><Input id="dl-cphone" value={f.contactPhone} onChange={set("contactPhone")} /></Field>
        </div>
        <div>
          <p className="font-semibold">Events you intend to enter</p>
          {errors.eventIds && <p className="text-small text-danger-fg">{errors.eventIds}</p>}
          <div className="mt-2 grid gap-1 sm:grid-cols-2">
            {events.map((e) => <Checkbox key={e.value} id={`ev-${e.value}`} label={e.label} checked={f.eventIds.includes(e.value)} onChange={(x) => setF({ ...f, eventIds: x.target.checked ? [...f.eventIds, e.value] : f.eventIds.filter((v) => v !== e.value) })} />)}
            {events.length === 0 && <p className="text-small text-muted">This tournament has no events yet.</p>}
          </div>
        </div>
        <div className="space-y-2">
          <p className="font-semibold">Team managers</p>
          {errors.managers && <p className="text-small text-danger-fg">{errors.managers}</p>}
          {f.managers.map((m, i) => (
            <div key={i} className="grid gap-2 sm:grid-cols-[1fr_1fr_10rem_auto]">
              <Input aria-label={`Manager ${i + 1} name`} placeholder="Name" value={m.name} onChange={(e) => setF({ ...f, managers: f.managers.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} />
              <Input aria-label={`Manager ${i + 1} email`} placeholder="Email" type="email" value={m.email} onChange={(e) => setF({ ...f, managers: f.managers.map((x, j) => (j === i ? { ...x, email: e.target.value } : x)) })} />
              <Input aria-label={`Manager ${i + 1} phone`} placeholder="Phone" value={m.phone} onChange={(e) => setF({ ...f, managers: f.managers.map((x, j) => (j === i ? { ...x, phone: e.target.value } : x)) })} />
              <Button size="sm" variant="ghost" icon={<Trash2 className="size-4" aria-hidden />} aria-label={`Remove manager ${i + 1}`} onClick={() => setF({ ...f, managers: f.managers.filter((_, j) => j !== i) })} />
            </div>
          ))}
          <Button size="sm" variant="outline" icon={<Plus className="size-4" aria-hidden />} onClick={() => setF({ ...f, managers: [...f.managers, { name: "", email: "", phone: "" }] })}>Add team manager</Button>
        </div>
        <Field id="dl-notes" label="Notes for the organisers"><Textarea id="dl-notes" rows={2} value={f.notes} onChange={set("notes")} /></Field>
      </fieldset>
      {editable && (
        <div className="space-y-3 rounded-xl border border-border p-4">
          <Button variant="outline" loading={busy === "save"} onClick={() => void send("/api/portal", payload(), "save", "Delegation saved")}>Save</Button>
          <Checkbox id="dl-decl" label="I declare, on behalf of my institution, that this delegation's details are correct and that our participants will follow the tournament's rules." checked={decl} onChange={(e) => setDecl(e.target.checked)} />
          {errors.declaration && <p className="text-small text-danger-fg">{errors.declaration}</p>}
          <Button icon={<Send className="size-4" aria-hidden />} loading={busy === "submit"} disabled={!decl} onClick={async () => { if (await send("/api/portal", payload(), "submit")) await send("/api/portal", { op: "submit-delegation", id, declaration: decl }, "submit", "Delegation submitted"); }}>Save and submit</Button>
        </div>
      )}
    </form>
  );
}

/** Accept / decline an invitation (portal). */
export function RespondInvitation({ invitationId }: { invitationId: string }) {
  const { send, busy } = useSend();
  const router = useRouter();
  const [note, setNote] = useState("");
  const [declining, setDeclining] = useState(false);
  return (
    <div className="flex flex-wrap items-end gap-2">
      <Button size="sm" icon={<Check className="size-4" aria-hidden />} loading={busy === "acc"} onClick={async () => { const r = await send<{ delegationId: string | null }>("/api/portal", { op: "respond", invitationId, accept: true }, "acc", "Accepted: your delegation is open"); if (r?.delegationId) router.push(`/portal/delegations/${r.delegationId}`); }}>Accept</Button>
      {declining ? (
        <>
          <Input aria-label="Reason for declining (optional)" placeholder="Reason (optional)" value={note} onChange={(e) => setNote(e.target.value)} className="w-auto" />
          <Button size="sm" variant="danger" loading={busy === "dec"} onClick={() => void send("/api/portal", { op: "respond", invitationId, accept: false, note }, "dec", "Declined")}>Decline</Button>
          <Button size="sm" variant="ghost" icon={<X className="size-4" aria-hidden />} onClick={() => setDeclining(false)}>Cancel</Button>
        </>
      ) : (
        <Button size="sm" variant="outline" onClick={() => setDeclining(true)}>Decline…</Button>
      )}
    </div>
  );
}

/** Generic one-click POST button with optional prompt for a reason. */
export function PostButton({ endpoint, body, label, success, variant = "outline", promptReason, redirectTo }: { endpoint: string; body: Record<string, unknown>; label: string; success: string; variant?: "primary" | "outline" | "danger" | "ghost"; promptReason?: string; redirectTo?: (data: Record<string, unknown>) => string | null }) {
  const { send, busy } = useSend();
  const router = useRouter();
  return (
    <Button size="sm" variant={variant} loading={busy === "pb"} onClick={async () => {
      let extra = {};
      if (promptReason) { const r = window.prompt(promptReason); if (!r || r.trim().length < 3) return; extra = { reason: r }; }
      const d = await send<Record<string, unknown>>(endpoint, { ...body, ...extra }, "pb", success);
      const to = d && redirectTo?.(d);
      if (to) router.push(to);
    }}>{label}</Button>
  );
}

/** Mapping row actions in the name review list. */
export function MappingActions({ id, status, suggestions, institutions, types }: { id: string; status: string; suggestions: Array<{ id: string; name: string; score: number }>; institutions: Opt[]; types: Opt[] }) {
  const { send, busy, candidates } = useSend();
  const [target, setTarget] = useState(suggestions[0]?.id ?? "");
  const [type, setType] = useState("COLLEGE");
  const [ack, setAck] = useState(false);
  if (status === "MAPPED" || status === "IGNORED") return <Button size="sm" variant="ghost" loading={busy === "undo"} onClick={() => void send("/api/admin/institutions", { op: "mapping", id, action: "UNDO" }, "undo", "Undone")}>Undo</Button>;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-end gap-2">
        <Select aria-label="Link to institution" value={target} onChange={(e) => setTarget(e.target.value)} className="w-auto max-w-xs">
          <option value="">Link to…</option>
          {suggestions.length > 0 && <optgroup label="Suggested">{suggestions.map((s) => <option key={s.id} value={s.id}>{s.name} ({Math.round(s.score * 100)}%)</option>)}</optgroup>}
          <optgroup label="All institutions">{institutions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</optgroup>
        </Select>
        <Button size="sm" loading={busy === "map"} disabled={!target} onClick={() => void send("/api/admin/institutions", { op: "mapping", id, action: "MAP", institutionId: target }, "map", "Linked")}>Link</Button>
        <Select aria-label="Type for a new institution" value={type} onChange={(e) => setType(e.target.value)} className="w-auto">{types.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}</Select>
        <Button size="sm" variant="outline" loading={busy === "create"} onClick={() => void send("/api/admin/institutions", { op: "mapping", id, action: "CREATE", type, acknowledgeDuplicates: ack }, "create", "Institution created (pending verification) and linked")}>Create new</Button>
        <Button size="sm" variant="ghost" loading={busy === "ignore"} onClick={() => void send("/api/admin/institutions", { op: "mapping", id, action: "IGNORE" }, "ignore", "Ignored")}>Ignore</Button>
      </div>
      {candidates && candidates.length > 0 && (<><DuplicateList candidates={candidates} href={(x) => `/admin/institutions/${x}`} /><Checkbox id={`mp-ack-${id}`} label="It's a different institution; create it anyway" checked={ack} onChange={(e) => setAck(e.target.checked)} /></>)}
    </div>
  );
}

export function SignupForm({ emailReady }: { emailReady: boolean }) {
  const [f, setF] = useState({ name: "", email: "" });
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!emailReady) return <Alert tone="info" title="Self sign-up isn't available yet">It needs email delivery, which isn&apos;t set up. Ask the MIT-WPU sports office to invite you; you&apos;ll get a link to set your password.</Alert>;
  return (
    <form className="space-y-4" onSubmit={async (e) => {
      e.preventDefault();
      setBusy(true);
      const r = await api<{ message: string }>("/api/institutions/signup", { body: f });
      setBusy(false);
      if (!r.ok) return setErr(r.fieldErrors.email ?? r.fieldErrors.name ?? r.error);
      setErr(null);
      setMsg(r.data.message);
    }}>
      {msg && <Alert tone="success">{msg}</Alert>}
      {err && <Alert tone="danger">{err}</Alert>}
      <Field id="su-name" label="Full name"><Input id="su-name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
      <Field id="su-email" label="Official email"><Input id="su-email" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
      <Button type="submit" loading={busy} className="w-full">Create account</Button>
    </form>
  );
}

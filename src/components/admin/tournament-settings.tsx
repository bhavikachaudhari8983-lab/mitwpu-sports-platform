"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Settings2, UserPlus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, fieldA11y } from "@/components/ui/field";
import { useToast } from "@/components/ui/toast";
import { api } from "@/lib/client-api";

export type TournamentConfigRow = {
  description: string; venueText: string; timezone: string; rulesText: string; termsText: string; withdrawalPolicy: string;
  disqualificationRules: string; organisingCommittee: string; sponsorsText: string; contactName: string; contactEmail: string;
  contactPhone: string; emergencyInfo: string; requiredDocs: string; entryFee: string; ageCutoffDate: string;
};
export type StaffOption = { id: string; name: string; role: string };
export type Assignment = { id: string; staffId: string; name: string; role: string; roleLabel: string; court: string | null; expiresAt: string | null; assignedBy: string };

const TEXT_FIELDS: Array<[keyof TournamentConfigRow, string, string]> = [
  ["description", "Description (public)", "What the tournament is, who it is for"],
  ["venueText", "Venues (public)", "e.g. Dronacharya Sports Complex, MIT-WPU Kothrud"],
  ["rulesText", "Rules and scoring format (public)", "General rules; sport rules are set per event"],
  ["termsText", "Terms and conditions (public)", ""],
  ["withdrawalPolicy", "Withdrawal policy (public)", "Until when teams can withdraw, refunds"],
  ["disqualificationRules", "Disqualification rules (public)", "Misconduct, ineligible players, no-shows"],
  ["organisingCommittee", "Organising committee (public)", "One person per line: name — role"],
  ["sponsorsText", "Sponsors (public)", "One per line"],
  ["emergencyInfo", "Emergency / medical contact at the venue (public)", ""],
];

/** Tournament configuration and staff roles, under each tournament in Admin → Tournaments. */
export function TournamentSettings({ id, config, staff, assignments, courts, roles }: { id: string; config: TournamentConfigRow; staff: StaffOption[]; assignments: Assignment[]; courts: Array<{ id: string; label: string }>; roles: Array<{ value: string; label: string }> }) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState(config);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [assign, setAssign] = useState({ staffId: "", role: roles[0]?.value ?? "", courtId: "", expiresAt: "" });

  async function send(body: Record<string, unknown>, success: string) {
    setBusy(true);
    const r = await api("/api/admin/tournaments", { body });
    setBusy(false);
    if (!r.ok) {
      toast.error("Not saved", r.error);
      setErrors(Object.fromEntries(Object.entries(r.fieldErrors).map(([k, v]) => [k.replace(/^config\./, ""), v])));
      return false;
    }
    setErrors({});
    toast.success(success);
    router.refresh();
    return true;
  }

  const set = (k: keyof TournamentConfigRow) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <div className="mt-3">
      <Button size="sm" variant="outline" icon={<Settings2 className="size-4" aria-hidden />} onClick={() => setOpen((v) => !v)}>
        {open ? "Hide settings and staff" : "Settings and staff"}
      </Button>
      {open && (
        <div className="mt-3 space-y-6 rounded-xl border border-border p-4">
          <form
            className="grid gap-4 sm:grid-cols-2"
            onSubmit={async (e) => {
              e.preventDefault();
              await send({ op: "config", id, config: { ...f, entryFee: f.entryFee === "" ? null : Number(f.entryFee) } }, "Settings saved");
            }}
          >
            {TEXT_FIELDS.map(([k, label, hint]) => (
              <Field key={k} id={`${id}-${k}`} label={label} hint={hint || undefined} error={errors[k]} className="sm:col-span-2">
                <textarea {...fieldA11y(`${id}-${k}`, errors[k], !!hint)} value={f[k]} onChange={set(k)} rows={k === "description" || k === "rulesText" ? 3 : 2} className="w-full rounded-lg border border-border-strong bg-surface px-3 py-2" />
              </Field>
            ))}
            <Field id={`${id}-cname`} label="Contact person (public)" error={errors.contactName}><Input {...fieldA11y(`${id}-cname`, errors.contactName)} value={f.contactName} onChange={set("contactName")} /></Field>
            <Field id={`${id}-cmail`} label="Contact email (public)" error={errors.contactEmail}><Input {...fieldA11y(`${id}-cmail`, errors.contactEmail)} type="email" value={f.contactEmail} onChange={set("contactEmail")} /></Field>
            <Field id={`${id}-cphone`} label="Contact phone (public)" error={errors.contactPhone}><Input {...fieldA11y(`${id}-cphone`, errors.contactPhone)} value={f.contactPhone} onChange={set("contactPhone")} /></Field>
            <Field id={`${id}-tz`} label="Time zone" error={errors.timezone}><Input {...fieldA11y(`${id}-tz`, errors.timezone)} value={f.timezone} onChange={set("timezone")} /></Field>
            <Field id={`${id}-fee`} label="Entry fee (₹, 0 = free)" hint="Recorded as paid by the registration manager until online payment is connected." error={errors.entryFee}>
              <Input {...fieldA11y(`${id}-fee`, errors.entryFee, true)} inputMode="numeric" value={f.entryFee} onChange={set("entryFee")} />
            </Field>
            <Field id={`${id}-age`} label="Age cut-off date" hint="Ages are calculated on this date (AIU: 1 July of the session)." error={errors.ageCutoffDate}>
              <Input {...fieldA11y(`${id}-age`, errors.ageCutoffDate, true)} type="date" value={f.ageCutoffDate} onChange={set("ageCutoffDate")} />
            </Field>
            <Field id={`${id}-docs`} label="Required documents" hint="Comma-separated, e.g. BONAFIDE,COLLEGE_ID,MEDICAL_CERT" error={errors.requiredDocs} className="sm:col-span-2">
              <Input {...fieldA11y(`${id}-docs`, errors.requiredDocs, true)} value={f.requiredDocs} onChange={set("requiredDocs")} className="font-mono" />
            </Field>
            <div className="sm:col-span-2">
              <Button type="submit" loading={busy}>Save settings</Button>
            </div>
          </form>

          <div className="space-y-3">
            <p className="font-semibold">Tournament staff</p>
            <p className="text-small text-muted">Roles apply to this tournament only. A referee can score and confirm its matches, but can&apos;t change its settings, decide registrations or open identity documents. Nobody can change their own roles; removed roles stay in the history with the reason.</p>
            <ul className="divide-y divide-border rounded-lg border border-border">
              {assignments.length === 0 && <li className="p-3 text-small text-muted">No staff assigned yet. Global admins can do everything.</li>}
              {assignments.map((a) => (
                <li key={a.id} className="flex items-center justify-between gap-2 p-3">
                  <span>
                    <span className="font-semibold">{a.name}</span> · {a.roleLabel}
                    {a.court ? <span className="text-muted"> · {a.court}</span> : null}
                    <span className="block text-small text-muted">Given by {a.assignedBy}{a.expiresAt ? ` · ends ${a.expiresAt}` : ""}</span>
                  </span>
                  <Button size="sm" variant="ghost" icon={<X className="size-4" aria-hidden />} aria-label={`Remove ${a.name} as ${a.roleLabel}`} onClick={() => {
                    const reason = window.prompt(`Why is ${a.name} no longer ${a.roleLabel}? (kept in the audit log)`);
                    if (reason && reason.trim().length >= 3) void send({ op: "remove-staff", id, assignmentId: a.id, reason }, "Role removed");
                  }}>
                    Remove
                  </Button>
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap items-end gap-2">
              <Select aria-label="Staff member" value={assign.staffId} onChange={(e) => setAssign({ ...assign, staffId: e.target.value })} className="w-auto">
                <option value="">Choose staff…</option>
                {staff.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.role.toLowerCase().replace("_", " ")})</option>)}
              </Select>
              <Select aria-label="Role" value={assign.role} onChange={(e) => setAssign({ ...assign, role: e.target.value })} className="w-auto">
                {roles.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
              </Select>
              <Select aria-label="Court (optional)" value={assign.courtId} onChange={(e) => setAssign({ ...assign, courtId: e.target.value })} className="w-auto">
                <option value="">All courts</option>
                {courts.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
              </Select>
              <label className="text-small text-muted">
                Ends (optional)
                <Input type="date" aria-label="Role ends on (optional)" value={assign.expiresAt} onChange={(e) => setAssign({ ...assign, expiresAt: e.target.value })} className="w-auto" />
              </label>
              <Button size="sm" icon={<UserPlus className="size-4" aria-hidden />} disabled={!assign.staffId} loading={busy} onClick={() => void send({ op: "assign-staff", id, staffId: assign.staffId, role: assign.role, courtId: assign.courtId || null, expiresAt: assign.expiresAt || null }, "Staff assigned")}>
                Assign
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

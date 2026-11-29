"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/field";
import { useToast } from "@/components/ui/toast";
import { api } from "@/lib/client-api";
import { cn } from "@/lib/utils";

export type ChecklistView = { item: string; label: string; required: boolean; status: string; notes: string | null; by: string | null; at: string | null; history: Array<{ status: string; notes: string | null; by: string; at: string }> };
export type EntryView = { id: string; label: string; regNumber: string | null; status: string; statusLabel: string; reason: string | null; feePaid: boolean; fee: number | null; moves: Array<{ to: string; label: string }>; history: Array<{ from: string; to: string; reason: string | null; by: string; at: string }> };

const TONE: Record<string, string> = { PASSED: "bg-success-bg text-success-fg", OVERRIDDEN: "bg-info-bg text-info-fg", FAILED: "bg-danger-bg text-danger-fg", CORRECTION_REQUESTED: "bg-warning-bg text-warning-fg", RESUBMITTED: "bg-info-bg text-info-fg", PENDING: "bg-neutral-bg text-neutral-fg" };

function useOp(studentId: string) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  async function run(body: Record<string, unknown>, key: string, success: string) {
    setBusy(key);
    const r = await api(`/api/admin/students/${studentId}/entries`, { body });
    setBusy(null);
    if (!r.ok) { toast.error("Not saved", r.error); return false; }
    toast.success(success);
    router.refresh();
    return true;
  }
  return { run, busy };
}

/** Per-item verification checklist: who checked what and when; corrections and overrides keep their history. */
export function VerificationChecklist({ studentId, rows }: { studentId: string; rows: ChecklistView[] }) {
  const { run, busy } = useOp(studentId);
  const [notes, setNotes] = useState<Record<string, string>>({});
  return (
    <ul className="divide-y divide-border">
      {rows.map((r) => (
        <li key={r.item} className="space-y-2 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold">{r.label}</span>
            {r.required && <span className="text-small text-muted">required</span>}
            <span className={cn("rounded-full px-2 py-0.5 text-small font-semibold", TONE[r.status] ?? TONE.PENDING)}>{r.status.replace("_", " ").toLowerCase()}</span>
            {r.by && <span className="text-small text-muted">· {r.by}, {r.at}</span>}
          </div>
          {r.notes && <p className="text-small text-muted">{r.notes}</p>}
          <div className="flex flex-wrap gap-2">
            <Input aria-label={`Note for ${r.label}`} value={notes[r.item] ?? ""} onChange={(e) => setNotes({ ...notes, [r.item]: e.target.value })} placeholder="Note (required to fail, request a correction or override)" className="min-w-60 flex-1" />
            <Button size="sm" variant="success" loading={busy === `${r.item}-PASSED`} onClick={() => void run({ op: "check", item: r.item, status: "PASSED", notes: notes[r.item] || null }, `${r.item}-PASSED`, "Check passed")}>Pass</Button>
            <Button size="sm" variant="outline" loading={busy === `${r.item}-CORRECTION_REQUESTED`} onClick={() => void run({ op: "check", item: r.item, status: "CORRECTION_REQUESTED", notes: notes[r.item] || null }, `${r.item}-CORRECTION_REQUESTED`, "Correction requested")}>Ask to correct</Button>
            <Button size="sm" variant="danger" loading={busy === `${r.item}-FAILED`} onClick={() => void run({ op: "check", item: r.item, status: "FAILED", notes: notes[r.item] || null }, `${r.item}-FAILED`, "Check failed")}>Fail</Button>
            {(r.status === "FAILED" || r.status === "CORRECTION_REQUESTED") && (
              <Button size="sm" variant="ghost" loading={busy === `${r.item}-OVERRIDDEN`} onClick={() => void run({ op: "check", item: r.item, status: "OVERRIDDEN", notes: notes[r.item] || null }, `${r.item}-OVERRIDDEN`, "Override recorded")}>Override</Button>
            )}
          </div>
          {r.history.length > 1 && (
            <details className="text-small">
              <summary className="cursor-pointer text-muted">History ({r.history.length})</summary>
              <ol className="mt-1 space-y-0.5">
                {r.history.map((h, i) => <li key={i}>{h.at} · {h.status.toLowerCase().replace("_", " ")} · {h.by}{h.notes ? ` — ${h.notes}` : ""}</li>)}
              </ol>
            </details>
          )}
        </li>
      ))}
    </ul>
  );
}

/** Each event entry: number, status, fee, decisions with reasons, and history. */
export function EntriesPanel({ studentId, entries }: { studentId: string; entries: EntryView[] }) {
  const { run, busy } = useOp(studentId);
  const [pick, setPick] = useState<Record<string, { to: string; reason: string }>>({});
  if (!entries.length) return <p className="text-muted">No entries.</p>;
  return (
    <ul className="divide-y divide-border">
      {entries.map((e) => {
        const p = pick[e.id] ?? { to: "", reason: "" };
        return (
          <li key={e.id} className="space-y-2 py-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold">{e.label}</span>
              <span className="font-mono text-small text-muted">{e.regNumber ?? "no number yet"}</span>
              <span className={cn("rounded-full px-2 py-0.5 text-small font-semibold", e.status === "APPROVED" ? TONE.PASSED : ["REJECTED", "DISQUALIFIED"].includes(e.status) ? TONE.FAILED : TONE.CORRECTION_REQUESTED)}>{e.statusLabel}</span>
              {e.fee ? (
                <label className="ml-auto inline-flex items-center gap-2 text-small">
                  <input type="checkbox" checked={e.feePaid} disabled={busy === `fee-${e.id}`} onChange={(ev) => void run({ op: "fee", registrationId: e.id, paid: ev.target.checked }, `fee-${e.id}`, "Fee updated")} />
                  Fee ₹{e.fee} received
                </label>
              ) : null}
            </div>
            {e.reason && <p className="text-small text-muted">{e.reason}</p>}
            {e.moves.length > 0 && (
              <div className="flex flex-wrap gap-2">
                <Select aria-label={`Change status of ${e.label}`} value={p.to} onChange={(ev) => setPick({ ...pick, [e.id]: { ...p, to: ev.target.value } })} className="w-auto">
                  <option value="">Change status…</option>
                  {e.moves.map((m) => <option key={m.to} value={m.to}>{m.label}</option>)}
                </Select>
                {p.to && (
                  <>
                    <Input aria-label="Reason" value={p.reason} onChange={(ev) => setPick({ ...pick, [e.id]: { ...p, reason: ev.target.value } })} placeholder="Reason (shown to the athlete)" className="min-w-60 flex-1" />
                    <Button size="sm" loading={busy === `st-${e.id}`} onClick={async () => { if (await run({ op: "entry-status", registrationId: e.id, to: p.to, reason: p.reason || null }, `st-${e.id}`, "Entry updated")) setPick({ ...pick, [e.id]: { to: "", reason: "" } }); }}>Save</Button>
                  </>
                )}
              </div>
            )}
            {e.history.length > 0 && (
              <details className="text-small">
                <summary className="cursor-pointer text-muted">History ({e.history.length})</summary>
                <ol className="mt-1 space-y-0.5">{e.history.map((h, i) => <li key={i}>{h.at} · {h.from} → {h.to} · {h.by}{h.reason ? ` — ${h.reason}` : ""}</li>)}</ol>
              </details>
            )}
          </li>
        );
      })}
    </ul>
  );
}

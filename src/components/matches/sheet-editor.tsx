"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, fieldA11y } from "@/components/ui/field";
import { useToast } from "@/components/ui/toast";

export type SquadPlayer = { studentId: string; name: string; shirt: number | null; squadRole?: string | null; eligibility: string | null };
type Initial = { players: Array<{ studentId: string; role: string; shirt: number | null; position?: string | null }>; captainId?: string | null; viceCaptainId?: string | null } | null;

/**
 * Builds a team sheet from the approved squad: starter / substitute / not listed per player, shirt numbers, captain.
 * The server re-checks everything (squad, eligibility, numbers); problems come back as a message.
 */
export function SheetEditor({ endpoint, teamId, squad, initial, playersOnField, maxSubs, substitutions }: { endpoint: string; teamId: string; squad: SquadPlayer[]; initial: Initial; playersOnField: number | null; maxSubs: number | null; substitutions: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [rows, setRows] = useState(() => squad.map((p) => {
    const i = initial?.players.find((x) => x.studentId === p.studentId);
    return { ...p, role: (i?.role ?? (p.squadRole === "STARTER" ? "STARTER" : p.squadRole === "SUBSTITUTE" || p.squadRole === "BENCH" ? "SUBSTITUTE" : "")) as "" | "STARTER" | "SUBSTITUTE", shirtIn: String(i?.shirt ?? p.shirt ?? ""), position: i?.position ?? "" };
  }));
  const [captain, setCaptain] = useState(initial?.captainId ?? "");
  const [vice, setVice] = useState(initial?.viceCaptainId ?? "");
  const [busy, setBusy] = useState(false);
  const starters = rows.filter((r) => r.role === "STARTER").length, subs = rows.filter((r) => r.role === "SUBSTITUTE").length;
  const listed = useMemo(() => rows.filter((r) => r.role), [rows]);
  async function submit() {
    setBusy(true);
    const body = { op: "sheet-submit", teamId, sheet: { players: listed.map((r) => ({ studentId: r.studentId, role: r.role, shirt: r.shirtIn ? Number(r.shirtIn) : null, position: r.position || null })), captainId: captain || null, viceCaptainId: vice || null } };
    const res = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const json = res ? ((await res.json().catch(() => ({}))) as { error?: string }) : { error: "Network error: nothing was saved." };
    setBusy(false);
    if (!res?.ok) { toast.error("Team sheet not submitted", json.error ?? ""); return; }
    toast.success("Team sheet submitted", "An official reviews it before the match.");
    router.refresh();
  }
  return (
    <div className="space-y-3">
      <p className="text-small text-muted">{playersOnField ? `${playersOnField} starters` : "Starters"}{substitutions ? `${maxSubs != null ? `, up to ${maxSubs} substitutes` : ", substitutes"}` : ""}. Selected: {starters} starters, {subs} substitutes.</p>
      <div className="overflow-x-auto rounded-xl border border-border">
        <table className="w-full text-small">
          <thead className="bg-surface-2 text-left"><tr><th className="p-2">Player</th><th className="p-2">On the sheet</th><th className="p-2">Shirt</th><th className="p-2">Position</th></tr></thead>
          <tbody className="divide-y divide-border">
            {rows.map((r, i) => (
              <tr key={r.studentId}>
                <td className="p-2">{r.name}{r.eligibility && <div className="text-warning-fg">{r.eligibility}</div>}</td>
                <td className="p-2">
                  <select aria-label={`${r.name}: on the sheet`} className="rounded-md border border-border bg-transparent px-2 py-1" value={r.role} onChange={(e) => setRows((cur) => cur.map((x, j) => (j === i ? { ...x, role: e.target.value as "" | "STARTER" | "SUBSTITUTE" } : x)))}>
                    <option value="">Not listed</option><option value="STARTER">Starter</option>{substitutions && <option value="SUBSTITUTE">Substitute</option>}
                  </select>
                </td>
                <td className="p-2"><input aria-label={`${r.name}: shirt`} inputMode="numeric" className="w-16 rounded-md border border-border bg-transparent px-2 py-1" value={r.shirtIn} onChange={(e) => setRows((cur) => cur.map((x, j) => (j === i ? { ...x, shirtIn: e.target.value.replace(/\D/g, "").slice(0, 3) } : x)))} /></td>
                <td className="p-2"><input aria-label={`${r.name}: position`} className="w-28 rounded-md border border-border bg-transparent px-2 py-1" value={r.position} onChange={(e) => setRows((cur) => cur.map((x, j) => (j === i ? { ...x, position: e.target.value.slice(0, 40) } : x)))} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field id={`cap-${teamId}`} label="Captain"><Select {...fieldA11y(`cap-${teamId}`)} value={captain} onChange={(e) => setCaptain(e.target.value)}><option value="">—</option>{listed.map((r) => <option key={r.studentId} value={r.studentId}>{r.name}</option>)}</Select></Field>
        <Field id={`vc-${teamId}`} label="Vice-captain"><Select {...fieldA11y(`vc-${teamId}`)} value={vice} onChange={(e) => setVice(e.target.value)}><option value="">—</option>{listed.map((r) => <option key={r.studentId} value={r.studentId}>{r.name}</option>)}</Select></Field>
      </div>
      <Button onClick={() => void submit()} loading={busy} disabled={!listed.length}>Submit team sheet</Button>
    </div>
  );
}

/** A protest with an optional evidence file (image or PDF). */
export function DisputeForm({ endpoint, teamId }: { endpoint: string; teamId: string | null }) {
  const router = useRouter();
  const toast = useToast();
  const [reason, setReason] = useState("");
  const [description, setDescription] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit() {
    setBusy(true);
    const fd = new FormData();
    fd.set("reason", reason); fd.set("description", description); if (teamId) fd.set("teamId", teamId); if (file) fd.set("file", file);
    const res = await fetch(endpoint, { method: "POST", body: fd }).catch(() => null);
    const json = res ? ((await res.json().catch(() => ({}))) as { error?: string }) : { error: "Network error: nothing was sent." };
    setBusy(false);
    if (!res?.ok) { toast.error("Protest not lodged", json.error ?? ""); return; }
    toast.success("Protest lodged", "The organisers review it. The result doesn't count while it is open.");
    setReason(""); setDescription(""); setFile(null);
    router.refresh();
  }
  return (
    <div className="space-y-3">
      <Field id="dp-r" label="Reason"><Input {...fieldA11y("dp-r")} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Ineligible player fielded in the second half" /></Field>
      <Field id="dp-d" label="Details"><Input {...fieldA11y("dp-d")} value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
      <Field id="dp-f" label="Evidence (optional: JPG, PNG, WEBP or PDF, up to 5 MB)"><input id="dp-f" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></Field>
      <Button variant="danger" onClick={() => void submit()} loading={busy} disabled={reason.trim().length < 5}>Lodge protest</Button>
    </div>
  );
}

/** Attach (or replace) an incident's document: image or PDF, up to 5 MB. */
export function IncidentUpload({ matchId, incidentId, hasDocument }: { matchId: string; incidentId: string; hasDocument: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  return (
    <label className="inline-flex cursor-pointer items-center gap-1 text-small underline underline-offset-4">
      {busy ? "Uploading…" : hasDocument ? "Replace document" : "Attach document"}
      <input type="file" className="sr-only" accept="image/jpeg,image/png,image/webp,application/pdf" disabled={busy} onChange={async (e) => {
        const f = e.target.files?.[0];
        if (!f) return;
        setBusy(true);
        const fd = new FormData(); fd.set("file", f);
        const res = await fetch(`/api/matches/${matchId}/files/incident/${incidentId}`, { method: "POST", body: fd }).catch(() => null);
        const json = res ? ((await res.json().catch(() => ({}))) as { error?: string }) : { error: "Network error: nothing was uploaded." };
        setBusy(false);
        e.target.value = "";
        if (!res?.ok) { toast.error("Not uploaded", json.error ?? ""); return; }
        toast.success("Document attached");
        router.refresh();
      }} />
    </label>
  );
}

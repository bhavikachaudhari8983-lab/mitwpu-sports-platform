"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Crown, Lock, Plus, UserMinus, UserPlus } from "lucide-react";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, fieldA11y } from "@/components/ui/field";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/components/ui/toast";
import { api } from "@/lib/client-api";

type Team = { id: string; name: string; regNumber: string | null; event: string; status: string; statusLabel: string; reason: string | null; locked: boolean; captainId: string | null; members: Array<{ id: string; name: string; sportsId: string | null }>; replacements: Array<{ id: string; status: string; reason: string; note: string | null }> };

export function ManagerTeams({ events, teams }: { events: Array<{ id: string; label: string; min: number | null; max: number | null }>; teams: Team[] }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [form, setForm] = useState({ eventId: "", name: "", shortName: "", coachName: "", contactPhone: "" });
  const [add, setAdd] = useState<Record<string, string>>({});
  const [rep, setRep] = useState<Record<string, { out: string; inId: string; reason: string }>>({});

  async function run(body: Record<string, unknown>, key: string, success: string) {
    setBusy(key);
    const r = await api("/api/manager", { body });
    setBusy(null);
    if (!r.ok) { toast.error("Not saved", r.error); setErrors(r.fieldErrors); return false; }
    setErrors({});
    toast.success(success);
    router.refresh();
    return true;
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader title="Register a team" description={events.length ? "Team events open for registration to your institution." : "No team event is open for registration right now."} />
        {events.length > 0 && (
          <CardBody>
            <form className="grid gap-4 sm:grid-cols-2" onSubmit={async (e) => { e.preventDefault(); if (await run({ op: "create", ...form }, "create", "Team created")) setForm({ eventId: "", name: "", shortName: "", coachName: "", contactPhone: "" }); }}>
              <Field id="m-ev" label="Event" required className="sm:col-span-2" error={errors.eventId}>
                <Select {...fieldA11y("m-ev", errors.eventId)} value={form.eventId} onChange={(e) => setForm({ ...form, eventId: e.target.value })}>
                  <option value="">Choose…</option>
                  {events.map((e) => <option key={e.id} value={e.id}>{e.label}{e.min || e.max ? ` (squad ${e.min ?? "?"}–${e.max ?? "?"})` : ""}</option>)}
                </Select>
              </Field>
              <Field id="m-name" label="Team name" required error={errors.name}><Input {...fieldA11y("m-name", errors.name)} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
              <Field id="m-short" label="Short name (scoreboard)" required error={errors.shortName}><Input {...fieldA11y("m-short", errors.shortName)} value={form.shortName} onChange={(e) => setForm({ ...form, shortName: e.target.value.toUpperCase().slice(0, 5) })} /></Field>
              <Field id="m-coach" label="Coach" error={errors.coachName}><Input {...fieldA11y("m-coach", errors.coachName)} value={form.coachName} onChange={(e) => setForm({ ...form, coachName: e.target.value })} /></Field>
              <Field id="m-phone" label="Team contact phone" error={errors.contactPhone}><Input {...fieldA11y("m-phone", errors.contactPhone)} inputMode="tel" value={form.contactPhone} onChange={(e) => setForm({ ...form, contactPhone: e.target.value })} /></Field>
              <div><Button type="submit" loading={busy === "create"} icon={<Plus className="size-4" aria-hidden />} disabled={!form.eventId}>Create team</Button></div>
            </form>
          </CardBody>
        )}
      </Card>

      {teams.map((t) => {
        const r = rep[t.id] ?? { out: "", inId: "", reason: "" };
        return (
          <Card key={t.id}>
            <CardHeader title={t.name} description={`${t.event}${t.regNumber ? ` · ${t.regNumber}` : ""}`} action={<Badge tone={t.status === "APPROVED" ? "success" : ["REJECTED", "DISQUALIFIED"].includes(t.status) ? "danger" : "warning"}>{t.statusLabel}</Badge>} />
            <CardBody className="space-y-4">
              {t.reason && <p className="text-small text-muted">{t.reason}</p>}
              <p><a className="text-small font-semibold underline underline-offset-4" href={`/portal/teams/${t.id}`}>Manage the squad: players, places, captaincy, submission, replacements →</a> · <a className="text-small underline underline-offset-4" href={`/portal/registrations/team/${t.id}`}>Registration (form, documents, receipt)</a></p>
              <ul className="divide-y divide-border rounded-lg border border-border">
                {t.members.length === 0 && <li className="p-3 text-small text-muted">No players yet.</li>}
                {t.members.map((m) => (
                  <li key={m.id} className="flex flex-wrap items-center gap-2 p-3">
                    <span className="font-semibold">{m.name}</span>
                    <span className="font-mono text-small text-muted">{m.sportsId}</span>
                    {t.captainId === m.id && <Badge tone="info" icon={<Crown className="size-3.5" aria-hidden />}>Captain</Badge>}
                    {!t.locked && (
                      <span className="ml-auto flex gap-2">
                        {t.captainId !== m.id && <Button size="sm" variant="ghost" onClick={() => void run({ op: "captain", teamId: t.id, studentId: m.id }, `c-${m.id}`, "Captain set")}>Make captain</Button>}
                        <Button size="sm" variant="ghost" icon={<UserMinus className="size-4" aria-hidden />} onClick={() => void run({ op: "remove", teamId: t.id, studentId: m.id }, `r-${m.id}`, "Removed")}>Remove</Button>
                      </span>
                    )}
                  </li>
                ))}
              </ul>
              {!t.locked ? (
                <div className="flex flex-wrap items-end gap-2">
                  <Input aria-label="Player's Sports ID" value={add[t.id] ?? ""} onChange={(e) => setAdd({ ...add, [t.id]: e.target.value })} placeholder="Player's Sports ID, e.g. WPU-26-4F7K2Q" className="min-w-60 flex-1 font-mono" />
                  <Button size="sm" icon={<UserPlus className="size-4" aria-hidden />} loading={busy === `a-${t.id}`} onClick={async () => { if (await run({ op: "add", teamId: t.id, sportsId: add[t.id] ?? "" }, `a-${t.id}`, "Player added")) setAdd({ ...add, [t.id]: "" }); }}>Add player</Button>
                  <Button size="sm" variant="secondary" icon={<Lock className="size-4" aria-hidden />} loading={busy === `s-${t.id}`} onClick={() => void run({ op: "submit", teamId: t.id }, `s-${t.id}`, "Squad submitted for verification")}>Submit squad</Button>
                </div>
              ) : (
                <div className="space-y-2 rounded-lg bg-surface-2 p-3">
                  <p className="text-small font-semibold">Squad locked. To change a player, request a replacement (the organiser decides).</p>
                  <div className="flex flex-wrap gap-2">
                    <Select aria-label="Player to replace" value={r.out} onChange={(e) => setRep({ ...rep, [t.id]: { ...r, out: e.target.value } })} className="w-auto">
                      <option value="">Player out…</option>
                      {t.members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                    </Select>
                    <Input aria-label="Replacement's Sports ID" value={r.inId} onChange={(e) => setRep({ ...rep, [t.id]: { ...r, inId: e.target.value } })} placeholder="Replacement's Sports ID" className="font-mono" />
                    <Input aria-label="Reason" value={r.reason} onChange={(e) => setRep({ ...rep, [t.id]: { ...r, reason: e.target.value } })} placeholder="Reason (injury, exams…)" className="min-w-48 flex-1" />
                    <Button size="sm" loading={busy === `rp-${t.id}`} disabled={!r.out} onClick={async () => { if (await run({ op: "replace", teamId: t.id, outStudentId: r.out, inSportsId: r.inId, reason: r.reason }, `rp-${t.id}`, "Replacement requested")) setRep({ ...rep, [t.id]: { out: "", inId: "", reason: "" } }); }}>Request</Button>
                  </div>
                  {t.replacements.map((x) => <p key={x.id} className="text-small text-muted">Replacement {x.status.toLowerCase()}: {x.reason}{x.note ? ` — ${x.note}` : ""}</p>)}
                </div>
              )}
            </CardBody>
          </Card>
        );
      })}
    </div>
  );
}

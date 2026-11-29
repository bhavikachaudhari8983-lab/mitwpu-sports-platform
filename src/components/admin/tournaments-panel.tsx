"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { CalendarRange, History, Pencil, Plus, Trash2 } from "lucide-react";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { StatusPill } from "@/components/ui/status-pill";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, fieldA11y } from "@/components/ui/field";
import { ConfirmDialog } from "@/components/ui/dialog";
import { useToast } from "@/components/ui/toast";
import { api } from "@/lib/client-api";
import { TournamentSettings, type Assignment, type StaffOption, type TournamentConfigRow } from "@/components/admin/tournament-settings";

export type TournamentRow = {
  id: string;
  name: string;
  season: string;
  startDate: string | null;
  endDate: string | null;
  opensAt: string; // "YYYY-MM-DDTHH:mm" Indian time, or ""
  closesAt: string;
  /** Lifecycle stage (see src/lib/tournament-lifecycle.ts) and its label. */
  stage: string;
  stageLabel: string;
  resumeLabel: string | null;
  scope: "INTERNAL" | "INTER_UNIVERSITY" | "AIU";
  hostInstitution: string | null;
  /** Normal moves from this stage; needsReason moves ask for one. */
  moves: Array<{ to: string; kind: string; needsReason: boolean; label: string }>;
  /** Admin-only moves (skip ahead, go further back): always need a reason, recorded as such. */
  adminMoves: Array<{ to: string; label: string }>;
  history: Array<{ id: string; at: string; from: string; to: string; by: string; reason: string | null; skipped: boolean }>;
  config: TournamentConfigRow;
  assignments: Assignment[];
  events: number;
  entries: number;
  /** Plain-words registration state, computed on the server, e.g. "Registration open until 15 Aug 2027, 11:59 pm". */
  registrationNote: string;
  registrationOpen: boolean;
};
export type EventRow = {
  id: string;
  label: string;
  tournamentId: string | null;
};


type Form = {
  name: string;
  season: string;
  startDate: string;
  endDate: string;
  registrationOpensAt: string;
  registrationClosesAt: string;
  scope: TournamentRow["scope"];
  hostInstitution: string;
};
const empty = (): Form => {
  const y = new Date().getFullYear();
  return {
    name: "",
    season: `${y}-${String((y + 1) % 100).padStart(2, "0")}`,
    startDate: "",
    endDate: "",
    registrationOpensAt: "",
    registrationClosesAt: "",
    scope: "INTERNAL",
    hostInstitution: "",
  };
};

function useOp() {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  async function run(
    body: Record<string, unknown>,
    success: string,
    key: string,
  ): Promise<{ ok: boolean; fieldErrors: Record<string, string> }> {
    setBusy(key);
    const r = await api("/api/admin/tournaments", { body });
    setBusy(null);
    if (!r.ok) {
      toast.error("Not saved", r.error);
      return { ok: false, fieldErrors: r.fieldErrors };
    }
    toast.success(success);
    router.refresh();
    return { ok: true, fieldErrors: {} };
  }
  return { run, busy };
}

function TournamentForm({
  initial,
  submitLabel,
  busy,
  onSubmit,
  onCancel,
}: {
  initial: Form;
  submitLabel: string;
  busy: boolean;
  onSubmit: (f: Form) => Promise<Record<string, string> | null>;
  onCancel?: () => void;
}) {
  const [f, setF] = useState(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set =
    (k: keyof Form) =>
    (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
      setF({ ...f, [k]: e.target.value });
  return (
    <form
      className="grid gap-4 sm:grid-cols-2"
      noValidate
      onSubmit={async (e) => {
        e.preventDefault();
        setErrors((await onSubmit(f)) ?? {});
      }}
    >
      <Field
        id="t-name"
        label="Tournament name"
        error={errors.name}
        required
        className="sm:col-span-2"
      >
        <Input
          {...fieldA11y("t-name", errors.name)}
          value={f.name}
          onChange={set("name")}
          placeholder="e.g. Hoop It Up 2027"
        />
      </Field>
      <Field
        id="t-season"
        label="Season"
        error={errors.season}
        hint="e.g. 2027-28"
        required
      >
        <Input
          {...fieldA11y("t-season", errors.season, true)}
          value={f.season}
          onChange={set("season")}
          className="font-mono"
        />
      </Field>
      <Field
        id="t-scope"
        label="Who can enter"
        error={errors.scope}
        hint="Other universities' students can join Open and AIU tournaments."
        required
      >
        <Select
          {...fieldA11y("t-scope", errors.scope, true)}
          value={f.scope}
          onChange={set("scope")}
        >
          <option value="INTERNAL">Our university only</option>
          <option value="INTER_UNIVERSITY">Open to other universities</option>
          <option value="AIU">AIU inter-university (AIU Student ID required)</option>
        </Select>
      </Field>
      <Field
        id="t-host"
        label="Host institution"
        error={errors.hostInstitution}
        hint="Leave empty when MIT-WPU hosts. Fill in for tournaments run with or for another university."
        className="sm:col-span-2"
      >
        <Input
          {...fieldA11y("t-host", errors.hostInstitution, true)}
          value={f.hostInstitution}
          onChange={set("hostInstitution")}
          placeholder="MIT World Peace University"
        />
      </Field>
      <Field id="t-start" label="First day" error={errors.startDate}>
        <Input
          {...fieldA11y("t-start", errors.startDate)}
          type="date"
          value={f.startDate}
          onChange={set("startDate")}
        />
      </Field>
      <Field id="t-end" label="Last day" error={errors.endDate}>
        <Input
          {...fieldA11y("t-end", errors.endDate)}
          type="date"
          value={f.endDate}
          onChange={set("endDate")}
        />
      </Field>
      <Field
        id="t-opens"
        label="Registration opens (Indian time)"
        error={errors.registrationOpensAt}
        hint="Leave empty to open as soon as the tournament reaches Registration open."
      >
        <Input
          {...fieldA11y("t-opens", errors.registrationOpensAt, true)}
          type="datetime-local"
          value={f.registrationOpensAt}
          onChange={set("registrationOpensAt")}
        />
      </Field>
      <Field
        id="t-closes"
        label="Registration closes (Indian time)"
        error={errors.registrationClosesAt}
        hint="After this, students can't add or change events in this tournament."
      >
        <Input
          {...fieldA11y("t-closes", errors.registrationClosesAt, true)}
          type="datetime-local"
          value={f.registrationClosesAt}
          onChange={set("registrationClosesAt")}
        />
      </Field>
      <div className="flex flex-wrap gap-2 sm:col-span-2">
        <Button type="submit" loading={busy}>
          {submitLabel}
        </Button>
        {onCancel && (
          <Button type="button" variant="outline" onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}

/** Lifecycle controls: the next stage as one button, other changes (suspend, postpone, cancel, go back, skip) with a
 * reason, and the permanent history. The server re-checks every rule; this only offers what is allowed. */
function StageControls({
  t,
  run,
  busy,
}: {
  t: TournamentRow;
  run: (body: Record<string, unknown>, success: string, key: string) => Promise<{ ok: boolean; fieldErrors: Record<string, string> }>;
  busy: string | null;
}) {
  const next = t.moves.find((m) => m.kind === "NEXT" || m.kind === "RESUME");
  const others = [...t.moves.filter((m) => m !== next).map((m) => ({ to: m.to, label: m.label, needsReason: m.needsReason })), ...t.adminMoves.map((m) => ({ to: m.to, label: `${m.label} (admin)`, needsReason: true }))];
  const [target, setTarget] = useState("");
  const [reason, setReason] = useState("");
  const [showHistory, setShowHistory] = useState(false);
  const chosen = others.find((o) => o.to === target);
  const key = `mv-${t.id}`;
  return (
    <div className="mt-3 space-y-3 rounded-lg border border-border bg-surface-2 p-3">
      <div className="flex flex-wrap items-center gap-2">
        {next && (
          <Button size="sm" loading={busy === key} onClick={() => void run({ op: "move", id: t.id, to: next.to, expectedFrom: t.stage }, `Moved to ${next.label}`, key)}>
            {next.kind === "RESUME" ? "Resume" : "Next"}: {next.label}
          </Button>
        )}
        {others.length > 0 && (
          <Select aria-label={`Other change for ${t.name}`} value={target} onChange={(e) => setTarget(e.target.value)} className="w-auto">
            <option value="">Other change…</option>
            {others.map((o) => (
              <option key={o.to} value={o.to}>{o.label}</option>
            ))}
          </Select>
        )}
        <Button size="sm" variant="ghost" icon={<History className="size-4" aria-hidden />} onClick={() => setShowHistory((v) => !v)}>
          History ({t.history.length})
        </Button>
      </div>
      {chosen && (
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-60 flex-1">
            <Input aria-label="Reason for this change" value={reason} onChange={(e) => setReason(e.target.value)} placeholder={chosen.needsReason ? "Reason (required, kept in the history)" : "Reason (optional)"} />
          </div>
          <Button
            size="sm"
            variant="outline"
            loading={busy === key}
            onClick={async () => {
              const r = await run({ op: "move", id: t.id, to: chosen.to, reason, expectedFrom: t.stage }, `Moved to ${chosen.label.replace(" (admin)", "")}`, key);
              if (r.ok) {
                setTarget("");
                setReason("");
              }
            }}
          >
            Confirm change
          </Button>
        </div>
      )}
      {showHistory && (
        <ol className="space-y-1 text-small">
          {t.history.length === 0 && <li className="text-muted">No changes recorded yet.</li>}
          {t.history.map((h) => (
            <li key={h.id}>
              <span className="text-muted">{h.at}</span> · {h.from === "NONE" ? "Created" : `${h.from} → ${h.to}`}
              {h.skipped ? " (stages skipped)" : ""} · {h.by}
              {h.reason ? <span className="text-muted"> — {h.reason}</span> : null}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

export function TournamentsPanel({
  tournaments,
  events,
  staff,
  courts,
  roles,
}: {
  tournaments: TournamentRow[];
  events: EventRow[];
  staff: StaffOption[];
  courts: Array<{ id: string; label: string }>;
  roles: Array<{ value: string; label: string }>;
}) {
  const { run, busy } = useOp();
  const [adding, setAdding] = useState(tournaments.length === 0);
  const [editing, setEditing] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<TournamentRow | null>(null);

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader
          title="Tournaments"
          description="Each tournament groups its events and sets when students can register for them."
          action={
            !adding && (
              <Button
                size="sm"
                icon={<Plus className="size-4" aria-hidden />}
                onClick={() => setAdding(true)}
              >
                New tournament
              </Button>
            )
          }
        />
        <CardBody className="space-y-4">
          {adding && (
            <div className="rounded-xl border border-border bg-surface-2 p-4">
              <p className="mb-3 font-semibold">New tournament</p>
              <TournamentForm
                initial={empty()}
                submitLabel="Create tournament"
                busy={busy === "create"}
                onCancel={
                  tournaments.length ? () => setAdding(false) : undefined
                }
                onSubmit={async (f) => {
                  const r = await run(
                    { op: "create", ...f },
                    "Tournament created",
                    "create",
                  );
                  if (r.ok) setAdding(false);
                  return r.ok ? null : r.fieldErrors;
                }}
              />
            </div>
          )}
          {tournaments.length === 0 && !adding && (
            <p className="text-muted">No tournaments yet.</p>
          )}
          <ul className="space-y-3">
            {tournaments.map((t) => (
              <li key={t.id} className="rounded-xl border border-border p-4">
                {editing === t.id ? (
                  <TournamentForm
                    initial={{
                      name: t.name,
                      season: t.season,
                      startDate: t.startDate ?? "",
                      endDate: t.endDate ?? "",
                      registrationOpensAt: t.opensAt,
                      registrationClosesAt: t.closesAt,
                      scope: t.scope,
                      hostInstitution: t.hostInstitution ?? "",
                    }}
                    submitLabel="Save changes"
                    busy={busy === `upd-${t.id}`}
                    onCancel={() => setEditing(null)}
                    onSubmit={async (f) => {
                      const r = await run(
                        { op: "update", id: t.id, ...f },
                        "Tournament saved",
                        `upd-${t.id}`,
                      );
                      if (r.ok) setEditing(null);
                      return r.ok ? null : r.fieldErrors;
                    }}
                  />
                ) : (
                  <div className="flex flex-wrap items-start gap-3">
                    <CalendarRange
                      className="mt-1 size-5 shrink-0 text-muted"
                      aria-hidden
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <a href={`/admin/tournaments/${t.id}`} className="text-lg font-semibold underline-offset-4 hover:underline">{t.name}</a>
                        <span className="rounded-full bg-primary px-2.5 py-0.5 text-small font-semibold text-primary-fg">
                          {t.stageLabel}
                        </span>
                        <StatusPill status={t.registrationOpen ? "REG_OPEN" : "REG_CLOSED"} />
                        <span className="text-small text-muted">
                          Season {t.season}
                        </span>
                      </div>
                      <p className="text-small text-muted">
                        {t.startDate
                          ? `${t.startDate}${t.endDate && t.endDate !== t.startDate ? ` to ${t.endDate}` : ""}`
                          : "Dates not set"}{" "}
                        · {t.events} event{t.events === 1 ? "" : "s"} ·{" "}
                        {t.entries} entr{t.entries === 1 ? "y" : "ies"}
                      </p>
                      <p
                        className={`mt-1 text-small font-semibold ${t.registrationOpen ? "text-success-fg" : "text-muted"}`}
                      >
                        {t.registrationNote}
                      </p>
                      <p className="text-small text-muted">
                        {t.scope === "INTERNAL" ? "Our university only" : t.scope === "AIU" ? "AIU inter-university" : "Open to other universities"}
                        {t.hostInstitution ? ` · Hosted by ${t.hostInstitution}` : ""}
                        {t.resumeLabel ? ` · Resumes at: ${t.resumeLabel}` : ""}
                      </p>
                      <StageControls t={t} run={run} busy={busy} />
                      <TournamentSettings id={t.id} config={t.config} staff={staff} assignments={t.assignments} courts={courts} roles={roles} />
                    </div>
                    <div className="flex gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        icon={<Pencil className="size-4" aria-hidden />}
                        onClick={() => setEditing(t.id)}
                      >
                        Edit
                      </Button>
                      {t.events === 0 && t.stage === "DRAFT" && (
                        <Button
                          variant="ghost"
                          size="sm"
                          icon={<Trash2 className="size-4" aria-hidden />}
                          onClick={() => setDeleting(t)}
                          aria-label={`Delete ${t.name}`}
                        >
                          Delete
                        </Button>
                      )}
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </CardBody>
      </Card>

      {tournaments.length > 0 && (
        <Card>
          <CardHeader
            title="Events by tournament"
            description="Move an event to the tournament it belongs to. Its registration window then follows that tournament."
          />
          <CardBody>
            <ul className="divide-y divide-border">
              {events.map((e) => (
                <li
                  key={e.id}
                  className="flex flex-wrap items-center justify-between gap-3 py-2"
                >
                  <span className="min-w-0">{e.label}</span>
                  <div className="w-full sm:w-80">
                    <Select
                      aria-label={`Tournament for ${e.label}`}
                      value={e.tournamentId ?? ""}
                      disabled={busy === `as-${e.id}`}
                      onChange={(ev) =>
                        ev.target.value &&
                        void run(
                          {
                            op: "assign",
                            eventId: e.id,
                            tournamentId: ev.target.value,
                          },
                          "Event moved",
                          `as-${e.id}`,
                        )
                      }
                    >
                      {!e.tournamentId && (
                        <option value="">No tournament</option>
                      )}
                      {tournaments.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </Select>
                  </div>
                </li>
              ))}
            </ul>
          </CardBody>
        </Card>
      )}

      <ConfirmDialog
        open={!!deleting}
        onClose={() => setDeleting(null)}
        title="Delete this tournament?"
        description={
          deleting
            ? `${deleting.name} has no events, so nothing else is affected.`
            : undefined
        }
        confirmLabel="Delete"
        tone="danger"
        loading={busy === "del"}
        onConfirm={async () => {
          if (!deleting) return;
          const r = await run(
            { op: "delete", id: deleting.id },
            "Tournament deleted",
            "del",
          );
          if (r.ok) setDeleting(null);
        }}
      />
    </div>
  );
}

/** Stage controls on their own (tournament dashboard), for organisers who can't open the admin list. */
export function StandaloneStageControls({ t }: { t: Pick<TournamentRow, "id" | "name" | "stage" | "moves" | "adminMoves" | "history"> }) {
  const { run, busy } = useOp();
  return <StageControls t={t as TournamentRow} run={run} busy={busy} />;
}

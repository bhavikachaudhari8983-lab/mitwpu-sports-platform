"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { signOut } from "next-auth/react";
import { Copy, KeyRound, LogOut, Plus, ShieldOff, UserPlus, X } from "lucide-react";
import { api } from "@/lib/client-api";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea, fieldA11y } from "@/components/ui/field";
import { Alert } from "@/components/ui/badge";
import { useToast } from "@/components/ui/toast";

type Opt = { value: string; label: string };

function useSend() {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  async function send<T = { ok: true }>(url: string, body: Record<string, unknown>, key: string, success?: string): Promise<T | null> {
    setBusy(key);
    const r = await api<T>(url, { body });
    setBusy(null);
    if (!r.ok) {
      toast.error("Not done", r.error);
      setErrors(r.fieldErrors);
      return null;
    }
    setErrors({});
    if (success) toast.success(success);
    router.refresh();
    return r.data;
  }
  return { send, busy, errors };
}

/** A one-time link the administrator passes on (shown once; only its hash is stored). */
function LinkBox({ link, expiresAt, emailed, onClose }: { link: string; expiresAt: string; emailed: boolean; onClose: () => void }) {
  const toast = useToast();
  return (
    <Alert tone={emailed ? "success" : "info"} title={emailed ? "Link emailed" : "Pass this link on to the person"}>
      <p className="text-small">It works once and expires {new Date(expiresAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} (IST). It isn&apos;t shown again{emailed ? "" : " — email isn't set up yet, so send it yourself (WhatsApp or email)"}.</p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <code className="max-w-full break-all rounded bg-surface-2 px-2 py-1 text-small" data-testid="one-time-link">{link}</code>
        <Button size="sm" variant="outline" icon={<Copy className="size-4" aria-hidden />} onClick={() => void navigator.clipboard?.writeText(link).then(() => toast.success("Copied"))}>Copy</Button>
        <Button size="sm" variant="ghost" icon={<X className="size-4" aria-hidden />} onClick={onClose}>Done</Button>
      </div>
    </Alert>
  );
}

export function InviteForm({ roles, sports }: { roles: Opt[]; sports: Opt[] }) {
  const { send, busy, errors } = useSend();
  const empty = { name: "", email: "", role: roles.find((r) => r.value === "OFFICIAL")?.value ?? roles[0]?.value ?? "", phone: "", sportId: "", institution: "" };
  const [f, setF] = useState(empty);
  const [link, setLink] = useState<{ link: string; expiresAt: string; emailed: boolean } | null>(null);
  return (
    <div className="space-y-3 rounded-xl border border-border bg-surface p-4">
      <p className="font-semibold">Invite a staff member</p>
      <p className="text-small text-muted">The account starts as <em>invited</em> with no password. The person sets their own password from a one-time link (valid 72 hours). The role is exactly what you choose here; an email address never gives anyone authority by itself.</p>
      {link && <LinkBox {...link} onClose={() => setLink(null)} />}
      <form
        className="grid gap-3 sm:grid-cols-2"
        onSubmit={async (e) => {
          e.preventDefault();
          const r = await send<{ link: string; expiresAt: string; emailed: boolean }>("/api/admin/users", { op: "invite", ...f, sportId: f.sportId || undefined, institution: f.institution || undefined, phone: f.phone || undefined }, "invite", "Invitation created");
          if (r) { setLink(r); setF(empty); }
        }}
      >
        <Field id="inv-name" label="Full name" error={errors.name} required><Input {...fieldA11y("inv-name", errors.name)} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field id="inv-email" label="Email" error={errors.email} required><Input {...fieldA11y("inv-email", errors.email)} type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
        <Field id="inv-role" label="Base role" error={errors.role}>
          <Select {...fieldA11y("inv-role", errors.role)} value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>
            {roles.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
          </Select>
        </Field>
        <Field id="inv-phone" label="Phone (optional)" error={errors.phone}><Input {...fieldA11y("inv-phone", errors.phone)} inputMode="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
        {f.role === "COACH" && (
          <Field id="inv-sport" label="Sport" error={errors.sportId} required>
            <Select {...fieldA11y("inv-sport", errors.sportId)} value={f.sportId} onChange={(e) => setF({ ...f, sportId: e.target.value })}>
              <option value="">Choose…</option>
              {sports.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
            </Select>
          </Field>
        )}
        {f.role === "TEAM_MANAGER" && (
          <Field id="inv-inst" label="Institution they represent" hint="Recorded as typed; it is not verified and does not grant access by itself." error={errors.institution} required>
            <Input {...fieldA11y("inv-inst", errors.institution, true)} value={f.institution} onChange={(e) => setF({ ...f, institution: e.target.value })} />
          </Field>
        )}
        <div className="sm:col-span-2"><Button type="submit" loading={busy === "invite"} icon={<UserPlus className="size-4" aria-hidden />}>Create invitation</Button></div>
      </form>
    </div>
  );
}

export type AssignmentRow = { id: string; tournamentName: string; roleLabel: string; scopeLabel: string; assignedBy: string; assignedAt: string; expiresAt: string | null; status: string; revokedBy: string | null; revokeReason: string | null; expired: boolean };

export function UserActions({ user, canManage, baseRoles, sports, tournaments, assignRoles, courts }: {
  user: { id: string; name: string; status: string; role: string };
  canManage: boolean;
  baseRoles: Opt[];
  sports: Opt[];
  tournaments: Opt[];
  assignRoles: Opt[];
  courts: Opt[];
}) {
  const { send, busy, errors } = useSend();
  const [link, setLink] = useState<{ link: string; expiresAt: string; emailed: boolean } | null>(null);
  const [status, setStatus] = useState({ to: user.status === "ACTIVE" ? "SUSPENDED" : "ACTIVE", reason: "" });
  const [role, setRole] = useState({ role: user.role, reason: "", sportId: "", institution: "" });
  const [assign, setAssign] = useState({ tournamentId: tournaments[0]?.value ?? "", role: assignRoles[0]?.value ?? "", courtId: "", expiresAt: "", note: "" });
  if (!canManage) return <Alert tone="info" title="View only">You can&apos;t change this account: {user.role.includes("ADMIN") ? "administrator accounts are managed by super administrators" : "it is your own account (ask another administrator)"}.</Alert>;
  const url = "/api/admin/users";
  return (
    <div className="space-y-6">
      {link && <LinkBox {...link} onClose={() => setLink(null)} />}
      <div className="flex flex-wrap gap-2">
        {user.status === "PENDING_VERIFICATION" ? (
          <Button variant="outline" size="sm" icon={<KeyRound className="size-4" aria-hidden />} loading={busy === "inv"} onClick={async () => { const r = await send<{ link: string; expiresAt: string; emailed: boolean }>(url, { op: "resend-invite", id: user.id }, "inv", "New invite link created"); if (r) setLink(r); }}>New invite link</Button>
        ) : user.status === "ACTIVE" ? (
          <Button variant="outline" size="sm" icon={<KeyRound className="size-4" aria-hidden />} loading={busy === "reset"} onClick={async () => { const r = await send<{ link: string; expiresAt: string; emailed: boolean }>(url, { op: "reset-link", id: user.id }, "reset", "Reset link created"); if (r) setLink(r); }}>Password-reset link</Button>
        ) : null}
        <Button variant="outline" size="sm" icon={<LogOut className="size-4" aria-hidden />} loading={busy === "sess"} onClick={() => void send(url, { op: "revoke-sessions", id: user.id }, "sess", "Signed out on all devices")}>Sign out everywhere</Button>
      </div>

      {user.status !== "PENDING_VERIFICATION" && (
        <form className="grid gap-3 rounded-xl border border-border p-4 sm:grid-cols-[12rem_1fr_auto] sm:items-end" onSubmit={async (e) => { e.preventDefault(); if (await send(url, { op: "status", id: user.id, ...status }, "status", "Account status changed")) setStatus({ ...status, reason: "" }); }}>
          <Field id="st-to" label="Account status">
            <Select {...fieldA11y("st-to")} value={status.to} onChange={(e) => setStatus({ ...status, to: e.target.value })}>
              {["ACTIVE", "SUSPENDED", "DEACTIVATED"].filter((s) => s !== user.status).map((s) => <option key={s} value={s}>{s === "ACTIVE" ? "Reactivate" : s === "SUSPENDED" ? "Suspend" : "Deactivate"}</option>)}
            </Select>
          </Field>
          <Field id="st-reason" label="Reason (kept in the history)" error={errors.reason}><Input {...fieldA11y("st-reason", errors.reason)} value={status.reason} onChange={(e) => setStatus({ ...status, reason: e.target.value })} /></Field>
          <Button type="submit" variant={status.to === "ACTIVE" ? "primary" : "danger"} icon={<ShieldOff className="size-4" aria-hidden />} loading={busy === "status"} disabled={status.reason.trim().length < 3}>Apply</Button>
        </form>
      )}

      <form className="grid gap-3 rounded-xl border border-border p-4 sm:grid-cols-2" onSubmit={async (e) => { e.preventDefault(); if (await send(url, { op: "role", id: user.id, ...role, sportId: role.sportId || undefined, institution: role.institution || undefined }, "role", "Base role changed")) setRole({ ...role, reason: "" }); }}>
        <p className="font-semibold sm:col-span-2">Base role</p>
        <Field id="br-role" label="Role">
          <Select {...fieldA11y("br-role")} value={role.role} onChange={(e) => setRole({ ...role, role: e.target.value })}>
            {baseRoles.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
          </Select>
        </Field>
        <Field id="br-reason" label="Reason" error={errors.reason}><Input {...fieldA11y("br-reason", errors.reason)} value={role.reason} onChange={(e) => setRole({ ...role, reason: e.target.value })} /></Field>
        {role.role === "COACH" && (
          <Field id="br-sport" label="Sport" error={errors.sportId}>
            <Select {...fieldA11y("br-sport", errors.sportId)} value={role.sportId} onChange={(e) => setRole({ ...role, sportId: e.target.value })}>
              <option value="">Choose…</option>
              {sports.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
            </Select>
          </Field>
        )}
        {role.role === "TEAM_MANAGER" && <Field id="br-inst" label="Institution" error={errors.institution}><Input {...fieldA11y("br-inst", errors.institution)} value={role.institution} onChange={(e) => setRole({ ...role, institution: e.target.value })} /></Field>}
        <div className="sm:col-span-2"><Button type="submit" variant="outline" loading={busy === "role"} disabled={role.role === user.role || role.reason.trim().length < 3}>Change base role</Button></div>
      </form>

      {user.status === "ACTIVE" && tournaments.length > 0 && (
        <form className="grid gap-3 rounded-xl border border-border p-4 sm:grid-cols-2" onSubmit={async (e) => { e.preventDefault(); if (await send(url, { op: "assign", id: user.id, ...assign, courtId: assign.courtId || null, expiresAt: assign.expiresAt || null, note: assign.note || undefined }, "assign", "Role assigned")) setAssign({ ...assign, note: "", expiresAt: "" }); }}>
          <p className="font-semibold sm:col-span-2">Give a tournament role</p>
          <Field id="as-t" label="Tournament"><Select {...fieldA11y("as-t")} value={assign.tournamentId} onChange={(e) => setAssign({ ...assign, tournamentId: e.target.value })}>{tournaments.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}</Select></Field>
          <Field id="as-r" label="Role"><Select {...fieldA11y("as-r")} value={assign.role} onChange={(e) => setAssign({ ...assign, role: e.target.value })}>{assignRoles.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}</Select></Field>
          <Field id="as-c" label="Court (optional)"><Select {...fieldA11y("as-c")} value={assign.courtId} onChange={(e) => setAssign({ ...assign, courtId: e.target.value })}><option value="">Whole tournament</option>{courts.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</Select></Field>
          <Field id="as-e" label="Ends on (optional)" error={errors.expiresAt}><Input {...fieldA11y("as-e", errors.expiresAt)} type="date" value={assign.expiresAt} onChange={(e) => setAssign({ ...assign, expiresAt: e.target.value })} /></Field>
          <Field id="as-n" label="Note (optional)" className="sm:col-span-2"><Textarea {...fieldA11y("as-n")} rows={2} value={assign.note} onChange={(e) => setAssign({ ...assign, note: e.target.value })} /></Field>
          <div className="sm:col-span-2"><Button type="submit" icon={<Plus className="size-4" aria-hidden />} loading={busy === "assign"}>Assign</Button></div>
        </form>
      )}
    </div>
  );
}

export function RevokeButton({ assignmentId, label }: { assignmentId: string; label: string }) {
  const { send, busy } = useSend();
  return (
    <Button size="sm" variant="ghost" icon={<X className="size-4" aria-hidden />} loading={busy === "rv"} aria-label={`Remove ${label}`}
      onClick={() => {
        const reason = window.prompt(`Why is this role (${label}) being removed? This is kept in the history.`);
        if (reason && reason.trim().length >= 3) void send("/api/admin/users", { op: "revoke", assignmentId, reason }, "rv", "Role removed");
      }}>
      Remove
    </Button>
  );
}

export function ParticipantStatusControl({ studentId, status }: { studentId: string; status: string }) {
  const { send, busy, errors } = useSend();
  const [reason, setReason] = useState("");
  const to = status === "ACTIVE" ? "SUSPENDED" : "ACTIVE";
  return (
    <form className="flex flex-wrap items-end gap-2" onSubmit={async (e) => { e.preventDefault(); if (await send("/api/admin/users", { op: "participant-status", id: studentId, to, reason }, "ps", to === "SUSPENDED" ? "Account suspended" : "Account reactivated")) setReason(""); }}>
      <Field id="ps-reason" label={to === "SUSPENDED" ? "Suspend sign-in (reason)" : "Reactivate sign-in (reason)"} error={errors.reason}><Input {...fieldA11y("ps-reason", errors.reason)} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      <Button type="submit" size="sm" variant={to === "SUSPENDED" ? "danger" : "primary"} loading={busy === "ps"} disabled={reason.trim().length < 3}>{to === "SUSPENDED" ? "Suspend" : "Reactivate"}</Button>
    </form>
  );
}

/** My access: change password, sign out everywhere. Both end this session; the person signs in again. */
export function OwnAccount() {
  const { send, busy, errors } = useSend();
  const [f, setF] = useState({ current: "", password: "" });
  return (
    <div className="space-y-4">
      <form className="grid gap-3 sm:grid-cols-2" onSubmit={async (e) => { e.preventDefault(); if (await send("/api/account", { op: "password", ...f }, "pw", "Password changed. Sign in again with the new one.")) void signOut({ callbackUrl: "/staff/login" }); }}>
        <Field id="ow-cur" label="Current password" error={errors.current}><Input {...fieldA11y("ow-cur", errors.current)} type="password" autoComplete="current-password" value={f.current} onChange={(e) => setF({ ...f, current: e.target.value })} /></Field>
        <Field id="ow-new" label="New password" hint="10+ characters with an uppercase letter, a lowercase letter and a number." error={errors.password}><Input {...fieldA11y("ow-new", errors.password, true)} type="password" autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></Field>
        <div className="sm:col-span-2"><Button type="submit" loading={busy === "pw"} icon={<KeyRound className="size-4" aria-hidden />}>Change password</Button></div>
      </form>
      <Button variant="outline" icon={<LogOut className="size-4" aria-hidden />} loading={busy === "all"} onClick={async () => { if (await send("/api/account", { op: "sign-out-everywhere" }, "all", "Signed out on all devices")) void signOut({ callbackUrl: "/staff/login" }); }}>Sign out on all devices</Button>
    </div>
  );
}

/** Invite / reset link page and "forgot password". */
export function SetPasswordForm({ token, purpose }: { token: string; purpose: "INVITE" | "PASSWORD_RESET" }) {
  const toast = useToast();
  const router = useRouter();
  const [pw, setPw] = useState({ a: "", b: "" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form className="space-y-4" onSubmit={async (e) => {
      e.preventDefault();
      if (pw.a !== pw.b) return setError("The two passwords don't match.");
      setBusy(true);
      const r = await api("/api/account/token", { body: { op: "set-password", token, password: pw.a } });
      setBusy(false);
      if (!r.ok) return setError(r.fieldErrors.password ?? r.error);
      toast.success(purpose === "INVITE" ? "Account ready" : "Password changed", "Sign in with your new password.");
      router.push("/staff/login");
    }}>
      {error && <Alert tone="danger">{error}</Alert>}
      <Field id="sp-a" label="New password" hint="10+ characters with an uppercase letter, a lowercase letter and a number."><Input {...fieldA11y("sp-a", undefined, true)} type="password" autoComplete="new-password" value={pw.a} onChange={(e) => setPw({ ...pw, a: e.target.value })} /></Field>
      <Field id="sp-b" label="Type it again"><Input {...fieldA11y("sp-b")} type="password" autoComplete="new-password" value={pw.b} onChange={(e) => setPw({ ...pw, b: e.target.value })} /></Field>
      <Button type="submit" loading={busy} className="w-full">{purpose === "INVITE" ? "Set password and activate" : "Set new password"}</Button>
    </form>
  );
}

export function ForgotForm() {
  const [email, setEmail] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form className="space-y-4" onSubmit={async (e) => {
      e.preventDefault();
      setBusy(true);
      const r = await api<{ message: string }>("/api/account/token", { body: { op: "forgot", email } });
      setBusy(false);
      if (!r.ok) return setError(r.fieldErrors.email ?? r.error);
      setError(null);
      setMsg(r.data.message);
    }}>
      {msg && <Alert tone="success">{msg}</Alert>}
      {error && <Alert tone="danger">{error}</Alert>}
      <Field id="fg-email" label="Staff email"><Input {...fieldA11y("fg-email")} type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
      <Button type="submit" loading={busy} className="w-full">Send reset link</Button>
    </form>
  );
}

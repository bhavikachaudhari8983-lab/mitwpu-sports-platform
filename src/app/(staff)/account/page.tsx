import type { Metadata } from "next";
import { requireAnyStaffPage } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { ROLE_LABEL, type StaffRole } from "@/lib/constants";
import { listAssignments } from "@/lib/role-assignments";
import { PERMISSION_INFO, effectivePermissions, isGlobalAdmin } from "@/lib/permissions";
import { formatIst } from "@/lib/tournaments";
import { PageHeader, DefinitionList } from "@/components/ui/card";
import { OwnAccount } from "@/components/admin/users-panels";
import { staffNotices } from "@/lib/staff-notifications";
import { MarkNoticesRead } from "@/components/registrations/panels";
import Link from "next/link";

export const metadata: Metadata = { title: "My access" };
export const dynamic = "force-dynamic";

/** What the signed-in staff member can do, and where. Computed by the same server code that enforces it. */
export default async function MyAccessPage() {
  const me = await requireAnyStaffPage("/account");
  const u = await prisma.staffUser.findUniqueOrThrow({ where: { id: me.id }, select: { email: true, lastLoginAt: true, passwordChangedAt: true } });
  const assignments = await listAssignments({ staffId: me.id });
  const byTournament = [...new Map(assignments.filter((a) => a.tournamentId).map((a) => [a.tournamentId!, a.tournamentName])).entries()];
  const base = await effectivePermissions(me, null);
  const notices = await staffNotices(me.id, 15);
  const perTournament = await Promise.all(byTournament.map(async ([id, name]) => ({ id, name, roles: assignments.filter((a) => a.tournamentId === id), perms: (await effectivePermissions(me, id)).filter((p) => !base.includes(p)) })));
  return (
    <div className="space-y-6">
      <PageHeader title="My access" description="Your account, your roles and what they let you do. This is worked out by the same rules that check every action, so it is exactly what the system will allow." />
      {notices.length > 0 && (
        <section className="space-y-2">
          <div className="flex items-center justify-between gap-2"><h2 className="text-xl font-semibold">Notifications</h2>{notices.some((n) => !n.readAt) && <MarkNoticesRead />}</div>
          <p className="text-small text-muted">Shown here in the platform only (not emailed).</p>
          <ul className="divide-y divide-border rounded-xl border border-border text-small">
            {notices.map((n) => <li key={n.id} className={`p-3 ${n.readAt ? "" : "font-semibold"}`}>{formatIst(n.createdAt)} · {n.link ? <Link href={n.link} className="underline underline-offset-4">{n.title}</Link> : n.title}<p className="font-normal text-muted">{n.body}</p></li>)}
          </ul>
        </section>
      )}
      <DefinitionList items={[
        { label: "Name", value: me.name },
        { label: "Email", value: u.email },
        { label: "Base role", value: ROLE_LABEL[me.role as StaffRole] ?? me.role },
        { label: "Last sign-in", value: u.lastLoginAt ? formatIst(u.lastLoginAt) : "—" },
        { label: "Password last changed", value: u.passwordChangedAt ? formatIst(u.passwordChangedAt) : "Not recorded" },
      ]} />
      <section className="space-y-2">
        <h2 className="text-xl font-semibold">Everywhere</h2>
        {isGlobalAdmin(me) ? <p>You are a platform administrator: you can do everything on the platform{me.role === "SUPER_ADMIN" ? ", including managing administrator accounts" : " except manage administrator accounts"}.</p>
          : base.length ? <ul className="list-disc pl-5">{base.map((p) => <li key={p}>{PERMISSION_INFO[p].label}{PERMISSION_INFO[p].level === "MATCH" ? " (only matches you are assigned to)" : ""}</li>)}</ul>
            : <p className="text-muted">Nothing by itself: you work through the tournament roles below.</p>}
      </section>
      {!isGlobalAdmin(me) && (
        <section className="space-y-3">
          <h2 className="text-xl font-semibold">Tournament roles</h2>
          {perTournament.length === 0 && <p className="text-muted">You have no tournament roles. An organiser or administrator can give you one.</p>}
          {perTournament.map((t) => (
            <div key={t.id} className="rounded-xl border border-border p-4">
              <p className="font-semibold">{t.name}</p>
              <p className="text-small text-muted">{t.roles.map((r) => `${r.roleLabel} (${r.scopeLabel}${r.expiresAt ? `, until ${formatIst(r.expiresAt)}` : ""})`).join(" · ")}</p>
              {t.perms.length > 0 && <ul className="mt-2 list-disc pl-5 text-small">{t.perms.map((p) => <li key={p}>{PERMISSION_INFO[p].label}</li>)}</ul>}
            </div>
          ))}
        </section>
      )}
      <section className="space-y-3">
        <h2 className="text-xl font-semibold">Security</h2>
        <OwnAccount />
      </section>
    </div>
  );
}

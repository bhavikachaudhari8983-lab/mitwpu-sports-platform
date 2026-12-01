import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireStaffPage } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { ROLE_LABEL, STAFF_ROLES, type StaffRole } from "@/lib/constants";
import { STATUS_LABEL, STATUS_TONE, type AccountStatus } from "@/lib/accounts";
import { listAssignments } from "@/lib/role-assignments";
import { ROLE_INFO, TOURNAMENT_ROLES, effectivePermissions, PERMISSION_INFO } from "@/lib/permissions";
import { formatIst } from "@/lib/tournaments";
import { PageHeader, DefinitionList } from "@/components/ui/card";
import { InlineAction } from "@/components/registrations/panels";
import { Badge } from "@/components/ui/badge";
import { RevokeButton, UserActions } from "@/components/admin/users-panels";

export const metadata: Metadata = { title: "User" };
export const dynamic = "force-dynamic";

export default async function UserPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const me = await requireStaffPage(["ADMIN"], `/admin/users/${id}`);
  const u = await prisma.staffUser.findUnique({ where: { id }, include: { sport: { select: { name: true } }, institutionRef: { select: { officialName: true } } } });
  if (!u) notFound();
  const isAdminTarget = u.role === "ADMIN" || u.role === "SUPER_ADMIN";
  const canManage = u.id !== me.id && (!isAdminTarget || me.role === "SUPER_ADMIN");
  const [assignments, history, events, tournaments, courts, sports] = await Promise.all([
    listAssignments({ staffId: u.id }, false),
    prisma.accountStatusChange.findMany({ where: { accountType: "STAFF", accountId: u.id }, orderBy: { createdAt: "desc" }, take: 50 }),
    prisma.auditLog.findMany({ where: { OR: [{ entityId: u.id }, { actorId: u.id, action: { in: ["LOGIN", "LOGOUT", "PASSWORD_CHANGED", "SESSIONS_REVOKED", "ACCESS_DENIED"] } }] }, orderBy: { createdAt: "desc" }, take: 40 }),
    prisma.tournament.findMany({ where: { status: { notIn: ["ARCHIVED", "CANCELLED"] } }, orderBy: { startDate: "desc" }, select: { id: true, name: true } }),
    prisma.court.findMany({ where: { active: true }, include: { venue: true }, orderBy: [{ venue: { name: "asc" } }, { name: "asc" }] }),
    prisma.sport.findMany({ where: { active: true }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
  ]);
  const active = assignments.filter((a) => a.status === "ACTIVE" && !a.expired);
  const past = assignments.filter((a) => a.status !== "ACTIVE" || a.expired);
  const basePerms = isAdminTarget ? null : await effectivePermissions({ id: u.id, role: u.role }, null);
  const assignable = TOURNAMENT_ROLES.filter((r) => ROLE_INFO[r].available);
  return (
    <div className="space-y-6">
      <p><Link href="/admin/users" className="text-small underline underline-offset-4">← All users</Link></p>
      <PageHeader title={u.name} description={u.email} actions={<Badge tone={STATUS_TONE[u.status] ?? "neutral"}>{STATUS_LABEL[u.status as AccountStatus] ?? u.status}</Badge>} />
      <DefinitionList items={[
        { label: "Base role", value: ROLE_LABEL[u.role as StaffRole] ?? u.role },
        { label: "What the base role allows", value: isAdminTarget ? "Everything on the platform" + (u.role === "SUPER_ADMIN" ? ", including administrator accounts" : " except managing administrator accounts") : basePerms!.length ? basePerms!.map((p) => PERMISSION_INFO[p].label).join("; ") : "Nothing by itself: only the tournament roles below" },
        ...(u.sport ? [{ label: "Sport", value: u.sport.name }] : []),
        ...(u.institution && !u.institutionId ? [{ label: "Institution (typed, not verified)", value: u.institution }] : []),
        ...(u.role === "TEAM_MANAGER" ? [{ label: "Institution record (used for teams and squads)", value: u.institutionRef?.officialName ?? "Not linked: this manager can't register teams until linked" }] : []),
        { label: "Status reason", value: u.statusReason ?? "—" },
        { label: "Email verified", value: u.emailVerifiedAt ? formatIst(u.emailVerifiedAt) : "Not yet (verified when the invite or a reset link is used)" },
        { label: "Last sign-in", value: u.lastLoginAt ? formatIst(u.lastLoginAt) : "Never" },
        { label: "Password last changed", value: u.passwordChangedAt ? formatIst(u.passwordChangedAt) : "—" },
        ...(u.lockedUntil && u.lockedUntil > new Date() ? [{ label: "Sign-in locked until", value: formatIst(u.lockedUntil) }] : []),
      ]} />
      {u.role === "TEAM_MANAGER" && canManage && <InlineAction endpoint="/api/admin/users" body={{ op: "institution", id: u.id }} label="Link to an institution record" done="Linked" fields={[{ name: "institutionId", label: "Institution (from the registry)", type: "select", options: (await prisma.institution.findMany({ where: { status: { notIn: ["REJECTED", "ARCHIVED", "MERGED"] } }, select: { id: true, officialName: true }, orderBy: { officialName: "asc" }, take: 500 })).map((i) => ({ value: i.id, label: i.officialName })) }]} />}

      <UserActions
        user={{ id: u.id, name: u.name, status: u.status, role: u.role }}
        canManage={canManage}
        baseRoles={STAFF_ROLES.filter((r) => me.role === "SUPER_ADMIN" || (r !== "ADMIN" && r !== "SUPER_ADMIN")).map((r) => ({ value: r, label: ROLE_LABEL[r] }))}
        sports={sports.map((s) => ({ value: s.id, label: s.name }))}
        tournaments={tournaments.map((t) => ({ value: t.id, label: t.name }))}
        assignRoles={assignable.map((r) => ({ value: r, label: ROLE_INFO[r].label }))}
        courts={courts.map((c) => ({ value: c.id, label: `${c.venue.name} · ${c.name}` }))}
      />

      <section className="space-y-2">
        <h2 className="text-xl font-semibold">Current tournament roles</h2>
        {active.length === 0 ? <p className="text-small text-muted">None.</p> : (
          <ul className="divide-y divide-border rounded-xl border border-border">
            {active.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
                <span><span className="font-semibold">{a.roleLabel}</span> · {a.tournamentName} · {a.scopeLabel}
                  <span className="block text-small text-muted">Given by {a.assignedByName} on {formatIst(a.assignedAt)}{a.expiresAt ? ` · ends ${formatIst(a.expiresAt)}` : ""}{a.note ? ` · ${a.note}` : ""}</span>
                </span>
                {canManage && <RevokeButton assignmentId={a.id} label={`${a.roleLabel}, ${a.tournamentName}`} />}
              </li>
            ))}
          </ul>
        )}
      </section>
      {past.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-xl font-semibold">Earlier roles</h2>
          <ul className="divide-y divide-border rounded-xl border border-border text-small">
            {past.map((a) => <li key={a.id} className="p-3">{a.roleLabel} · {a.tournamentName} · {a.expired && a.status === "ACTIVE" ? `expired ${formatIst(a.expiresAt)}` : `removed ${a.revokedAt ? formatIst(a.revokedAt) : ""} by ${a.revokedByName} — ${a.revokeReason}`}</li>)}
          </ul>
        </section>
      )}
      <section className="space-y-2">
        <h2 className="text-xl font-semibold">Account history</h2>
        {history.length === 0 ? <p className="text-small text-muted">No status changes recorded.</p> : (
          <ul className="divide-y divide-border rounded-xl border border-border text-small">
            {history.map((h) => <li key={h.id} className="p-3">{formatIst(h.createdAt)} · {h.fromStatus} → {h.toStatus} · by {h.actorName}{h.reason ? ` — ${h.reason}` : ""}</li>)}
          </ul>
        )}
      </section>
      <section className="space-y-2">
        <h2 className="text-xl font-semibold">Recent activity</h2>
        <ul className="divide-y divide-border rounded-xl border border-border text-small">
          {events.map((e) => <li key={e.id} className="p-3">{formatIst(e.createdAt)} · {e.actorName} · {e.summary}{e.outcome !== "SUCCESS" ? <Badge tone="warning" className="ml-2">{e.outcome}</Badge> : null}</li>)}
          {events.length === 0 && <li className="p-3 text-muted">Nothing yet.</li>}
        </ul>
      </section>
    </div>
  );
}

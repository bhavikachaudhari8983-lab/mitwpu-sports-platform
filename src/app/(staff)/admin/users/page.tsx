import type { Metadata } from "next";
import Link from "next/link";
import { requireStaffPage } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { ROLE_LABEL, STAFF_ROLES, type StaffRole } from "@/lib/constants";
import { STATUS_LABEL, STATUS_TONE, type AccountStatus } from "@/lib/accounts";
import { formatIst } from "@/lib/tournaments";
import { PageHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/feedback";
import { InviteForm } from "@/components/admin/users-panels";

export const metadata: Metadata = { title: "Users" };
export const dynamic = "force-dynamic";

/** Staff accounts: who exists, their status and roles. Only real accounts are listed (nothing is padded with samples). */
export default async function UsersPage({ searchParams }: { searchParams: Promise<{ q?: string; status?: string; role?: string }> }) {
  const me = await requireStaffPage(["ADMIN"], "/admin/users");
  const { q = "", status = "", role = "" } = await searchParams;
  const query = q.trim().slice(0, 80);
  const users = await prisma.staffUser.findMany({
    where: {
      ...(status ? { status } : {}),
      ...(role ? { role } : {}),
      ...(query ? { OR: [{ name: { contains: query } }, { email: { contains: query.toLowerCase() } }] } : {}),
    },
    orderBy: [{ status: "asc" }, { name: "asc" }],
    take: 300,
    select: { id: true, name: true, email: true, role: true, status: true, lastLoginAt: true, lockedUntil: true },
  });
  const counts = await prisma.roleAssignment.groupBy({ by: ["staffId"], where: { status: "ACTIVE", staffId: { in: users.map((u) => u.id) }, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] }, _count: true });
  const nRoles = new Map(counts.map((c) => [c.staffId, c._count]));
  const sports = await prisma.sport.findMany({ where: { active: true }, orderBy: { name: "asc" }, select: { id: true, name: true } });
  const roleOpts = STAFF_ROLES.filter((r) => me.role === "SUPER_ADMIN" || (r !== "ADMIN" && r !== "SUPER_ADMIN")).map((r) => ({ value: r, label: ROLE_LABEL[r] }));
  return (
    <div className="space-y-6">
      <PageHeader title="Users" description="Staff accounts, their status and their roles. Platform administrators can do everything; everyone else gets only the roles they're given, tournament by tournament." />
      <InviteForm roles={roleOpts} sports={sports.map((s) => ({ value: s.id, label: s.name }))} />
      <form className="flex flex-wrap items-end gap-2" role="search">
        <label className="text-small">Search<input name="q" defaultValue={query} className="mt-1 block min-h-11 rounded-lg border border-border-strong bg-surface px-3" /></label>
        <label className="text-small">Status
          <select name="status" defaultValue={status} className="mt-1 block min-h-11 rounded-lg border border-border-strong bg-surface px-3">
            <option value="">Any</option>
            {Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
        <label className="text-small">Base role
          <select name="role" defaultValue={role} className="mt-1 block min-h-11 rounded-lg border border-border-strong bg-surface px-3">
            <option value="">Any</option>
            {STAFF_ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
          </select>
        </label>
        <button className="min-h-11 rounded-lg border border-border-strong px-4 font-medium hover:bg-surface-2">Filter</button>
      </form>
      {users.length === 0 ? (
        <EmptyState title="No accounts match" description="Change the filters, or invite someone above." />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border">
          <table className="w-full text-left text-small">
            <thead className="bg-surface-2"><tr><th className="p-3">Name</th><th className="p-3">Base role</th><th className="p-3">Status</th><th className="p-3">Tournament roles</th><th className="p-3">Last sign-in</th></tr></thead>
            <tbody className="divide-y divide-border">
              {users.map((u) => (
                <tr key={u.id}>
                  <td className="p-3"><Link href={`/admin/users/${u.id}`} className="font-semibold underline-offset-4 hover:underline">{u.name}</Link><span className="block text-muted">{u.email}</span></td>
                  <td className="p-3">{ROLE_LABEL[u.role as StaffRole] ?? u.role}</td>
                  <td className="p-3"><Badge tone={STATUS_TONE[u.status] ?? "neutral"}>{STATUS_LABEL[u.status as AccountStatus] ?? u.status}</Badge>{u.lockedUntil && u.lockedUntil > new Date() ? <span className="ml-1 text-muted">sign-in locked</span> : null}</td>
                  <td className="p-3">{nRoles.get(u.id) ?? 0}</td>
                  <td className="p-3">{u.lastLoginAt ? formatIst(u.lastLoginAt) : "Never"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

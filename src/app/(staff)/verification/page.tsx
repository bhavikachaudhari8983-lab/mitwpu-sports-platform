import type { Metadata } from "next";
import Link from "next/link";
import { requireAnyStaffPage } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { can } from "@/lib/permissions";
import { PageHeader } from "@/components/ui/card";

export const metadata: Metadata = { title: "Verification" };
export const dynamic = "force-dynamic";

/** Tournaments the signed-in staff member verifies, with what is waiting. Only tournaments they have access to. */
export default async function VerificationIndex() {
  const me = await requireAnyStaffPage("/verification");
  const all = await prisma.tournament.findMany({ where: { status: { notIn: ["ARCHIVED"] } }, select: { id: true, name: true, status: true }, orderBy: { createdAt: "desc" }, take: 200 });
  const mine = [];
  for (const t of all) if (await can(me, "verification.view", { tournamentId: t.id })) mine.push(t);
  const counts = await Promise.all(mine.map(async (t) => ({
    open: await prisma.verificationCase.count({ where: { tournamentId: t.id, status: { in: ["PENDING", "UNDER_REVIEW", "NEEDS_CORRECTION"] } } }),
    mineOpen: await prisma.verificationCase.count({ where: { tournamentId: t.id, assignedToId: me.id, status: { in: ["PENDING", "UNDER_REVIEW", "NEEDS_CORRECTION"] } } }),
    reverify: await prisma.verificationCase.count({ where: { tournamentId: t.id, needsReverification: true } }),
  })));
  return (
    <div className="space-y-6">
      <PageHeader title="Verification" description="Tournaments where you verify participants. Open a tournament to review cases." />
      {mine.length === 0 ? <p className="text-muted">You don’t verify participants in any tournament. A tournament organiser can assign you as a verification officer.</p> : (
        <ul className="divide-y divide-border rounded-xl border border-border">
          {mine.map((t, i) => <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 p-3"><Link href={`/admin/tournaments/${t.id}/verification`} className="font-semibold underline-offset-4 hover:underline">{t.name}</Link><span className="text-small text-muted">{counts[i].open} open · {counts[i].mineOpen} assigned to you{counts[i].reverify ? ` · ${counts[i].reverify} to reverify` : ""}</span></li>)}
        </ul>
      )}
    </div>
  );
}

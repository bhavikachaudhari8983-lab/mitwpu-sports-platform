import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { requireStaffPage } from "@/lib/rbac";
import { can } from "@/lib/permissions";
import { wizardProps } from "@/lib/tournament-wizard-data";
import { PageHeader } from "@/components/ui/card";
import { TournamentWizard } from "@/components/tournaments/lifecycle-panels";

export const metadata: Metadata = { title: "New tournament" };
export const dynamic = "force-dynamic";

export default async function NewTournamentPage() {
  const me = await requireStaffPage(["ADMIN"], "/admin/tournaments/new");
  if (!(await can(me, "tournaments.create"))) redirect("/forbidden");
  return (
    <div className="space-y-6">
      <p><Link href="/admin/tournaments" className="text-small underline underline-offset-4">← Tournaments</Link></p>
      <PageHeader title="New tournament" description="Seven short steps. Each step is saved as you go, so you can stop and come back to the draft later." />
      <TournamentWizard {...await wizardProps(null, 1, me)} />
    </div>
  );
}

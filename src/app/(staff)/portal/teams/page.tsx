import type { Metadata } from "next";
import Link from "next/link";
import { requireStaffPage } from "@/lib/rbac";
import { myTeamsDashboard } from "@/lib/squad-management";
import { PageHeader } from "@/components/ui/card";
import { TeamsDashboard } from "@/components/squads/teams-dashboard";

export const metadata: Metadata = { title: "Teams" };
export const dynamic = "force-dynamic";

/** Teams of the institutions this representative is approved for (and teams they manage). */
export default async function PortalTeams() {
  const me = await requireStaffPage(["REPRESENTATIVE", "TEAM_MANAGER"], "/portal/teams");
  const rows = await myTeamsDashboard({ type: "STAFF", id: me.id, name: me.name, role: me.role });
  return (
    <div className="space-y-6">
      <p><Link href={me.role === "TEAM_MANAGER" ? "/manager" : "/portal"} className="text-small underline underline-offset-4">← {me.role === "TEAM_MANAGER" ? "My teams" : "Portal"}</Link></p>
      <PageHeader title="Teams" description="Your institution's teams, their squads and what each needs. New teams are registered from the delegation's Registrations page." actions={<Link href="/portal/fixtures" className="text-small underline underline-offset-4">Published fixtures</Link>} />
      <TeamsDashboard rows={rows} />
    </div>
  );
}

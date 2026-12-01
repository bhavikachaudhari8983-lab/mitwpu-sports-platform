import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireTournamentPage } from "@/lib/rbac";
import { ApiError } from "@/lib/api";
import { squadDetail } from "@/lib/squad-management";
import { SquadView } from "@/components/squads/squad-view";

export const metadata: Metadata = { title: "Squad review" };
export const dynamic = "force-dynamic";

export default async function SquadReview({ params }: { params: Promise<{ id: string; teamId: string }> }) {
  const { id, teamId } = await params;
  const me = await requireTournamentPage("teams.view", id, `/admin/tournaments/${id}/teams/${teamId}`);
  const d = await squadDetail(teamId, { type: "STAFF", id: me.id, name: me.name, role: me.role }).catch((e) => { if (e instanceof ApiError && e.status === 404) return null; throw e; });
  if (!d || d.t.tournamentId !== id) notFound();
  return <SquadView d={d} candidates={null} back={{ href: `/admin/tournaments/${id}/teams`, label: "Teams" }} />;
}

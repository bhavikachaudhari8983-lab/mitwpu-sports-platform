import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireStaffPage } from "@/lib/rbac";
import { ApiError } from "@/lib/api";
import { candidates, squadDetail } from "@/lib/squad-management";
import type { Viewer } from "@/lib/registration-workflow";
import { SquadView } from "@/components/squads/squad-view";

export const metadata: Metadata = { title: "Squad" };
export const dynamic = "force-dynamic";

/** Squad builder for the team's manager or its institution's representative. Other teams are "not found". */
export default async function PortalSquad({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const me = await requireStaffPage(["REPRESENTATIVE", "TEAM_MANAGER"], `/portal/teams/${id}`);
  const v: Viewer = { type: "STAFF", id: me.id, name: me.name, role: me.role };
  const d = await squadDetail(id, v).catch((e) => { if (e instanceof ApiError && e.status === 404) return null; throw e; });
  if (!d || (d.role !== "MANAGER" && d.role !== "INSTITUTION" && d.role !== "VIEWER")) notFound();
  const list = d.can.runner ? await candidates(id, v) : null;
  const back = me.role === "TEAM_MANAGER" ? { href: "/manager", label: "My teams" } : d.t.delegationId ? { href: `/portal/delegations/${d.t.delegationId}/registrations`, label: "Registrations" } : { href: "/portal", label: "Portal" };
  return <SquadView d={d} candidates={list} back={back} />;
}

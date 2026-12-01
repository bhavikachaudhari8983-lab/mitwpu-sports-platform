import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireStaffPage } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { ApiError } from "@/lib/api";
import { applicantDetail } from "@/lib/registration-service";
import type { Viewer } from "@/lib/registration-workflow";
import { ApplicantView } from "@/components/registrations/applicant-view";

export const metadata: Metadata = { title: "Registration" };
export const dynamic = "force-dynamic";

/** A registration run by an institution representative or a team manager. Ownership is checked in applicantDetail. */
export default async function PortalRegistration({ params }: { params: Promise<{ kind: string; id: string }> }) {
  const { kind, id } = await params;
  if (kind !== "entry" && kind !== "team") notFound();
  const me = await requireStaffPage(["REPRESENTATIVE", "TEAM_MANAGER"], `/portal/registrations/${kind}/${id}`);
  const v: Viewer = { type: "STAFF", id: me.id, name: me.name, role: me.role };
  const d = await applicantDetail(kind, id, v).catch((e) => { if (e instanceof ApiError && (e.status === 404 || e.status === 403)) return null; throw e; });
  if (!d) notFound();
  const athletes = d.s.kind === "team" && d.role === "INSTITUTION" && d.s.institutionId
    ? (await prisma.student.findMany({ where: { institutionId: d.s.institutionId, status: { notIn: ["DRAFT", "REJECTED"] } }, select: { id: true, fullName: true, sportsId: true }, orderBy: { fullName: "asc" }, take: 500 })).map((a) => ({ id: a.id, label: `${a.fullName ?? "Athlete"}${a.sportsId ? ` · ${a.sportsId}` : ""}` }))
    : undefined;
  const back = me.role === "TEAM_MANAGER" ? { href: "/manager", label: "My teams" } : d.s.delegationId ? { href: `/portal/delegations/${d.s.delegationId}/registrations`, label: "Registrations" } : { href: "/portal", label: "Portal" };
  return <ApplicantView d={d} back={back} athletes={athletes} />;
}

import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireTournamentPage } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { wizardProps } from "@/lib/tournament-wizard-data";
import { PageHeader } from "@/components/ui/card";
import { TournamentWizard } from "@/components/tournaments/lifecycle-panels";

export const metadata: Metadata = { title: "Edit tournament" };
export const dynamic = "force-dynamic";

export default async function EditTournamentPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ step?: string }> }) {
  const { id } = await params;
  const { step } = await searchParams;
  const me = await requireTournamentPage(["tournaments.update"], id, `/admin/tournaments/${id}/edit`);
  const t = await prisma.tournament.findUnique({ where: { id }, select: { name: true, wizardStep: true } });
  if (!t) notFound();
  return (
    <div className="space-y-6">
      <PageHeader title={`Edit: ${t.name}`} description="Changes are saved step by step and recorded in the tournament's history." />
      <TournamentWizard {...await wizardProps(id, Number(step) || Math.min(t.wizardStep + 1, 7), me)} />
    </div>
  );
}

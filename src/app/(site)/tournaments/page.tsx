import type { Metadata } from "next";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { publicViewer } from "@/lib/public-viewer";
import { publicTournamentList } from "@/lib/public-tournament";
import { PageHero } from "@/components/layout/page-hero";
import { Card, CardBody } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/feedback";

export const metadata: Metadata = { title: "Tournaments", description: "MIT-WPU tournaments: information, schedules, live scores and results." };
export const dynamic = "force-dynamic";

export default async function TournamentsPublic() {
  const list = await publicTournamentList(await publicViewer());
  return (
    <>
      <PageHero eyebrow="MIT-WPU Sports & Gymkhana" title="Tournaments" lead="Every tournament we run or host: information, fixtures, live scores and results." mark="PLAY" />
      <div className="mx-auto max-w-6xl space-y-3 px-4 py-8">
        {list.length === 0 && <EmptyState title="No tournaments published yet" description="Check back soon." />}
        {list.map((t) => (
          <Card key={t.slug}>
            <CardBody>
              <Link href={`/tournaments/${t.slug}`} className="flex items-center gap-3">
                <span className="min-w-0 flex-1">
                  <span className="block text-lg font-bold">{t.name}</span>
                  <span className="block text-small text-muted">
                    {t.stageLabel} · Season {t.season}{t.startDate ? ` · ${t.startDate}${t.endDate && t.endDate !== t.startDate ? ` to ${t.endDate}` : ""}` : ""}
                    {t.host ? ` · Hosted by ${t.host}` : ""}{t.scope !== "INTERNAL" ? " · Open to other universities" : ""}
                  </span>
                </span>
                <ChevronRight className="size-5 text-muted" aria-hidden />
              </Link>
            </CardBody>
          </Card>
        ))}
      </div>
    </>
  );
}

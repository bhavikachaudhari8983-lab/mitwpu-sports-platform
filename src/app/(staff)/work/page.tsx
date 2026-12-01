import type { Metadata } from "next";
import Link from "next/link";
import { ClipboardCheck, Radio, ScanLine, ShieldCheck } from "lucide-react";
import { requireStaffPage } from "@/lib/rbac";
import { roleSatisfies } from "@/lib/constants";
import { myDuties, myTournamentIds, tournamentCards } from "@/lib/work-dashboard";
import { Card, CardBody, CardHeader, PageHeader } from "@/components/ui/card";
import { DutyList, TournamentCards } from "@/components/staff/tournament-cards";

export const metadata: Metadata = { title: "My work" };
export const dynamic = "force-dynamic";

/**
 * Home for tournament staff and officials: the tournaments they hold a role in (with what is waiting for them), their
 * own match duties, and the tools their role opens. Only their own tournaments and duties are shown.
 */
export default async function MyWork() {
  const me = await requireStaffPage(["ADMIN", "OFFICIAL", "MEDICAL", "COACH"], "/work");
  const [{ ids, roles }, duties] = await Promise.all([myTournamentIds(me), myDuties(me.id)] as const);
  const cards = await tournamentCards(ids, me, roles, 12);
  const isOfficial = roleSatisfies(me.role, ["ADMIN", "OFFICIAL"]);
  const tools = [
    ...(isOfficial ? [
      { href: "/desk", label: "Verification desk", text: "Check athletes in person: documents, photo, age.", icon: ClipboardCheck },
      { href: "/scan", label: "QR scanner", text: "Scan athlete cards at the gate or court.", icon: ScanLine },
      { href: "/score", label: "Live scoring", text: "Matches you may score right now.", icon: Radio },
    ] : []),
    { href: "/verification", label: "Eligibility review", text: "Cases waiting for your decision.", icon: ShieldCheck },
  ];
  return (
    <div className="space-y-8">
      <PageHeader title="My work" description="Your tournaments, match duties and tools. Only what you are assigned to is shown." />
      <section aria-labelledby="my-t" className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <h2 id="my-t" className="text-xl">My tournaments</h2>
          {cards.length > 0 && <Link href="/admin/tournaments" className="text-small font-semibold text-primary hover:underline">All my tournaments</Link>}
        </div>
        <TournamentCards cards={cards} empty={<><p className="font-semibold">You have no tournament role yet.</p><p className="text-small text-muted">A platform administrator or a tournament&apos;s organiser assigns roles (organiser, registration or verification officer, referee, scorer…). The tournament then appears here.</p></>} />
      </section>
      <Card>
        <CardHeader title="My match duties" description="Live now and the next 7 days." action={isOfficial ? <Link href="/admin/match-day" className="text-small font-semibold text-primary hover:underline">Match day</Link> : undefined} />
        <CardBody><DutyList duties={duties} canScore={isOfficial} /></CardBody>
      </Card>
      <section aria-labelledby="tools" className="space-y-3">
        <h2 id="tools" className="text-xl">Tools</h2>
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {tools.map((t) => (
            <li key={t.href}>
              <Link href={t.href} className="flex h-full gap-3 rounded-xl border border-border bg-surface p-4 shadow-card hover:border-border-strong">
                <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-tint text-tint-fg"><t.icon className="size-5" aria-hidden /></span>
                <span><span className="block font-semibold">{t.label}</span><span className="block text-small text-muted">{t.text}</span></span>
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

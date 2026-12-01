import type { Metadata } from "next";
import { requireStaffPage } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { PageHeader } from "@/components/ui/card";
import { VenuesPanel } from "@/components/admin/venues-panel";
import { VENUE_TYPES, VENUE_TYPE_LABEL } from "@/lib/fixture-scheduling";
import { formatIst } from "@/lib/tournaments";

export const metadata: Metadata = { title: "Venues & courts" };
export const dynamic = "force-dynamic";

export default async function VenuesPage() {
  await requireStaffPage(["ADMIN"], "/admin/venues");
  const venues = await prisma.venue.findMany({
    orderBy: { name: "asc" },
    include: { unavailability: { where: { endsAt: { gt: new Date() } }, orderBy: { startsAt: "asc" } }, courts: { orderBy: { name: "asc" }, include: { _count: { select: { matches: { where: { status: { in: ["SCHEDULED", "LIVE"] } } } } } } } },
  });
  const sports = await prisma.sport.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } });
  const meta = { types: VENUE_TYPES.map((t) => ({ value: t, label: VENUE_TYPE_LABEL[t] })), sports: sports.map((s) => ({ value: s.id, label: s.name })) };
  const parse = (j: string | null) => { try { return j ? (JSON.parse(j) as string[]) : []; } catch { return []; } };
  return (
    <div className="space-y-6">
      <PageHeader title="Venues & courts" description="Where matches are played. Each match can be scheduled onto a court, and two matches can never overlap on the same court." />
      <VenuesPanel meta={meta} venues={venues.map((v) => ({ id: v.id, name: v.name, address: v.address, type: v.type, capacity: v.capacity, sports: parse(v.sports), opensAt: v.opensAt, closesAt: v.closesAt, unavailable: v.unavailability.map((u) => ({ id: u.id, court: u.courtId ? (v.courts.find((c) => c.id === u.courtId)?.name ?? "Court") : null, when: `${formatIst(u.startsAt)} – ${formatIst(u.endsAt)}`, reason: u.reason })), courts: v.courts.map((c) => ({ id: c.id, name: c.name, active: c.active, upcoming: c._count.matches })) }))} />
    </div>
  );
}

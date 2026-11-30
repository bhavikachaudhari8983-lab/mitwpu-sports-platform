import type { Metadata } from "next";
import Link from "next/link";
import { requireStaffPage } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { INSTITUTION_TYPES, INSTITUTION_TYPE_LABEL } from "@/lib/institutions";
import { PageHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/feedback";
import { MappingActions, PostButton } from "@/components/institutions/panels";

export const metadata: Metadata = { title: "Names in older records" };
export const dynamic = "force-dynamic";

const LABEL: Record<string, string> = { "Student.universityName": "athletes", "College.name": "college list", "Team.collegeName": "teams", "StaffUser.institution": "team managers", "Tournament.hostInstitution": "tournament hosts" };

/** Institution names typed in older records, to be linked to registry institutions by a person (never guessed). */
export default async function NamesPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  await requireStaffPage(["ADMIN"], "/admin/institutions/names");
  const { status = "OPEN" } = await searchParams;
  const rows = await prisma.institutionNameMapping.findMany({ where: status === "OPEN" ? { status: { in: ["UNRESOLVED", "SUGGESTED"] } } : status ? { status } : {}, orderBy: [{ recordCount: "desc" }, { sourceText: "asc" }], take: 200 });
  const [counts, insts] = await Promise.all([
    prisma.institutionNameMapping.groupBy({ by: ["status"], _count: true, _sum: { recordCount: true } }),
    prisma.institution.findMany({ where: { status: { not: "MERGED" } }, select: { id: true, officialName: true, city: true }, orderBy: { officialName: "asc" } }),
  ]);
  const linkedTo = new Map(insts.map((i) => [i.id, i.officialName]));
  const c = (s: string) => counts.find((x) => x.status === s);
  return (
    <div className="space-y-6">
      <p><Link href="/admin/institutions" className="text-small underline underline-offset-4">← Registry</Link></p>
      <PageHeader title="Names in older records" description="Athletes, teams, team managers and tournaments created before the registry store institutions as typed text. Link each name to one registry institution, create a new (pending) institution from it, or ignore it. Typed text is never changed, and every link can be undone." />
      <div className="flex flex-wrap items-center gap-3 text-small">
        <span>To review: {(c("UNRESOLVED")?._count ?? 0) + (c("SUGGESTED")?._count ?? 0)} names</span>
        <span>Linked: {c("MAPPED")?._count ?? 0} names ({c("MAPPED")?._sum.recordCount ?? 0} records)</span>
        <span>Ignored: {c("IGNORED")?._count ?? 0}</span>
        <PostButton endpoint="/api/admin/institutions" body={{ op: "mapping-scan" }} label="Scan records again" success="Scan complete" />
      </div>
      <form className="flex items-end gap-2"><label className="text-small">Show<select name="status" defaultValue={status} className="mt-1 block min-h-11 rounded-lg border border-border-strong bg-surface px-3"><option value="OPEN">To review</option><option value="SUGGESTED">With suggestions</option><option value="UNRESOLVED">No suggestion</option><option value="MAPPED">Linked</option><option value="IGNORED">Ignored</option><option value="">All</option></select></label><button className="min-h-11 rounded-lg border border-border-strong px-4 font-medium hover:bg-surface-2">Show</button></form>
      {rows.length === 0 ? <EmptyState title="Nothing to review" description="Run a scan to collect names from older records." /> : (
        <ul className="divide-y divide-border rounded-xl border border-border">
          {rows.map((m) => {
            const src = JSON.parse(m.sources) as Record<string, number>;
            return (
              <li key={m.id} className="space-y-2 p-4">
                <p><span className="font-semibold">“{m.sourceText}”</span> <span className="text-small text-muted">· {m.recordCount} record{m.recordCount === 1 ? "" : "s"} ({Object.entries(src).map(([k, v]) => `${v} ${LABEL[k] ?? k}`).join(", ")})</span> <Badge tone={m.status === "MAPPED" ? "success" : m.status === "SUGGESTED" ? "info" : "neutral"}>{m.status.toLowerCase()}</Badge></p>
                {m.status === "MAPPED" && m.institutionId && <p className="text-small">Linked to <Link className="underline" href={`/admin/institutions/${m.institutionId}`}>{linkedTo.get(m.institutionId) ?? "institution"}</Link></p>}
                <MappingActions id={m.id} status={m.status} suggestions={m.suggestions ? JSON.parse(m.suggestions) : []} institutions={insts.map((i) => ({ value: i.id, label: `${i.officialName}${i.city ? `, ${i.city}` : ""}` }))} types={INSTITUTION_TYPES.map((t) => ({ value: t, label: INSTITUTION_TYPE_LABEL[t] }))} />
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

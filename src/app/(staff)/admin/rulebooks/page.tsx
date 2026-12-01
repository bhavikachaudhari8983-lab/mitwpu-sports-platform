import type { Metadata } from "next";
import { requireStaffPage } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { can } from "@/lib/permissions";
import { formatIst } from "@/lib/tournaments";
import { GOVERNING_BODY_TYPES, RULEBOOK_DOC_TYPES, RULEBOOK_STATUSES } from "@/lib/tournament-settings";
import { PageHeader } from "@/components/ui/card";
import { Alert, Badge } from "@/components/ui/badge";
import { ActButton, EntityList, RulebookUpload, SectionForm, type SField } from "@/components/tournaments/settings-panels";

export const metadata: Metadata = { title: "Rulebooks & governing bodies" };
export const dynamic = "force-dynamic";

const opts = (o: Record<string, string>) => Object.entries(o).map(([value, label]) => ({ value, label }));
const NEXT: Record<string, Array<[string, string]>> = { DRAFT: [["UNDER_REVIEW", "Send for review"], ["ARCHIVED", "Archive"]], UPLOADED: [["UNDER_REVIEW", "Start review"], ["VERIFIED", "Verify"], ["ARCHIVED", "Archive"]], UNDER_REVIEW: [["VERIFIED", "Verify"], ["UPLOADED", "Back to uploaded"], ["ARCHIVED", "Archive"]], VERIFIED: [["APPROVED", "Approve for tournament use"], ["ARCHIVED", "Archive"]], APPROVED: [["ARCHIVED", "Archive"]], SUPERSEDED: [["ARCHIVED", "Archive"]], ARCHIVED: [] };

/** The shared rulebook library and governing-body catalogue. Verifying a version freezes it. */
export default async function RulebooksPage() {
  const me = await requireStaffPage(["ADMIN"], "/admin/rulebooks");
  const lib = await can(me, "tournament_settings.manage_rulebooks");
  const [bodies, books, sports] = await Promise.all([
    prisma.governingBody.findMany({ orderBy: { name: "asc" }, include: { _count: { select: { tournaments: true, rulebooks: true } } } }),
    prisma.rulebook.findMany({ orderBy: [{ title: "asc" }, { createdAt: "desc" }], include: { governingBody: { select: { name: true } }, _count: { select: { tournaments: true } } } }),
    prisma.sport.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }),
  ]);
  const people = new Map((await prisma.staffUser.findMany({ where: { id: { in: books.flatMap((b) => [b.uploadedById, b.verifiedById].filter((x): x is string => !!x)) } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  const rbFields: SField[] = [
    { name: "title", label: "Title", type: "text", required: true }, { name: "governingBodyId", label: "Governing organisation", type: "select", options: bodies.map((b) => ({ value: b.id, label: b.name })) },
    { name: "version", label: "Version", type: "text", required: true }, { name: "edition", label: "Year / edition", type: "text" }, { name: "documentType", label: "Document type", type: "select", required: true, options: opts(RULEBOOK_DOC_TYPES) },
    { name: "sportId", label: "Sport", type: "select", options: sports.map((x) => ({ value: x.id, label: x.name })) }, { name: "competitionType", label: "Competition type", type: "text" },
    { name: "effectiveDate", label: "Effective from", type: "date" }, { name: "expiryDate", label: "Expires / superseded on", type: "date" }, { name: "sourceUrl", label: "Official source (web address)", type: "text" },
    { name: "applicability", label: "Applies to", type: "text" }, { name: "notes", label: "Notes", type: "textarea" },
  ];
  return (
    <div className="space-y-8">
      <PageHeader title="Rulebooks & governing bodies" description="Official rulebooks and regulations, by version. Tournaments apply a specific version and keep it, even after a newer one is verified." />
      <Alert tone="info">Record only what the official documents say. The platform never assumes a governing body&apos;s rules, and never claims approval, affiliation or compliance on anyone&apos;s behalf.</Alert>
      <section className="space-y-2">
        <h2 className="text-xl font-semibold">Governing bodies</h2>
        <EntityList endpoint="/api/admin/rulebooks" op="governing-body" removeOp="governing-body" allowRemove={false} disabled={lib ? null : "Only platform administrators manage this list."} empty="No governing bodies yet." addLabel="Add a governing body"
          fields={[{ name: "name", label: "Name", type: "text", required: true }, { name: "shortName", label: "Short name", type: "text" }, { name: "orgType", label: "Type", type: "select", required: true, options: opts(GOVERNING_BODY_TYPES) }, { name: "website", label: "Official website", type: "text" }, { name: "contactEmail", label: "Contact email", type: "text" }, { name: "contactPhone", label: "Contact phone", type: "text" }, { name: "reference", label: "Reference", type: "text" }, { name: "notes", label: "Notes", type: "textarea" }]}
          rows={bodies.map((b) => ({ id: b.id, title: b.name, subtitle: `${GOVERNING_BODY_TYPES[b.orgType as keyof typeof GOVERNING_BODY_TYPES] ?? b.orgType}${b.website ? ` · ${b.website}` : ""} · ${b._count.tournaments} tournament(s) · ${b._count.rulebooks} rulebook(s)`, values: { name: b.name, shortName: b.shortName ?? "", orgType: b.orgType, website: b.website ?? "", contactEmail: b.contactEmail ?? "", contactPhone: b.contactPhone ?? "", reference: b.reference ?? "", notes: b.notes ?? "" } }))} />
      </section>
      <section className="space-y-2">
        <h2 className="text-xl font-semibold">Rulebooks</h2>
        <ul className="divide-y divide-border rounded-xl border border-border">
          {books.length === 0 && <li className="p-3 text-small text-muted">No rulebooks yet.</li>}
          {books.map((b) => (
            <li key={b.id} className="space-y-2 p-3">
              <p><span className="font-semibold">{b.title}</span> v{b.version}{b.edition ? ` (${b.edition})` : ""}{b.governingBody ? ` · ${b.governingBody.name}` : ""} <Badge tone={["VERIFIED", "APPROVED"].includes(b.status) ? "success" : ["SUPERSEDED", "ARCHIVED"].includes(b.status) ? "neutral" : "warning"}>{RULEBOOK_STATUSES[b.status as keyof typeof RULEBOOK_STATUSES]}</Badge></p>
              <p className="text-small text-muted">{RULEBOOK_DOC_TYPES[b.documentType as keyof typeof RULEBOOK_DOC_TYPES]}{b.effectiveDate ? ` · effective ${b.effectiveDate}` : ""}{b.expiryDate ? ` · until ${b.expiryDate}` : ""} · added by {people.get(b.uploadedById) ?? "—"} {formatIst(b.createdAt)}{b.verifiedAt ? ` · verified by ${people.get(b.verifiedById ?? "") ?? "—"} ${formatIst(b.verifiedAt)}` : ""} · used by {b._count.tournaments} tournament(s){b.sourceUrl ? ` · ` : ""}{b.sourceUrl && <a className="underline" href={b.sourceUrl} target="_blank" rel="noreferrer noopener">source</a>}{b.fileKey && <> · <a className="underline" href={`/api/admin/rulebooks/${b.id}/file`} target="_blank" rel="noreferrer">document</a> ({b.fileSha256?.slice(0, 12)}…)</>}</p>
              {lib && (
                <div className="flex flex-wrap gap-2">
                  {["DRAFT", "UPLOADED", "UNDER_REVIEW"].includes(b.status) && <RulebookUpload rulebookId={b.id} />}
                  {(NEXT[b.status] ?? []).map(([to, label]) => <ActButton key={to} endpoint="/api/admin/rulebooks" body={{ op: "status", id: b.id, to }} label={label} done="Updated" variant={to === "ARCHIVED" ? "ghost" : "outline"} />)}
                  {!b.supersededById && ["VERIFIED", "APPROVED", "UPLOADED"].includes(b.status) && (
                    <details className="w-full"><summary className="cursor-pointer text-small underline">Add a new version</summary>
                      <div className="mt-2"><SectionForm endpoint="/api/admin/rulebooks" body={{ op: "create", previousVersionId: b.id }} initial={{ title: b.title, governingBodyId: b.governingBodyId ?? "", documentType: b.documentType, sportId: b.sportId ?? "", sourceUrl: b.sourceUrl ?? "", version: "", edition: "" }} submitLabel="Create new version" fields={rbFields} /></div>
                    </details>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
        {lib && <details className="rounded-xl border border-border p-4"><summary className="cursor-pointer font-semibold">Add a rulebook</summary><div className="mt-3"><SectionForm endpoint="/api/admin/rulebooks" body={{ op: "create" }} initial={{ documentType: "OFFICIAL_RULEBOOK" }} submitLabel="Add rulebook" fields={rbFields} /></div></details>}
      </section>
    </div>
  );
}

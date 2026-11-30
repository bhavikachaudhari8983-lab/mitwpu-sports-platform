import { formatIst } from "@/lib/tournaments";
import { INSTITUTION_DOC_LABEL, type InstitutionDocType } from "@/lib/institution-documents";
import { Badge } from "@/components/ui/badge";
import { ActionBar } from "@/components/institutions/panels";

/** Documents with permission-checked links (/api/institution-docs/[id]) and optional review actions. */
export function DocList({ docs, names, reviewEndpoint, reviewBase, reviewIdKey = "id" }: { docs: Array<{ id: string; type: string; originalName: string; size: number; status: string; createdAt: Date; uploadedById: string; reviewNote: string | null; delegationId: string | null; representativeId: string | null }>; names: Map<string, string>; reviewEndpoint?: string; reviewBase?: Record<string, unknown>; reviewIdKey?: string }) {
  if (!docs.length) return <p className="text-small text-muted">No documents.</p>;
  return (
    <ul className="divide-y divide-border rounded-xl border border-border">
      {docs.map((d) => (
        <li key={d.id} className="space-y-2 p-3">
          <p><a href={`/api/institution-docs/${d.id}`} target="_blank" rel="noreferrer" className="font-semibold underline">{INSTITUTION_DOC_LABEL[d.type as InstitutionDocType] ?? d.type}</a> <span className="text-small text-muted">· {d.originalName} · {Math.ceil(d.size / 1024)} KB · {d.delegationId ? "delegation" : d.representativeId ? "representative request" : "institution"} · uploaded {formatIst(d.createdAt)} by {names.get(d.uploadedById) ?? "—"}</span> <Badge tone={d.status === "ACCEPTED" ? "success" : d.status === "REJECTED" ? "danger" : "neutral"}>{d.status.toLowerCase()}</Badge></p>
          {d.reviewNote && <p className="text-small text-muted">Review note: {d.reviewNote}</p>}
          {reviewEndpoint && reviewBase && d.status === "SUBMITTED" && (
            <ActionBar endpoint={reviewEndpoint} actions={[{ value: "ACCEPTED", label: "Accept", tone: "primary" }, { value: "REJECTED", label: "Reject", needsReason: true, tone: "danger" }]} base={{ ...reviewBase, [reviewIdKey]: d.id }} actionKey="decision" reasonKey="note" reasonLabel="Why is it rejected? (the institution sees this)" successLabel="Reviewed" />
          )}
        </li>
      ))}
    </ul>
  );
}


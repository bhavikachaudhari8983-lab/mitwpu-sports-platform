import { route } from "@/lib/api";
import { kindOf, requireViewer } from "@/lib/registration-api";
import { registrationReceipt } from "@/lib/registration-receipt";

/** PDF receipt of a submitted registration, for whoever may see it. Reflects the saved status at download time. */
export const GET = route<{ params: Promise<{ kind: string; id: string }> }>(async (_req, { params }) => {
  const { kind, id } = await params;
  const v = await requireViewer();
  const { pdf, filename } = await registrationReceipt(kindOf(kind), id, v);
  return new Response(new Uint8Array(pdf), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${filename}"`, "Cache-Control": "private, no-store" } });
});

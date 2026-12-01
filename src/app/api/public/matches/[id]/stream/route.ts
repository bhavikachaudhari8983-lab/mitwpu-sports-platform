import { ApiError } from "@/lib/api";
import { publicViewer } from "@/lib/public-viewer";
import { publicMatchDetail } from "@/lib/public-portal";
import { publicRateLimit, sseStream } from "@/lib/public-api";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Server-Sent Events for one match: pushed when the public view of it changes. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try { publicRateLimit(req, 5); } catch (e) { return new Response((e as ApiError).message, { status: 429 }); }
  const id = (await params).id;
  const viewer = await publicViewer();
  if (!(await publicMatchDetail(id, viewer))) return new Response("Not found", { status: 404 });
  return sseStream(req, async () => {
    const d = await publicMatchDetail(id, viewer);
    if (!d) return null;
    return d; // sseStream pushes only when it changed (timestamps ignored)
  });
}

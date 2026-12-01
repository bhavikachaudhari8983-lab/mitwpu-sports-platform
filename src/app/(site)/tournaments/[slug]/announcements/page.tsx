import type { Metadata } from "next";
import { Paperclip } from "lucide-react";
import { loadPortal, portalMetadata } from "@/lib/portal-page";
import { publicAnnouncements } from "@/lib/public-portal";
import { ANNOUNCEMENT_CATEGORY_LABEL } from "@/lib/announcements";
import { formatIst } from "@/lib/tournaments";
import { PortalShell } from "@/components/portal/portal-shell";
import { Badge } from "@/components/ui/badge";

export const dynamic = "force-dynamic";
type P = { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | undefined>> };
export async function generateMetadata({ params, searchParams }: P): Promise<Metadata> {
  return portalMetadata((await params).slug, await searchParams, { title: "Announcements", path: "/announcements" });
}

/** Published announcements (scheduled ones appear at their time). Urgent and important ones first. */
export default async function AnnouncementsPage({ params, searchParams }: P) {
  const sp = await searchParams;
  const ctx = await loadPortal((await params).slug, sp, "/announcements");
  const list = await publicAnnouncements(ctx.t.id);
  return (
    <PortalShell ctx={ctx} active="/announcements">
      {list.length === 0 ? <p className="rounded-lg border border-dashed border-border-strong p-8 text-center text-muted">No announcements yet.</p> : (
        <ol className="mx-auto max-w-3xl space-y-4">
          {list.map((a) => (
            <li key={a.id} id={`a-${a.id}`} className={`scroll-mt-24 rounded-2xl border p-5 ${a.priority === "URGENT" ? "border-danger/60" : a.priority === "IMPORTANT" ? "border-warning/60" : "border-border"}`}>
              <p className="flex flex-wrap items-center gap-2 text-small text-muted">
                {a.priority !== "NORMAL" && <Badge tone={a.priority === "URGENT" ? "danger" : "warning"}>{a.priority.toLowerCase()}</Badge>}
                <span>{ANNOUNCEMENT_CATEGORY_LABEL[a.category] ?? a.category}</span><span>· {formatIst(a.at)}</span>{a.updatedAt && a.updatedAt.getTime() - a.at.getTime() > 60_000 && <span>· updated {formatIst(a.updatedAt)}</span>}
              </p>
              <h2 className="mt-1 text-xl font-bold">{a.title}</h2>
              <p className="mt-2 whitespace-pre-line leading-relaxed">{a.body}</p>
              {a.attachment && <a href={a.attachment.url} className="mt-3 inline-flex items-center gap-1 text-small font-semibold underline underline-offset-4"><Paperclip className="size-4" aria-hidden />{a.attachment.name}</a>}
              <p className="mt-2 text-small text-muted">Posted by {a.author}</p>
            </li>
          ))}
        </ol>
      )}
    </PortalShell>
  );
}

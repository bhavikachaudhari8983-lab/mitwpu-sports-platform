import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireTournamentPage } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { can } from "@/lib/permissions";
import { isPubliclyVisible, portalConfig } from "@/lib/public-portal";
import { ANNOUNCEMENT_CATEGORIES, ANNOUNCEMENT_CATEGORY_LABEL, ANNOUNCEMENT_PRIORITIES, tournamentAnnouncementsAdmin } from "@/lib/announcements";
import { VISIBILITIES, VISIBILITY_INFO } from "@/lib/tournament-workflows";
import { formatIst } from "@/lib/tournaments";
import { InlineAction } from "@/components/registrations/panels";
import { SectionForm } from "@/components/tournaments/settings-panels";
import { AnnouncementAttach } from "@/components/portal/announcement-attach";
import { Alert, Badge } from "@/components/ui/badge";
import { Card, CardBody, CardHeader, PageHeader } from "@/components/ui/card";
import { buttonClass } from "@/components/ui/button";

export const metadata: Metadata = { title: "Public page & announcements" };
export const dynamic = "force-dynamic";

/** Organisers: preview the public page, control what it shows and who sees it, and run the tournament's announcements. */
export default async function PublicAdmin({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const me = await requireTournamentPage(["tournaments.view"], id, `/admin/tournaments/${id}/public`);
  const t = await prisma.tournament.findUnique({ where: { id }, select: { id: true, name: true, slug: true, status: true, visibility: true, registrationClosesAt: true } });
  if (!t) notFound();
  const [cfg, list, canVis, canAnnounce] = await Promise.all([portalConfig(id), tournamentAnnouncementsAdmin(id), can(me, "tournaments.manage_visibility", { tournamentId: id }), can(me, "announcements.publish", { tournamentId: id })]);
  const isPublic = isPubliclyVisible(t, null);
  const ep = `/api/admin/tournaments/${id}/public`;
  const fields = [{ name: "title", label: "Title", type: "text" as const, required: true }, { name: "body", label: "Announcement", type: "textarea" as const, required: true }, { name: "category", label: "Type", type: "select" as const, required: true, options: ANNOUNCEMENT_CATEGORIES.map((c) => ({ value: c, label: ANNOUNCEMENT_CATEGORY_LABEL[c] })) }, { name: "priority", label: "Priority", type: "select" as const, required: true, options: ANNOUNCEMENT_PRIORITIES.map((p) => ({ value: p, label: p.toLowerCase() })) }];
  return (
    <div className="space-y-6">
      <PageHeader title="Public page & announcements" description="What the public tournament page shows, who can see it, and the tournament's announcements. Visibility is enforced on the server for pages and APIs alike." actions={
        <span className="flex flex-wrap gap-2"><Link href={`/tournaments/${t.slug}?preview=1`} target="_blank" className={buttonClass("outline", "sm")}>Preview</Link>{isPublic && <Link href={`/tournaments/${t.slug}`} target="_blank" className={buttonClass("outline", "sm")}>Open public page</Link>}</span>
      } />
      <Card>
        <CardHeader title="Who can see it" description={`Lifecycle stage: ${t.status.toLowerCase().replace(/_/g, " ")}. Draft, under-review and approved tournaments are never public, whatever the visibility.`} />
        <CardBody className="space-y-3 text-small">
          {isPublic ? <Alert tone="success" title="Public">Anyone can open the public page, it appears in tournament search and search engines may index it{cfg.noIndex ? " (except: indexing is switched off below)" : ""}.</Alert> : <Alert tone="info" title="Not public">{t.visibility === "INTERNAL" ? "Visible only to signed-in MIT-WPU staff and students." : "Not visible to the public. Use Preview to see the page."}</Alert>}
          <p>Visibility: <strong>{VISIBILITY_INFO[t.visibility as keyof typeof VISIBILITY_INFO]?.label ?? t.visibility}</strong> — {VISIBILITY_INFO[t.visibility as keyof typeof VISIBILITY_INFO]?.description}</p>
          {canVis && <InlineAction endpoint={`/api/admin/tournaments/${id}/lifecycle`} body={{ op: "visibility" }} label="Change visibility…" done="Visibility changed" fields={[{ name: "visibility", label: "Visibility", type: "select", required: true, options: VISIBILITIES.map((v) => ({ value: v, label: VISIBILITY_INFO[v].label })) }, { name: "reason", label: "Reason (kept in the history)", type: "text" }]} />}
          <p className="text-muted">To unpublish a published tournament, set its visibility to Private: the public page, its matches, search results, APIs and share previews disappear at once.</p>
        </CardBody>
      </Card>
      {canVis && (
        <Card>
          <CardHeader title="What the public page shows" description="Personal data (dates of birth, documents, contacts, verification records, internal notes) is never public, whatever these settings say." />
          <CardBody>
            <SectionForm endpoint={ep} body={{ op: "portal" }} submitLabel="Save public page settings" fields={[
              { name: "config.showTeams", label: "Team list (names, institutions, logos)", type: "checkbox" },
              { name: "config.showRosters", label: "Squad lists (players' names, shirt numbers, positions)", type: "checkbox" },
              { name: "config.showCaptains", label: "Team captains' names", type: "checkbox" },
              { name: "config.showParticipants", label: "Individual entrants (names and institutions)", type: "checkbox" },
              { name: "config.resultsVisibility", label: "Results shown publicly", type: "select", required: true, options: [{ value: "APPROVED", label: "Approved results only" }, { value: "PROVISIONAL", label: "Also results awaiting approval (marked provisional)" }] },
              { name: "config.showMatchEvents", label: "Scoring timeline on match pages (no incidents or cards)", type: "checkbox" },
              { name: "config.showOfficials", label: "Officials' names on match pages", type: "checkbox" },
              { name: "config.showContact", label: "Tournament contact details", type: "checkbox" },
              { name: "config.showDocuments", label: "Download of verified / approved rulebooks", type: "checkbox" },
              { name: "config.noIndex", label: "Ask search engines not to index this tournament", type: "checkbox" },
            ]} initial={Object.fromEntries(Object.entries(cfg).map(([k, v]) => [`config.${k}`, v]))} />
            <p className="mt-2 text-small text-muted">Live scores on public pages are set in Fixtures → Match-day rules.</p>
          </CardBody>
        </Card>
      )}
      <Card>
        <CardHeader title={`Announcements (${list.length})`} description="Drafts and unpublished announcements are never shown. Scheduled ones appear at their time. Every edit is kept." />
        <CardBody className="space-y-4">
          {canAnnounce && <InlineAction endpoint={ep} body={{ op: "announce" }} label="New announcement" done="Saved" variant="primary" fields={[...fields, { name: "publish", label: "Publish", type: "select", required: true, options: [{ value: "DRAFT", label: "Save as draft" }, { value: "NOW", label: "Publish now" }, { value: "SCHEDULE", label: "Schedule" }] }, { name: "publishAt", label: "Publish at (IST, if scheduled)", type: "datetime" }]} />}
          {list.length === 0 && <p className="text-small text-muted">No announcements yet.</p>}
          <ul className="space-y-3">
            {list.map((a) => {
              const due = a.status === "SCHEDULED" && a.publishAt && a.publishAt <= new Date();
              return (
                <li key={a.id} className="space-y-2 rounded-xl border border-border p-3 text-small">
                  <p className="flex flex-wrap items-center gap-2"><Badge tone={a.status === "PUBLISHED" || due ? "success" : a.status === "SCHEDULED" ? "info" : "neutral"}>{due ? "published (scheduled)" : a.status.toLowerCase()}</Badge>{a.priority !== "NORMAL" && <Badge tone={a.priority === "URGENT" ? "danger" : "warning"}>{a.priority.toLowerCase()}</Badge>}<span className="text-muted">{ANNOUNCEMENT_CATEGORY_LABEL[a.category] ?? a.category}{a.publishAt ? ` · ${a.status === "SCHEDULED" ? "for" : "at"} ${formatIst(a.publishAt)}` : ""}</span></p>
                  <p className="font-semibold">{a.title}</p>
                  <p className="whitespace-pre-line text-muted">{a.body}</p>
                  {a.attachmentName && <p>Attachment: {a.attachmentName}</p>}
                  {canAnnounce && (
                    <div className="flex flex-wrap gap-2">
                      {a.status !== "PUBLISHED" && !due && <InlineAction endpoint={ep} body={{ op: "announce-status", announcementId: a.id, to: "PUBLISHED" }} label="Publish now" done="Published" variant="primary" />}
                      {(a.status === "PUBLISHED" || a.status === "SCHEDULED") && <InlineAction endpoint={ep} body={{ op: "announce-status", announcementId: a.id, to: "UNPUBLISHED" }} label="Unpublish" done="Unpublished" variant="ghost" confirmText="Take this announcement off the public pages?" />}
                      {a.status !== "PUBLISHED" && <InlineAction endpoint={ep} body={{ op: "announce-status", announcementId: a.id, to: "SCHEDULED" }} label="Schedule…" done="Scheduled" variant="ghost" fields={[{ name: "publishAt", label: "Publish at (IST)", type: "datetime", required: true }]} />}
                      <InlineAction endpoint={ep} body={{ op: "announce-edit", announcementId: a.id }} label="Edit…" done="Saved" variant="ghost" fields={fields} />
                      <AnnouncementAttach endpoint={ep} announcementId={a.id} has={!!a.attachmentKey} />
                    </div>
                  )}
                  <details><summary className="cursor-pointer text-muted">History ({a.revisions.length})</summary><ul className="mt-1 text-muted">{a.revisions.map((r) => <li key={r.id}>{formatIst(r.createdAt)} · {r.action.toLowerCase()} by {r.actorName} · “{r.title}”</li>)}</ul></details>
                </li>
              );
            })}
          </ul>
        </CardBody>
      </Card>
    </div>
  );
}

import type { ReactNode } from "react";
import Link from "next/link";
import { ChevronRight, ExternalLink } from "lucide-react";
import { getSessionUser } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { can, type Permission } from "@/lib/permissions";
import { PHASE_TONE, fromLegacyStatus, phaseOf, statusText } from "@/lib/tournament-lifecycle";
import { Badge } from "@/components/ui/badge";
import { WorkspaceTabs, type WorkspaceTab } from "@/components/tournaments/workspace-tabs";

const WAITING = ["SUBMITTED", "PENDING_REVIEW", "PENDING_DOCUMENTS", "CORRECTION_REQUESTED", "RESUBMITTED", "PENDING_VERIFICATION", "INCOMPLETE"];

/**
 * One tournament's workspace: breadcrumb, name and stage, and the sections the viewer may open (each checked with the
 * tournament-scoped permission the section's page itself enforces). Pages still check access themselves; for anyone
 * without access this layout renders nothing of the tournament, so it never leaks a name or a count.
 */
export default async function TournamentWorkspace({ children, params }: { children: ReactNode; params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await getSessionUser();
  const t = user && user.role !== "STUDENT" ? await prisma.tournament.findUnique({ where: { id }, select: { id: true, name: true, slug: true, status: true, registrationClosesAt: true, visibility: true } }) : null;
  const me = user ? { id: user.id, role: user.role } : null;
  if (!t || !me || !(await can(me, "tournaments.view", { tournamentId: id }))) return <>{children}</>;
  const allowed = async (p: Permission | Permission[]) => { for (const x of [p].flat()) if (await can(me, x, { tournamentId: id })) return true; return false; };
  const base = `/admin/tournaments/${id}`;
  const [settings, regs, ver, teams, fixtures, inst, waitingRegs, waitingSquads] = await Promise.all([
    allowed("tournament_settings.view"), allowed("registrations.view"), allowed("verification.view"), allowed("teams.view"), allowed("fixtures.view"), allowed(["delegations.view", "invitations.view"]),
    prisma.registration.count({ where: { event: { tournamentId: id }, status: { in: WAITING } } }),
    prisma.team.count({ where: { tournamentId: id, squadStatus: "PENDING_REVIEW" } }),
  ]);
  const tabs: WorkspaceTab[] = [
    { href: base, label: "Overview", exact: true },
    ...(settings ? [{ href: `${base}/settings`, label: "Settings & rules" }] : []),
    ...(regs ? [{ href: `${base}/registrations`, label: "Registrations", count: waitingRegs }] : []),
    ...(ver ? [{ href: `${base}/verification`, label: "Verification" }] : []),
    ...(teams ? [{ href: `${base}/teams`, label: "Teams & squads", count: waitingSquads }] : []),
    ...(fixtures ? [{ href: `${base}/fixtures`, label: "Fixtures & draws" }] : []),
    ...(inst ? [{ href: `${base}/institutions`, label: "Institutions" }] : []),
    { href: `${base}/public`, label: "Public page" },
  ];
  const stage = fromLegacyStatus(t.status, t.registrationClosesAt);
  const isPublic = t.visibility !== "PRIVATE" && !["DRAFT", "UNDER_REVIEW", "APPROVED"].includes(stage);
  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <nav aria-label="Breadcrumb" className="min-w-0 text-small">
            <ol className="flex min-w-0 items-center gap-1 text-muted">
              <li><Link href="/admin/tournaments" className="hover:text-fg hover:underline">Tournaments</Link></li>
              <li aria-hidden><ChevronRight className="size-3.5" /></li>
              <li className="min-w-0 truncate"><Link href={base} className="font-semibold text-fg hover:underline">{t.name}</Link></li>
            </ol>
          </nav>
          <span className="flex items-center gap-2">
            <Badge tone={PHASE_TONE[phaseOf(stage)]}>{statusText(stage)}</Badge>
            {isPublic && <Link href={`/tournaments/${t.slug}`} target="_blank" className="inline-flex min-h-9 items-center gap-1 rounded-lg px-2 text-small font-semibold text-primary hover:bg-surface-2">Public page <ExternalLink className="size-3.5" aria-hidden /><span className="sr-only">(opens in a new tab)</span></Link>}
          </span>
        </div>
        <WorkspaceTabs tabs={tabs} />
      </div>
      {children}
    </div>
  );
}

import type { Metadata } from "next";
import Link from "next/link";
import { requireStaffPage } from "@/lib/rbac";
import { FS_TONE, entrantAudience, fixtureRows } from "@/lib/fixture-views";
import { Badge } from "@/components/ui/badge";
import { PageHeader } from "@/components/ui/card";

export const metadata: Metadata = { title: "Fixtures" };
export const dynamic = "force-dynamic";

/** Published fixtures of the teams this person manages (or represents). Drafts are never shown here. */
export default async function PortalFixtures() {
  const me = await requireStaffPage(["REPRESENTATIVE", "TEAM_MANAGER"], "/portal/fixtures");
  const audience = await entrantAudience({ staffId: me.id, staffRole: me.role });
  const rows = audience.kind === "ENTRANT" && audience.teamIds.length ? await fixtureRows(null, {}, audience) : [];
  return (
    <div className="space-y-6">
      <p><Link href={me.role === "TEAM_MANAGER" ? "/manager" : "/portal"} className="text-small underline underline-offset-4">← {me.role === "TEAM_MANAGER" ? "My teams" : "Portal"}</Link></p>
      <PageHeader title="Fixtures" description="Published fixtures of your teams. Changes to time, court or opponent are sent to you and your players." />
      {rows.length === 0 ? <p className="rounded-lg border border-dashed border-border-strong p-6 text-center text-muted">No published fixtures for your teams yet.</p> : (
        <div className="overflow-x-auto rounded-xl border border-border">
          <table className="w-full text-small">
            <thead className="bg-surface-2 text-left"><tr><th className="p-2">Event</th><th className="p-2">Round</th><th className="p-2">Fixture</th><th className="p-2">When (IST)</th><th className="p-2">Where</th><th className="p-2">Status</th></tr></thead>
            <tbody className="divide-y divide-border">
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="p-2">{r.event}</td>
                  <td className="p-2">{r.round}{r.group ? ` · Group ${r.group}` : ""}</td>
                  <td className="p-2"><Link className="underline-offset-4 hover:underline" href={`/portal/matches/${r.id}`}><strong>{r.home}</strong> v <strong>{r.away}</strong></Link>{r.score && <div className="font-mono">{r.score}</div>}</td>
                  <td className="p-2">{r.scheduledAt ? r.when : "To be announced"}</td>
                  <td className="p-2">{r.venue ? `${r.venue}${r.court ? ` · ${r.court}` : ""}` : "—"}</td>
                  <td className="p-2"><Badge tone={FS_TONE[r.fixtureStatus]}>{r.fixtureLabel}</Badge>{r.statusReason && <div className="text-muted">{r.statusReason}</div>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

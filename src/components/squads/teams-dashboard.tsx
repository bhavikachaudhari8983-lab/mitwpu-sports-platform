import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { formatIst } from "@/lib/tournaments";
import { SQUAD_LABEL, SQUAD_TONE, type myTeamsDashboard } from "@/lib/squad-management";

type Rows = Awaited<ReturnType<typeof myTeamsDashboard>>;

/** Teams the signed-in manager or representative runs, with what each needs from them now. */
export function TeamsDashboard({ rows }: { rows: Rows }) {
  if (!rows.length) return <p className="text-small text-muted">No teams yet.</p>;
  return (
    <div className="overflow-x-auto rounded-xl border border-border">
      <table className="w-full text-small">
        <thead className="bg-surface-2 text-left"><tr><th className="p-2">Team</th><th className="p-2">Sport / event</th><th className="p-2">Squad</th><th className="p-2">Eligibility</th><th className="p-2">Status</th><th className="p-2">Deadlines</th><th className="p-2">Actions required</th></tr></thead>
        <tbody className="divide-y divide-border">
          {rows.map((r) => (
            <tr key={r.id}>
              <td className="p-2"><Link href={`/portal/teams/${r.id}`} className="font-semibold underline-offset-4 hover:underline">{r.name}</Link><div className="text-muted">{r.tournament} · {r.institution}</div></td>
              <td className="p-2">{r.event}</td>
              <td className="p-2">{r.players} player(s){r.replacements ? <div className="text-muted">{r.replacements} replacement request(s)</div> : null}</td>
              <td className="p-2">{r.verified}</td>
              <td className="p-2"><div>Registration: {r.registration}</div><Badge tone={SQUAD_TONE[r.squad] ?? "neutral"}>{SQUAD_LABEL[r.squad]}</Badge></td>
              <td className="p-2">{r.deadlines.submission ? <div>Submit by {formatIst(r.deadlines.submission)}</div> : null}{r.deadlines.final ? <div>Final roster {formatIst(r.deadlines.final)}</div> : null}{r.deadlines.replacement ? <div>Replacements until {formatIst(r.deadlines.replacement)}</div> : null}{!r.deadlines.submission && !r.deadlines.final && !r.deadlines.replacement ? "—" : null}</td>
              <td className="p-2">{r.actions.length ? <ul className="ml-4 list-disc">{r.actions.map((a) => <li key={a}>{a}</li>)}</ul> : <span className="text-muted">Nothing needed</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

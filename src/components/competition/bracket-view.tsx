// Visual knockout bracket (server-rendered, no JavaScript): one column per round, each match a box, winners bold.
// Disputed or under-review scores are not shown. Byes appear as a single name.
import { cn } from "@/lib/utils";

export type BracketMatch = { id: string; round: number; roundLabel: string; slot: number; bracket: string | null; home: string | null; away: string | null; homeScore: number | null; awayScore: number | null; winner: string | null; bye: boolean; status: string; publishable: boolean };

function Box({ m }: { m: BracketMatch }) {
  const show = m.publishable && m.homeScore != null && (m.status === "COMPLETED" || m.status === "LIVE" || m.status === "WALKOVER");
  const row = (name: string | null, score: number | null, won: boolean) => (
    <div className={cn("flex items-center justify-between gap-2 px-2 py-1", won && "font-black")}>
      <span className={cn("truncate", !name && "text-muted italic")}>{name ?? (m.bye ? "bye" : "to be decided")}</span>
      {show && <span className="font-mono tabular">{score}</span>}
    </div>
  );
  return (
    <div className={cn("w-52 overflow-hidden rounded-lg border bg-surface text-small shadow-card", m.status === "LIVE" ? "border-volt" : "border-border")}>
      {row(m.home, m.homeScore, m.publishable && m.winner === "HOME")}
      <div className="h-px bg-border" />
      {row(m.away, m.awayScore, m.publishable && m.winner === "AWAY")}
      {m.status === "LIVE" && <div className="bg-volt px-2 text-xs font-bold text-volt-fg">LIVE</div>}
      {!m.publishable && <div className="bg-warning-bg px-2 text-xs text-warning-fg">Result under review</div>}
    </div>
  );
}

/** Renders one bracket section (e.g. main, winners or losers) as columns by round. */
export function BracketView({ title, matches }: { title?: string; matches: BracketMatch[] }) {
  if (!matches.length) return null;
  const rounds = [...new Set(matches.map((m) => m.round))].sort((a, b) => a - b);
  return (
    <section className="space-y-2">
      {title && <h3 className="font-semibold">{title}</h3>}
      <div className="overflow-x-auto pb-2">
        <div className="flex min-w-max gap-6">
          {rounds.map((r) => {
            const col = matches.filter((m) => m.round === r).sort((a, b) => a.slot - b.slot);
            return (
              <div key={r} className="flex flex-col">
                <p className="mb-2 text-xs font-bold text-muted uppercase">{col[0]?.roundLabel.replace(/^(Winners|Losers) · /, "")}</p>
                <div className="flex flex-1 flex-col justify-around gap-3">{col.map((m) => <Box key={m.id} m={m} />)}</div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}

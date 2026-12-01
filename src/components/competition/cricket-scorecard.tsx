import type { CricketInnings } from "@/lib/sport-rules";

const overs = (balls: number) => `${Math.floor(balls / 6)}.${balls % 6}`;
const sr = (runs: number, balls: number) => (balls ? ((runs / balls) * 100).toFixed(1) : "—");
const econ = (runs: number, balls: number) => (balls ? ((runs / balls) * 6).toFixed(2) : "—");

/**
 * Batting and bowling figures per innings, from the balls that named the striker and bowler. Team totals always come
 * from every ball; a note says how many runs aren't attributed to a batter (extras, or balls recorded without a name).
 */
export function CricketScorecard({ innings, names, teams }: { innings: CricketInnings[]; names: Record<string, string>; teams: { HOME: string; AWAY: string } }) {
  if (!innings.length) return null;
  return (
    <div className="space-y-4 text-small">
      {innings.map((inn, i) => {
        const batterRuns = Object.values(inn.batters ?? {}).reduce((a, b) => a + b.runs, 0);
        const unattributed = inn.runs - inn.extras - batterRuns;
        const bowlers = Object.entries(inn.bowlers ?? {});
        return (
          <section key={i} className="space-y-2">
            <h4 className="font-semibold">Innings {i + 1}: {teams[inn.batting]} {inn.runs}/{inn.wickets} ({overs(inn.legalBalls)} ov)</h4>
            <div className="overflow-x-auto rounded-lg border border-border">
              <table className="w-full">
                <caption className="sr-only">Batting, innings {i + 1}</caption>
                <thead className="bg-surface-2 text-left"><tr><th className="p-1.5">Batter</th><th className="p-1.5"></th><th className="p-1.5 text-right">R</th><th className="p-1.5 text-right">B</th><th className="p-1.5 text-right">4s</th><th className="p-1.5 text-right">6s</th><th className="p-1.5 text-right">SR</th></tr></thead>
                <tbody className="divide-y divide-border">
                  {(inn.order ?? []).length === 0 && <tr><td colSpan={7} className="p-1.5 text-muted">No balls recorded with the striker named.</td></tr>}
                  {(inn.order ?? []).map((id) => { const b = inn.batters[id]; return <tr key={id}><td className="p-1.5">{names[id] ?? "—"}</td><td className="p-1.5 text-muted">{b.out ? (b.how ?? "out") : "not out"}</td><td className="p-1.5 text-right font-semibold tabular-nums">{b.runs}</td><td className="p-1.5 text-right tabular-nums">{b.balls}</td><td className="p-1.5 text-right tabular-nums">{b.fours}</td><td className="p-1.5 text-right tabular-nums">{b.sixes}</td><td className="p-1.5 text-right tabular-nums">{sr(b.runs, b.balls)}</td></tr>; })}
                </tbody>
              </table>
            </div>
            <p className="text-muted">Extras {inn.extras}{unattributed > 0 ? ` · ${unattributed} run(s) from balls recorded without the striker` : ""}</p>
            {bowlers.length > 0 && (
              <div className="overflow-x-auto rounded-lg border border-border">
                <table className="w-full">
                  <caption className="sr-only">Bowling, innings {i + 1}</caption>
                  <thead className="bg-surface-2 text-left"><tr><th className="p-1.5">Bowler</th><th className="p-1.5 text-right">O</th><th className="p-1.5 text-right">R</th><th className="p-1.5 text-right">W</th><th className="p-1.5 text-right">Wd</th><th className="p-1.5 text-right">NB</th><th className="p-1.5 text-right">Econ</th></tr></thead>
                  <tbody className="divide-y divide-border">
                    {bowlers.map(([id, w]) => <tr key={id}><td className="p-1.5">{names[id] ?? "—"}</td><td className="p-1.5 text-right tabular-nums">{overs(w.balls)}</td><td className="p-1.5 text-right tabular-nums">{w.runs}</td><td className="p-1.5 text-right font-semibold tabular-nums">{w.wickets}</td><td className="p-1.5 text-right tabular-nums">{w.wides}</td><td className="p-1.5 text-right tabular-nums">{w.noBalls}</td><td className="p-1.5 text-right tabular-nums">{econ(w.runs, w.balls)}</td></tr>)}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}

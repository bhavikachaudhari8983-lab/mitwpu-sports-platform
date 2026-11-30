import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { publicViewer } from "@/lib/public-viewer";
import { publicTournament } from "@/lib/public-tournament";
import { formatIst } from "@/lib/tournaments";
import { AutoRefresh } from "@/components/competition/auto-refresh";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Scoreboard" };

/** Big-screen scoreboard for the venue: live matches large, next matches below. Refreshes every 10 seconds. */
export default async function Scoreboard({ params }: { params: Promise<{ slug: string }> }) {
  const d = await publicTournament((await params).slug, await publicViewer());
  if (!d) notFound();
  return (
    <div className="min-h-svh bg-stage p-6 text-stage-fg">
      <AutoRefresh active seconds={10} />
      <h1 className="font-heading text-3xl font-black uppercase italic">{d.t.name}</h1>
      <p className="text-stage-muted">Updated {formatIst(new Date())}</p>
      <div className="mt-6 grid gap-4 xl:grid-cols-2">
        {d.live.length === 0 && <p className="text-2xl text-stage-muted">No match is live right now.</p>}
        {d.live.map((m) => (
          <div key={m.id} className="rounded-2xl bg-stage-2 p-6">
            <p className="text-lg text-stage-muted">{m.sport} · {m.event} · {m.round}{m.court ? ` · ${m.court}` : ""}</p>
            <div className="mt-3 grid grid-cols-[1fr_auto_1fr] items-center gap-4">
              <p className="break-words text-right text-3xl font-black">{m.home}</p>
              <p className="rounded-xl bg-black/20 px-6 py-2 font-heading text-7xl font-black tabular-nums text-volt">{m.score ?? "0–0"}</p>
              <p className="break-words text-3xl font-black">{m.away}</p>
            </div>
            {m.detail && <p className="mt-3 text-center text-xl text-stage-muted">{m.detail}</p>}
          </div>
        ))}
      </div>
      {d.upcoming.length > 0 && (
        <div className="mt-8">
          <h2 className="text-2xl font-black uppercase italic">Next up</h2>
          <ul className="mt-3 grid gap-2 xl:grid-cols-2">
            {d.upcoming.slice(0, 8).map((m) => (
              <li key={m.id} className="flex items-center gap-4 rounded-xl bg-stage-2 px-4 py-3 text-xl">
                <span className="w-44 shrink-0 text-stage-muted">{m.when ? formatIst(m.when) : "TBA"}</span>
                <span className="min-w-0 flex-1 truncate font-bold">{m.home} vs {m.away}</span>
                <span className="shrink-0 text-stage-muted">{m.court ?? ""}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

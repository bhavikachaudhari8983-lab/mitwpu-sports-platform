"use client";

import type { PublicMatchRow } from "@/lib/public-portal";
import { PublicMatchList } from "./match-list";
import { LiveStatus } from "./live-status";
import { useLive } from "./use-live";

type Snapshot = { live: PublicMatchRow[]; upcoming: PublicMatchRow[]; updatedAt: string };
const revive = (rows: PublicMatchRow[]) => rows.map((r) => ({ ...r, scheduledAt: r.scheduledAt ? new Date(r.scheduledAt) : null, changed: r.changed ? { ...r.changed, at: new Date(r.changed.at) } : null }));

/** The tournament's live centre: every match in progress, then what's next. Updates itself. */
export function LiveCentre({ slug, initial }: { slug: string; initial: Snapshot }) {
  const { data, state, updatedAt, refresh } = useLive<Snapshot>(initial, { stream: `/api/public/tournaments/${slug}/live/stream`, poll: `/api/public/tournaments/${slug}/live` });
  return (
    <div className="space-y-6">
      <LiveStatus state={state} updatedAt={updatedAt} onRefresh={() => void refresh()} />
      <section className="space-y-2"><h2 className="text-xl font-bold">In progress</h2><PublicMatchList matches={revive(data.live)} empty="No match is being played right now." /></section>
      <section className="space-y-2"><h2 className="text-xl font-bold">Next up</h2><PublicMatchList matches={revive(data.upcoming)} showDay empty="Nothing else is scheduled." /></section>
    </div>
  );
}

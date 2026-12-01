"use client";

import { useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Loader2, Search } from "lucide-react";

type Opt = { value: string; label: string };
/**
 * Discovery filters. A plain GET form (works without JavaScript); with JavaScript it navigates in a transition and
 * shows a loading message while the server fetches the new list.
 */
export function DiscoveryFilters({ values, sports, events, venues, institutions, statuses, scopes, bodies }: { values: Record<string, string>; sports: Opt[]; events: Opt[]; venues: Opt[]; institutions: Opt[]; statuses: Opt[]; scopes: Opt[]; bodies: Opt[] }) {
  const router = useRouter();
  const path = usePathname();
  const [pending, start] = useTransition();
  const sel = "w-full rounded-lg border border-border bg-surface px-3 py-2";
  const select = (name: string, label: string, opts: Opt[]) => (
    <label className="flex flex-col gap-1 text-small font-medium">{label}<select name={name} defaultValue={values[name] ?? ""} className={sel}><option value="">Any</option>{opts.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></label>
  );
  return (
    <form method="get" role="search" aria-label="Find tournaments" className="space-y-3 rounded-2xl border border-border bg-surface p-4" onSubmit={(e) => {
      e.preventDefault();
      const fd = new FormData(e.currentTarget);
      const qs = new URLSearchParams([...fd.entries()].filter(([, v]) => String(v).trim() !== "") as Array<[string, string]>);
      start(() => router.push(`${path}${qs.size ? `?${qs}` : ""}`));
    }}>
      <div className="flex gap-2">
        <label className="sr-only" htmlFor="q">Search tournaments</label>
        <input id="q" name="q" defaultValue={values.q ?? ""} placeholder="Search by tournament name or code" className={`${sel} flex-1`} />
        <button type="submit" className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 font-semibold text-primary-fg">{pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Search className="size-4" aria-hidden />}Search</button>
      </div>
      <details open={Object.keys(values).some((k) => !["q", "page", "sort"].includes(k))}>
        <summary className="cursor-pointer text-small font-semibold">Filters</summary>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {select("sport", "Sport", sports)}
          {select("event", "Event / category", events)}
          {select("status", "Status", statuses)}
          {select("scope", "Who can take part", scopes)}
          {bodies.length > 0 && select("body", "Governing body (e.g. AIU)", bodies)}
          {select("institution", "Participating institution", institutions)}
          {select("venue", "Venue", venues)}
          <label className="flex flex-col gap-1 text-small font-medium">From<input type="date" name="from" defaultValue={values.from ?? ""} className={sel} /></label>
          <label className="flex flex-col gap-1 text-small font-medium">To<input type="date" name="to" defaultValue={values.to ?? ""} className={sel} /></label>
        </div>
      </details>
      <div className="flex flex-wrap items-center gap-3 text-small">
        <label className="flex items-center gap-2">Sort<select name="sort" defaultValue={values.sort ?? "upcoming"} className="rounded-lg border border-border bg-surface px-2 py-1"><option value="upcoming">Upcoming first</option><option value="updated">Recently updated</option><option value="results">Recent results</option><option value="name">Name</option></select></label>
        <a href={path} className="underline underline-offset-4">Clear all</a>
        <span role="status" aria-live="polite" className="text-muted">{pending ? "Loading tournaments…" : ""}</span>
      </div>
    </form>
  );
}

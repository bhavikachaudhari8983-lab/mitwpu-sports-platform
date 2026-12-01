"use client";

/** Shown if loading tournament pages fails (e.g. the database is unreachable). Nothing private is shown. */
export default function TournamentsError({ reset }: { reset: () => void }) {
  return (
    <div className="mx-auto max-w-xl px-4 py-16 text-center">
      <h1 className="text-2xl font-bold">We couldn&apos;t load this page</h1>
      <p className="mt-2 text-muted">Please try again in a moment. If you&apos;re following a live match, the score shown before may not be current.</p>
      <button type="button" onClick={reset} className="mt-4 rounded-lg bg-primary px-4 py-2 font-semibold text-primary-fg">Try again</button>
    </div>
  );
}

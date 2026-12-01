import Link from "next/link";
import { Info } from "lucide-react";

/** Shown on the athlete sign-in / registration pages when athlete sign-in can't work on this deployment. */
export function AthleteSignInUnavailable({ title }: { title: string }) {
  return (
    <div className="mx-auto max-w-2xl px-4 py-12 sm:px-6">
      <h1 className="text-[clamp(1.75rem,4vw,2.5rem)] text-fg">{title}</h1>
      <div role="note" className="mt-6 flex gap-3 rounded-xl border border-border bg-surface p-5 shadow-card">
        <Info className="mt-0.5 size-5 shrink-0 text-info-fg" aria-hidden />
        <div className="space-y-2">
          <p className="font-semibold">Athlete sign-in isn&apos;t connected on this site yet.</p>
          <p className="text-muted">Athletes sign in with a one-time code sent by SMS or email, and that delivery service hasn&apos;t been connected. Until then, athlete entries, verification and squads are handled by the sports office, organisers and team managers in the staff area.</p>
          <p className="flex flex-wrap gap-x-4 gap-y-1 pt-1 text-small font-semibold">
            <Link href="/tournaments" className="text-primary underline-offset-4 hover:underline">Browse tournaments</Link>
            <Link href="/events" className="text-primary underline-offset-4 hover:underline">Live scores & results</Link>
            <Link href="/staff/login" className="text-primary underline-offset-4 hover:underline">Staff login</Link>
          </p>
        </div>
      </div>
    </div>
  );
}

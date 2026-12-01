import Link from "next/link";
import { ArrowRight, ClipboardList, Compass, ShieldCheck } from "lucide-react";

/** Home-page entry for visitors of the hosted demonstration (shown only when PUBLIC_DEMONSTRATION is on). */
export function ExploreTeaser() {
  const cards = [
    { href: "/tournaments", icon: Compass, title: "Follow a tournament", body: "Schedules, brackets, standings, results and live scores, exactly as students and the public see them." },
    { href: "/explore#staff", icon: ShieldCheck, title: "See the staff side", body: "Organisers, officials, team managers and institutions each get their own workspace. Demo accounts come from the presenter." },
    { href: "/explore/registration", icon: ClipboardList, title: "Athlete registration, step by step", body: "A guided walkthrough of how athletes register and get verified. Nothing is submitted." },
  ];
  return (
    <section aria-labelledby="explore-heading" className="mx-auto max-w-7xl px-4 pt-12 sm:px-6">
      <div className="rounded-2xl border border-border bg-surface p-5 shadow-card sm:p-7">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="eyebrow text-tint-fg">New here?</p>
            <h2 id="explore-heading" className="mt-1 text-[clamp(1.5rem,3vw,2rem)] text-fg">Explore the platform</h2>
            <p className="mt-1 max-w-2xl text-muted">MIT-WPU Sports & Gymkhana runs university tournaments end to end: set-up, registration, verification, squads, fixtures, live scoring and results. This demonstration uses synthetic data.</p>
          </div>
          <Link href="/explore" className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-primary px-4 font-semibold text-primary-fg hover:bg-primary-hover">Guided tour <ArrowRight className="size-4" aria-hidden /></Link>
        </div>
        <ul className="mt-5 grid gap-3 md:grid-cols-3">
          {cards.map((c) => (
            <li key={c.href}>
              <Link href={c.href} className="flex h-full gap-3 rounded-xl border border-border p-4 hover:border-border-strong hover:bg-surface-2">
                <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-tint text-tint-fg"><c.icon className="size-5" aria-hidden /></span>
                <span><span className="block font-semibold text-fg">{c.title}</span><span className="block text-small text-muted">{c.body}</span></span>
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

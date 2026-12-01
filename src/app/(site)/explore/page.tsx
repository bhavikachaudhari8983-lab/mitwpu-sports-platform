import type { Metadata } from "next";
import Link from "next/link";
import { CheckCircle2, CircleSlash, KeyRound, PlayCircle } from "lucide-react";
import { prisma } from "@/lib/prisma";
import { ANONYMOUS_WHERE } from "@/lib/public-portal";
import { PageHero } from "@/components/layout/page-hero";

export const metadata: Metadata = { title: "Explore the platform", description: "A guided tour of MIT-WPU Sports & Gymkhana: tournaments, registration, verification, squads, fixtures, live scoring, results and staff roles." };
export const dynamic = "force-dynamic";

/** Guided tour for visitors (teachers, university staff): what the platform does and where to see each part. */
export default async function ExplorePage() {
  // Real tournaments from the database: the one running now and the one taking registrations.
  const [running, open] = await Promise.all([
    prisma.tournament.findFirst({ where: { AND: [ANONYMOUS_WHERE, { status: { in: ["TOURNAMENT_IN_PROGRESS", "FIXTURES_GENERATED"] } }] }, select: { slug: true, name: true } }),
    prisma.tournament.findFirst({ where: { AND: [ANONYMOUS_WHERE, { status: "REGISTRATION_OPEN" }] }, select: { slug: true, name: true } }),
  ]);
  const t = running ? `/tournaments/${running.slug}` : "/tournaments";
  const tour = [
    { title: "Find a tournament", body: "Search and filter by sport, status, dates or who can take part.", href: "/tournaments" },
    ...(running ? [{ title: `Open “${running.name}”`, body: "The overview shows what is happening now, what is next, and the latest results.", href: t }] : []),
    { title: "Follow the schedule", body: "Day by day, by venue and court, or as one list. Changes after publication are flagged.", href: `${t}/schedule` },
    { title: "Brackets and standings", body: "Knockout brackets with byes, and league tables built from approved results with the event's own tie-breakers.", href: `${t}/fixtures` },
    { title: "Results and medals", body: "Podiums, the medal table and every confirmed result. Certificates can be verified by anyone.", href: `${t}/results` },
    { title: "Sign in as staff", body: "Use a demo account from the presenter to see how organisers, officials and team managers work.", href: "/staff/login" },
  ];
  const modules: Array<{ name: string; does: string; who: string; where: string; state: "working" | "walkthrough" }> = [
    { name: "Tournament management", does: "Set-up wizard, lifecycle from draft to archive with approvals, dates, venues, visibility, history.", who: "Administrators, organisers", where: "Staff → Tournaments → a tournament (Overview, Settings & rules)", state: "working" },
    { name: "Tournament progress guide", does: "Shows the current stage, who is responsible, what is waiting and what blocks the next stage.", who: "Organisers", where: "Staff → a tournament → Overview", state: "working" },
    { name: "Institutions & delegations", does: "Verified institution registry, representatives, invitations, delegations and documents.", who: "Administrators, institution representatives", where: "Staff → Institutions; tournament → Institutions", state: "working" },
    { name: "Athlete registration", does: "Identity, profile, events and documents, with eligibility rules from the tournament's settings.", who: "Athletes", where: "Walkthrough (athlete sign-in isn't connected here)", state: "walkthrough" },
    { name: "Registration review", does: "Review queue, approve / reject / request corrections, full history per entry.", who: "Registration officers", where: "Staff → a tournament → Registrations", state: "working" },
    { name: "Verification & eligibility", does: "One case per athlete built from the published rules: documents, age, institution confirmation, appeals.", who: "Verification officers", where: "Staff → a tournament → Verification; Verification desk", state: "working" },
    { name: "Teams & squads", does: "Squads with versions, captains, replacements and locking; approval by the organiser.", who: "Team managers, organisers", where: "Team manager: Teams & squads; Staff → a tournament → Teams & squads", state: "working" },
    { name: "Draws & fixtures", does: "Formats (league, knockout, groups, Swiss, heats), recorded draws, approval, publication, scheduling on courts.", who: "Organisers", where: "Staff → a tournament → Fixtures & draws", state: "working" },
    { name: "Live scoring", does: "Check-in, team sheets, start, score by phone (works offline and syncs), complete; independent result approval.", who: "Officials, scorers", where: "Staff → My work → Score; Match day", state: "working" },
    { name: "Results & standings", does: "Approved results, standings with tie-breakers, podiums, medal table, certificates with verification codes.", who: "Everyone (public pages)", where: `Public → ${running?.name ?? "a tournament"} → Results / Standings`, state: "working" },
    { name: "Venue operations", does: "Venues and courts, availability, court assignment, a big-screen scoreboard, an offline venue pack.", who: "Administrators, venue coordinators", where: "Staff → Venues & courts; public → Scoreboard", state: "working" },
    { name: "Roles & permissions", does: "Tournament-scoped roles (organiser, registration / verification officer, referee, scorer…); every refusal audited.", who: "Administrators", where: "Staff → Users & roles; a tournament → Settings and staff", state: "working" },
    { name: "Reports & audit", does: "CSV and PDF reports (participants, teams, fixtures, results, medals…) and an audit log that ordinary users can't change.", who: "Administrators, organisers", where: "Staff → a tournament → Overview → Reports; Audit log", state: "working" },
  ];
  const roles = [
    { role: "Platform administrator", sees: "Everything: all tournaments, approvals, users and roles, institutions, rulebooks, settings, the audit log." },
    { role: "Organiser (of one tournament)", sees: "My work, that tournament's workspace: progress guide, registrations, verification, teams, fixtures, public page." },
    { role: "Official / scorer", sees: "Assigned matches, match day, check-in, live scoring on a phone, result submission." },
    { role: "Team manager", sees: "Their own teams: squads, captains, replacements, fixtures. Nothing of other teams." },
    { role: "Institution representative", sees: "Their institution: invitations, delegations, documents, athlete confirmations. Nothing of other institutions." },
    { role: "Medical officer, coach", sees: "Fitness certificates; their own players." },
  ];
  return (
    <>
      <PageHero eyebrow="Guided tour" title="Explore the platform" lead="What MIT-WPU Sports & Gymkhana does, and where to see each part. Everything here runs on the real application; the data is synthetic." mark="TOUR" />
      <div className="mx-auto max-w-6xl space-y-14 px-4 py-10 sm:px-6">
        <section aria-labelledby="tour" className="space-y-4">
          <h2 id="tour" className="text-2xl">A 10-minute tour</h2>
          <ol className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
            {tour.map((s, i) => (
              <li key={s.title}>
                <Link href={s.href} className="flex h-full gap-3 rounded-xl border border-border bg-surface p-4 shadow-card hover:border-border-strong">
                  <span className="grid size-8 shrink-0 place-items-center rounded-full bg-accent font-bold text-accent-fg">{i + 1}</span>
                  <span><span className="block font-semibold">{s.title}</span><span className="block text-small text-muted">{s.body}</span></span>
                </Link>
              </li>
            ))}
          </ol>
        </section>

        <section aria-labelledby="modules" className="space-y-4">
          <h2 id="modules" className="text-2xl">What the platform covers</h2>
          <div className="overflow-x-auto rounded-xl border border-border bg-surface shadow-card">
            <table className="w-full text-left text-small">
              <caption className="sr-only">Modules, what they do, who uses them and where to find them</caption>
              <thead className="bg-surface-2"><tr><th scope="col" className="p-3">Module</th><th scope="col" className="p-3">What it does</th><th scope="col" className="p-3">Used by</th><th scope="col" className="p-3">Where to see it</th></tr></thead>
              <tbody className="divide-y divide-border">
                {modules.map((m) => (
                  <tr key={m.name} className="align-top">
                    <th scope="row" className="p-3 font-semibold">
                      <span className="flex items-start gap-2">{m.state === "working" ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success-fg" aria-label="Working" /> : <PlayCircle className="mt-0.5 size-4 shrink-0 text-info-fg" aria-label="Walkthrough" />}{m.name}</span>
                    </th>
                    <td className="p-3">{m.does}</td>
                    <td className="p-3 text-muted">{m.who}</td>
                    <td className="p-3">{m.state === "walkthrough" ? <Link href="/explore/registration" className="font-semibold text-primary underline-offset-4 hover:underline">{m.where}</Link> : m.where}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section id="staff" aria-labelledby="staff-h" className="grid gap-6 lg:grid-cols-[1.2fr_1fr]">
          <div className="space-y-4">
            <h2 id="staff-h" className="text-2xl">Staff roles</h2>
            <p className="text-muted">Each person sees only what their role allows, and the server checks every page and action. Roles can be limited to one tournament.</p>
            <ul className="divide-y divide-border rounded-xl border border-border bg-surface">
              {roles.map((r) => <li key={r.role} className="p-4"><p className="font-semibold">{r.role}</p><p className="text-small text-muted">{r.sees}</p></li>)}
            </ul>
          </div>
          <div className="space-y-4">
            <h2 className="text-2xl">Signing in as staff</h2>
            <div className="rounded-xl border border-border bg-surface p-5 shadow-card">
              <KeyRound className="size-6 text-tint-fg" aria-hidden />
              <ol className="mt-3 list-decimal space-y-2 pl-5">
                <li>Ask the presenter for a demo account for the role you want to see. Demo accounts are given privately and are never shown on this site.</li>
                <li>Open <Link href="/staff/login" className="font-semibold text-primary underline-offset-4 hover:underline">Staff login</Link> and sign in.</li>
                <li>Start from the home page of that role (Dashboard or My work). The sidebar lists only what the role can open.</li>
              </ol>
              <p className="mt-4 text-small text-muted">Changes you make (approving an entry, scoring a match) are saved to this demonstration&apos;s database and appear on the public pages, like on a real deployment.</p>
            </div>
            <div className="rounded-xl border border-border bg-surface p-5">
              <p className="flex items-center gap-2 font-semibold"><CircleSlash className="size-5 text-muted" aria-hidden />Not connected on this demonstration</p>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-small text-muted">
                <li>Athlete sign-in by SMS or email code (no delivery service) — see the <Link href="/explore/registration" className="underline">registration walkthrough</Link>.</li>
                <li>External identity checks: university records (ERP), DigiLocker, passport verification.</li>
                <li>Email and SMS notifications, and institution self sign-up (it needs email).</li>
              </ul>
            </div>
          </div>
        </section>
        {open && (
          <p className="rounded-xl border border-border bg-tint p-4 text-tint-fg">
            Registration is open for <Link href={`/tournaments/${open.slug}`} className="font-semibold underline">{open.name}</Link>: see how institutions are invited and how the registration box explains who can register.
          </p>
        )}
      </div>
    </>
  );
}

import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/rbac";
import { availableForStudent, myRegistrations } from "@/lib/registration-service";
import { REG_TONE, label, type RegStatus } from "@/lib/registration-workflow";
import { formatIst } from "@/lib/tournaments";
import { Badge } from "@/components/ui/badge";
import { PageHeader } from "@/components/ui/card";
import { StartEntry } from "@/components/registrations/panels";

export const metadata: Metadata = { title: "My registrations" };
export const dynamic = "force-dynamic";

export default async function MyRegistrations() {
  const user = await getSessionUser();
  if (!user || user.role !== "STUDENT") redirect("/status");
  const [avail, mine] = await Promise.all([availableForStudent(user.id), myRegistrations(user.id)]);
  return (
    <div className="mx-auto max-w-5xl space-y-8 px-4 py-8">
      <PageHeader title="My registrations" description="Register for tournament events, follow each registration, answer correction requests and download receipts." />
      {!avail.profileReady && (
        <p className="rounded-lg border border-border p-3">{avail.profileStatus === "REJECTED" ? "Your athlete profile was rejected, so you can't register. Contact the sports office." : <>First <Link href="/register" className="underline underline-offset-4">complete and submit your athlete profile</Link>: your identity and documents are checked once, for every tournament.</>}</p>
      )}
      <section className="space-y-2">
        <h2 className="text-xl font-semibold">Your registrations</h2>
        {mine.length === 0 ? <p className="text-small text-muted">None yet.</p> : (
          <ul className="divide-y divide-border rounded-xl border border-border">
            {mine.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
                <div><Link href={`/registrations/${r.id}`} className="font-semibold underline-offset-4 hover:underline">{r.event.sport.name} · {r.event.name}</Link><p className="text-small text-muted">{r.event.tournament?.name}{r.regNumber ? ` · ${r.regNumber}` : ""}{r.submittedAt ? ` · submitted ${formatIst(r.submittedAt)}` : ""}{r.type === "DELEGATION" ? " · entered by your institution" : ""}</p></div>
                <Badge tone={REG_TONE[r.status as RegStatus] ?? "neutral"}>{label(r.status === "PENDING_VERIFICATION" ? "PENDING_REVIEW" : r.status)}</Badge>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="space-y-4">
        <h2 className="text-xl font-semibold">Tournaments</h2>
        {avail.tournaments.length === 0 && <p className="text-small text-muted">No tournament is taking registrations at the moment.</p>}
        {avail.tournaments.map((t) => (
          <article key={t.id} className="space-y-3 rounded-xl border border-border p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div><h3 className="text-lg font-semibold"><Link href={`/tournaments/${t.slug}`} className="underline-offset-4 hover:underline">{t.name}</Link></h3>
                <p className="text-small text-muted">{t.startDate ?? "Dates to be announced"}{t.endDate ? ` – ${t.endDate}` : ""} · Registration {t.opensAt ? `opens ${formatIst(t.opensAt)}` : ""}{t.closesAt ? ` · closes ${formatIst(t.closesAt)}` : ""}{t.lateUntil ? ` · late registration until ${formatIst(t.lateUntil)}` : ""}</p></div>
              {t.problem ? <Badge tone="neutral">Not open to you now</Badge> : t.late ? <Badge tone="warning">Late registration</Badge> : <Badge tone="success">Open</Badge>}
            </div>
            {t.problem && <p className="text-small">{t.problem}</p>}
            {(t.requirements.length > 0 || t.declarations.length > 0 || t.criteria.length > 0) && (
              <div className="grid gap-2 text-small sm:grid-cols-3">
                {t.criteria.length > 0 && <div><p className="font-semibold">Eligibility (from the tournament’s rules)</p><ul className="ml-4 list-disc">{t.criteria.map((c) => <li key={c.name}>{c.name}{c.ruleSource ? ` — ${c.ruleSource}` : ""}</li>)}</ul></div>}
                {t.requirements.length > 0 && <div><p className="font-semibold">Documents</p><ul className="ml-4 list-disc">{t.requirements.map((r) => <li key={r.name}>{r.name}{r.mandatory ? "" : " (optional)"}</li>)}</ul></div>}
                {t.declarations.length > 0 && <div><p className="font-semibold">Declarations</p><ul className="ml-4 list-disc">{t.declarations.map((r) => <li key={r}>{r}</li>)}</ul></div>}
              </div>
            )}
            <ul className="divide-y divide-border rounded-lg border border-border">
              {t.events.map((e) => (
                <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 p-2">
                  <span>{e.sport} · {e.name} <span className="text-small text-muted">({e.gender.toLowerCase()}{e.ageCategory ? `, ${e.ageCategory}` : ""})</span></span>
                  {e.registration ? <Link href={`/registrations/${e.registration.id}`} className="text-small underline underline-offset-4">{label(e.registration.status)} — open</Link>
                    : e.unavailable ? <span className="text-small text-muted">{e.unavailable}</span>
                      : t.problem || !avail.profileReady ? null : <StartEntry eventId={e.id} />}
                </li>
              ))}
            </ul>
          </article>
        ))}
      </section>
    </div>
  );
}

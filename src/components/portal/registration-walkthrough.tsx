"use client";

import { useState } from "react";
import { ArrowLeft, ArrowRight, Eye, ShieldCheck, UserRound } from "lucide-react";
import { cn } from "@/lib/utils";

type Step = { title: string; athlete: string[]; checks: string[]; staff: string };

// The real registration flow (src/components/register/*, Parts 5–6), described step by step.
const STEPS: Step[] = [
  { title: "Sign in", athlete: ["Enters a mobile number or email (or a university PRN) and receives a one-time code.", "University students can use the university's single sign-on instead, where it is set up."], checks: ["Codes are stored only as hashes, expire, and are rate-limited.", "No passwords for athletes."], staff: "Not visible to staff. (On this demonstration the code delivery isn't connected, which is why this is a walkthrough.)" },
  { title: "Verify identity", athlete: ["MIT-WPU and Indian students: DigiLocker or Aadhaar Offline e-KYC.", "International students: passport (machine-readable zone is read automatically)."], checks: ["Name, date of birth and gender come from the verified source and can't be typed in.", "The same identity can't create a second profile."], staff: "Verification desk and the athlete's profile show the source of each verified field." },
  { title: "Live selfie", athlete: ["Takes a selfie with the phone camera (upload if no camera)."], checks: ["Compared with the identity photo by an official at the desk."], staff: "Verification desk → photo comparison." },
  { title: "Personal & academic details", athlete: ["Address, blood group, emergency contact.", "Course and year are fetched from the university's records where possible."], checks: ["Age category is calculated from the verified date of birth and the tournament's cut-off date."], staff: "Athlete profile; the tournament's eligibility settings decide what is accepted." },
  { title: "Choose events", athlete: ["Picks sports and events. Only events the athlete is eligible for are offered."], checks: ["Gender, age category, weight class and entry limits come from the tournament's published settings (Part 4), never hard-coded."], staff: "Tournament → Settings & rules shows the criteria that applied." },
  { title: "Documents & consents", athlete: ["Uploads the medical fitness certificate and other documents the tournament requires; accepts the declarations."], checks: ["File type and size checked; files are stored privately and only permitted staff can open them."], staff: "Tournament → Registrations → an entry → Documents." },
  { title: "Submit", athlete: ["Reviews everything and submits. A registration number and receipt are issued."], checks: ["A snapshot of what was submitted is kept; later changes need a correction request."], staff: "Tournament → Registrations: the entry appears in the review queue with its full history." },
  { title: "Review & verification", athlete: ["Sees the status change: under review, correction requested, approved or rejected (with a reason)."], checks: ["A verification case is built from the published rules; officials record every decision; appeals are possible."], staff: "Tournament → Verification and the Verification desk (documents, age, height and weight)." },
  { title: "QR Sports ID & matches", athlete: ["Once approved: a QR Sports ID card, their teams, fixtures and results in My account."], checks: ["The QR code is signed; officials scan it at check-in and at the court."], staff: "QR scanner, Match day, team sheets." },
];

/** A guided, clearly labelled walkthrough of athlete registration. Its buttons only move between steps; nothing is submitted. */
export function RegistrationWalkthrough() {
  const [i, setI] = useState(0);
  const s = STEPS[i];
  return (
    <div className="space-y-5">
      <p className="inline-flex items-center gap-2 rounded-full bg-info-bg px-3 py-1 text-small font-semibold text-info-fg"><Eye className="size-4" aria-hidden />Walkthrough — nothing is submitted or saved</p>
      <ol className="flex gap-1 overflow-x-auto pb-1" aria-label="Steps">
        {STEPS.map((x, k) => (
          <li key={x.title}>
            <button type="button" onClick={() => setI(k)} aria-current={k === i ? "step" : undefined} className={cn("flex min-h-10 shrink-0 items-center gap-2 rounded-lg border px-3 text-small whitespace-nowrap", k === i ? "border-primary bg-primary font-semibold text-primary-fg" : k < i ? "border-border bg-surface-2" : "border-border hover:bg-surface-2")}>
              <span className="font-mono">{k + 1}</span>{x.title}
            </button>
          </li>
        ))}
      </ol>
      <section aria-live="polite" aria-labelledby="wt-title" className="rounded-2xl border border-border bg-surface p-5 shadow-card sm:p-7">
        <p className="text-small font-semibold text-muted">Step {i + 1} of {STEPS.length}</p>
        <h2 id="wt-title" className="mt-1 text-2xl">{s.title}</h2>
        <div className="mt-5 grid gap-5 md:grid-cols-3">
          <div><p className="flex items-center gap-2 font-semibold"><UserRound className="size-4 text-tint-fg" aria-hidden />The athlete</p><ul className="mt-2 list-disc space-y-1 pl-5 text-muted">{s.athlete.map((x) => <li key={x}>{x}</li>)}</ul></div>
          <div><p className="flex items-center gap-2 font-semibold"><ShieldCheck className="size-4 text-tint-fg" aria-hidden />What the system checks</p><ul className="mt-2 list-disc space-y-1 pl-5 text-muted">{s.checks.map((x) => <li key={x}>{x}</li>)}</ul></div>
          <div><p className="flex items-center gap-2 font-semibold"><Eye className="size-4 text-tint-fg" aria-hidden />Where staff see it</p><p className="mt-2 text-muted">{s.staff}</p></div>
        </div>
        <div className="mt-6 flex items-center justify-between gap-3 border-t border-border pt-4">
          <button type="button" onClick={() => setI(i - 1)} disabled={i === 0} className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-border-strong px-4 font-semibold disabled:opacity-40"><ArrowLeft className="size-4" aria-hidden />Back</button>
          <button type="button" onClick={() => setI(i + 1)} disabled={i === STEPS.length - 1} className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-primary px-4 font-semibold text-primary-fg disabled:opacity-40">Next<ArrowRight className="size-4" aria-hidden /></button>
        </div>
      </section>
    </div>
  );
}

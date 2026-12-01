import type { Metadata } from "next";
import Link from "next/link";
import { PageHero } from "@/components/layout/page-hero";
import { RegistrationWalkthrough } from "@/components/portal/registration-walkthrough";
import { athleteSignInAvailable } from "@/lib/athlete-access";

export const metadata: Metadata = { title: "Athlete registration walkthrough", description: "How athletes register and get verified on MIT-WPU Sports & Gymkhana, step by step." };

/** Step-by-step walkthrough of athlete registration and verification (no form; nothing is submitted). */
export default function RegistrationWalkthroughPage() {
  const live = athleteSignInAvailable();
  return (
    <>
      <PageHero eyebrow="Guided tour" title="Athlete registration, step by step" lead="How an athlete goes from signing in to holding a verified QR Sports ID, and what the platform checks at each step." mark="STEPS" />
      <div className="mx-auto max-w-5xl space-y-6 px-4 py-10 sm:px-6">
        <p className="text-muted">
          {live
            ? <>Athlete sign-in is available on this site: <Link href="/register" className="font-semibold text-primary underline">start a real registration</Link>.</>
            : <>Athlete sign-in isn&apos;t connected on this demonstration site (it needs an SMS or email service), so registration can&apos;t be completed here. Everything staff do with registrations can be seen with a staff demo account: <Link href="/explore#staff" className="font-semibold text-primary underline">see staff roles</Link>.</>}
        </p>
        <RegistrationWalkthrough />
      </div>
    </>
  );
}

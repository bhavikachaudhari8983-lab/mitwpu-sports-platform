import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ShieldCheck } from "lucide-react";
import { Card, CardBody } from "@/components/ui/card";
import { StaffLoginForm } from "@/components/staff/staff-login-form";
import { staffLandingFor } from "@/lib/staff-home";
import { getSessionUser } from "@/lib/rbac";
import { isDemoMode } from "@/lib/env";
import { SessionNotice } from "@/components/status/session-notice";

export const metadata: Metadata = { title: "Staff login" };

export default async function StaffLoginPage({ searchParams }: { searchParams: Promise<{ callbackUrl?: string; error?: string }> }) {
  const { callbackUrl, error } = await searchParams;
  const user = await getSessionUser();
  if (user && user.role !== "STUDENT") redirect(staffLandingFor(user.role, callbackUrl));
  return (
    <div className="mx-auto max-w-md px-4 py-10 sm:py-16">
      <SessionNotice user={user} wants="STAFF" />
      <div className="mb-6 flex items-center gap-3">
        <span className="grid size-12 place-items-center rounded-xl bg-tint text-tint-fg">
          <ShieldCheck className="size-6" aria-hidden />
        </span>
        <div>
          <h1 className="text-[clamp(1.75rem,4vw,2.25rem)] text-fg">Staff login</h1>
          <p className="text-muted">Admins, officials, medical staff and coaches.</p>
        </div>
      </div>
      <Card>
        <CardBody>
          <StaffLoginForm callbackUrl={callbackUrl} demoAccounts={isDemoMode() ? (await import("@/lib/demo-accounts")).LOCAL_DEMO_ACCOUNTS : []} initialError={error ? "Sign-in failed. Please try again." : undefined} />
        </CardBody>
      </Card>
      <p className="mt-4 text-center text-small"><Link href="/staff/forgot" className="underline underline-offset-4">Forgot your password?</Link></p>
      <p className="mt-2 text-center text-small text-muted">Accounts are created by the sports office. Five wrong passwords in a row lock sign-in for 15 minutes.</p>
    </div>
  );
}

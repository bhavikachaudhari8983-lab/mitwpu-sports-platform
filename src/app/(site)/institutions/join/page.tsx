import type { Metadata } from "next";
import Link from "next/link";
import { Card, CardBody } from "@/components/ui/card";
import { SignupForm } from "@/components/institutions/panels";
import { emailService } from "@/services";

export const metadata: Metadata = { title: "Institution sign-up" };
export const dynamic = "force-dynamic";

export default function JoinPage() {
  return (
    <div className="mx-auto max-w-md px-4 py-10 sm:py-16">
      <h1 className="mb-2 text-[clamp(1.75rem,4vw,2.25rem)] text-fg">For other institutions</h1>
      <p className="mb-6 text-muted">Sports officers and coordinators of other universities and colleges: create an account, then ask to represent your institution. The MIT-WPU sports office checks every request before you can act for your institution.</p>
      <Card><CardBody><SignupForm emailReady={!!emailService()} /></CardBody></Card>
      <p className="mt-4 text-center text-small">Already have an account? <Link href="/staff/login" className="underline">Sign in</Link></p>
    </div>
  );
}

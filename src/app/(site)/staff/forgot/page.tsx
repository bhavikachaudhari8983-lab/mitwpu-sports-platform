import type { Metadata } from "next";
import { Card, CardBody } from "@/components/ui/card";
import { ForgotForm } from "@/components/admin/users-panels";

export const metadata: Metadata = { title: "Forgot password" };

export default function ForgotPage() {
  return (
    <div className="mx-auto max-w-md px-4 py-10 sm:py-16">
      <h1 className="mb-2 text-[clamp(1.75rem,4vw,2.25rem)] text-fg">Forgot your password?</h1>
      <p className="mb-6 text-muted">Enter your staff email. If it belongs to an active account, we send a link that works once for 60 minutes.</p>
      <Card><CardBody><ForgotForm /></CardBody></Card>
    </div>
  );
}

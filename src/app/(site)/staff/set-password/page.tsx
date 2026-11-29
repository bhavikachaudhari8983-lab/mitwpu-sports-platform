import type { Metadata } from "next";
import Link from "next/link";
import { Card, CardBody } from "@/components/ui/card";
import { Alert } from "@/components/ui/badge";
import { inspectToken } from "@/lib/accounts";
import { SetPasswordForm } from "@/components/admin/users-panels";

export const metadata: Metadata = { title: "Set your password", robots: { index: false } };
export const dynamic = "force-dynamic";

export default async function SetPasswordPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token = "" } = await searchParams;
  const info = token.length >= 20 && token.length <= 200 ? await inspectToken(token) : null;
  return (
    <div className="mx-auto max-w-md px-4 py-10 sm:py-16">
      <h1 className="mb-6 text-[clamp(1.75rem,4vw,2.25rem)] text-fg">{info?.purpose === "INVITE" ? "Set up your staff account" : "Set a new password"}</h1>
      <Card><CardBody>
        {info ? (
          <>
            <p className="mb-4 text-small text-muted">{info.name} · {info.email}</p>
            <SetPasswordForm token={token} purpose={info.purpose} />
          </>
        ) : (
          <Alert tone="warning" title="This link doesn't work">It has expired, was already used, or was replaced by a newer link. Ask a platform administrator for a new one, or <Link href="/staff/forgot" className="underline">request a reset link</Link>.</Alert>
        )}
      </CardBody></Card>
    </div>
  );
}

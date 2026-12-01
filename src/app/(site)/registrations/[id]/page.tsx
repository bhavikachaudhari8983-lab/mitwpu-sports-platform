import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { getSessionUser } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { ApiError } from "@/lib/api";
import { applicantDetail } from "@/lib/registration-service";
import { ApplicantView } from "@/components/registrations/applicant-view";

export const metadata: Metadata = { title: "Registration" };
export const dynamic = "force-dynamic";

export default async function RegistrationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await getSessionUser();
  if (!user || user.role !== "STUDENT") redirect(`/status`);
  const st = await prisma.student.findUnique({ where: { id: user.id }, select: { fullName: true, mobile: true } });
  // Someone else's registration (or one that doesn't exist) is "not found": nothing reveals that it exists.
  const d = await applicantDetail("entry", id, { type: "STUDENT", id: user.id, name: st?.fullName ?? st?.mobile ?? "Athlete" }).catch((e) => { if (e instanceof ApiError && (e.status === 404 || e.status === 403)) return null; throw e; });
  if (!d) notFound();
  return <div className="mx-auto max-w-4xl px-4 py-8"><ApplicantView d={d} back={{ href: "/registrations", label: "My registrations" }} /></div>;
}

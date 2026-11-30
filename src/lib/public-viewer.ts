// Who is looking at a public page (for INTERNAL visibility): signed-in staff, or a student of the host university.
import { getSessionUser } from "./rbac";
import { prisma } from "./prisma";

export async function publicViewer(): Promise<{ role: string; isOurUniversity: boolean } | null> {
  const u = await getSessionUser();
  if (!u) return null;
  if (u.role !== "STUDENT") return { role: u.role, isOurUniversity: true };
  const s = await prisma.student.findUnique({ where: { id: u.id }, select: { isOurUniversity: true } });
  return { role: "STUDENT", isOurUniversity: !!s?.isOurUniversity };
}

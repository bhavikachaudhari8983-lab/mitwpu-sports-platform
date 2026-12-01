// In-app notices for staff accounts: organisers and reviewers of a tournament, an institution's representatives, team
// managers. They appear on the account page and the institution portal. No email is sent from here: staff email
// delivery isn't wired to these notices, so nothing claims it was emailed.
import { prisma } from "./prisma";

export type StaffNotice = { kind: string; title: string; body: string; link?: string | null; tournamentId?: string | null; /** one notice per person per key */ dedupeKey?: string | null };

/** Saves one notice per staff member. Never throws: a failed notice must not undo the action that caused it. */
export async function notifyStaff(staffIds: Iterable<string>, n: StaffNotice): Promise<number> {
  let ids = [...new Set([...staffIds].filter(Boolean))];
  if (!ids.length) return 0;
  try {
    if (n.dedupeKey) {
      const had = new Set((await prisma.staffNotification.findMany({ where: { staffId: { in: ids }, dedupeKey: n.dedupeKey }, select: { staffId: true } })).map((r) => r.staffId));
      ids = ids.filter((i) => !had.has(i));
      if (!ids.length) return 0;
    }
    await prisma.staffNotification.createMany({ data: ids.map((staffId) => ({ staffId, kind: n.kind, title: n.title.slice(0, 200), body: n.body.slice(0, 2000), link: n.link ?? null, tournamentId: n.tournamentId ?? null, dedupeKey: n.dedupeKey ?? null })) });
    return ids.length;
  } catch (e) {
    console.error("[notify-staff] could not record notification", e);
    return 0;
  }
}

const REVIEW_ROLES = ["TOURNAMENT_ADMIN", "ORGANIZER", "REGISTRATION_OFFICER"];

/** Staff who review registrations of a tournament (active assignments only). Platform admins see the dashboard anyway. */
export async function reviewersOf(tournamentId: string): Promise<string[]> {
  const now = new Date();
  const rows = await prisma.roleAssignment.findMany({ where: { tournamentId, role: { in: REVIEW_ROLES }, status: "ACTIVE", OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] }, select: { staffId: true } });
  return [...new Set(rows.map((r) => r.staffId))];
}

/** An institution's currently approved representatives (assignment active and representative record approved). */
export async function representativesOf(institutionId: string): Promise<string[]> {
  const now = new Date();
  const rows = await prisma.institutionRepresentative.findMany({ where: { institutionId, status: "APPROVED" }, select: { staffId: true, roleAssignmentId: true } });
  if (!rows.length) return [];
  const active = await prisma.roleAssignment.findMany({ where: { id: { in: rows.map((r) => r.roleAssignmentId).filter((x): x is string => !!x) }, status: "ACTIVE", OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] }, select: { id: true } });
  const ok = new Set(active.map((a) => a.id));
  return rows.filter((r) => r.roleAssignmentId && ok.has(r.roleAssignmentId)).map((r) => r.staffId);
}

export async function staffNotices(staffId: string, take = 20) {
  return prisma.staffNotification.findMany({ where: { staffId }, orderBy: { createdAt: "desc" }, take });
}
export async function markStaffNoticesRead(staffId: string) {
  await prisma.staffNotification.updateMany({ where: { staffId, readAt: null }, data: { readAt: new Date() } });
}

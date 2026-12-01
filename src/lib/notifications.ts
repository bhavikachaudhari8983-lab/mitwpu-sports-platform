// Personal notices to students: always shown in the portal (My account), and emailed when the student has a verified
// email address and email is configured. Sending never blocks or undoes the action that triggered it.
import { prisma } from "./prisma";
import { audit } from "./audit";
import { APP_NAME } from "./constants";
import { emailService } from "@/services";

export type NotificationKind =
  | "REGISTRATION_SUBMITTED" | "REGISTRATION_APPROVED" | "REGISTRATION_REJECTED" | "REGISTRATION_FLAGGED"
  | "ENTRY_STATUS" | "SCHEDULE_CHANGE" | "MATCH_CALL" | "MATCH_UPDATE" | "RESULT" | "CERTIFICATE" | "TOURNAMENT_UPDATE";
type Message = { title: string; body: string; link?: string; matchId?: string | null; tournamentId?: string | null; /** skip if this person already got a notice with this key */ dedupeKey?: string | null };
const mask = (email: string) => email.replace(/^(.).*(@.*)$/, "$1•••$2");

const baseUrl = () => (process.env.PUBLIC_BASE_URL || process.env.NEXTAUTH_URL || "http://localhost:3000").replace(/\/$/, "");
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);

/** Short reference shown to the student from the moment they submit (the QR Sports ID comes only on approval). */
export function registrationReference(studentId: string): string {
  return studentId.slice(-8).toUpperCase();
}

function emailHtml(name: string, m: Message): string {
  const link = m.link ? `${baseUrl()}${m.link}` : `${baseUrl()}/status`;
  const paras = m.body.split("\n").filter(Boolean).map((p) => `<p style="margin:0 0 12px">${esc(p)}</p>`).join("");
  return `<!doctype html><html><body style="margin:0;background:#f8fafc;font-family:Lato,Arial,sans-serif;color:#0b2a57">
<div style="max-width:560px;margin:0 auto;padding:24px">
<p style="margin:0 0 16px;font-weight:900;font-size:18px;color:#11468f">MIT-WPU <span style="font-weight:700;color:#0b2a57">Sports &amp; Gymkhana</span></p>
<div style="background:#fff;border-radius:12px;padding:24px;border-top:4px solid #ffa500">
<h1 style="margin:0 0 12px;font-size:20px">${esc(m.title)}</h1>
<p style="margin:0 0 12px">Hi ${esc(name)},</p>${paras}
<p style="margin:20px 0 0"><a href="${esc(link)}" style="background:#ffa500;color:#0b2a57;text-decoration:none;font-weight:700;padding:10px 18px;border-radius:8px;display:inline-block">Open My account</a></p>
</div>
<p style="margin:16px 0 0;font-size:12px;color:#64748b">You're receiving this because you registered with the ${esc(APP_NAME)}. Sign in at ${esc(baseUrl())}/status.</p>
</div></body></html>`;
}

/** Saves the notice and emails it when possible. Never throws. */
export async function notifyStudent(studentId: string, kind: NotificationKind, m: Message): Promise<void> {
  try {
    const s = await prisma.student.findUnique({ where: { id: studentId }, select: { fullName: true, email: true, emailVerified: true } });
    if (!s) return;
    if (m.dedupeKey && (await prisma.notification.findFirst({ where: { studentId, dedupeKey: m.dedupeKey }, select: { id: true } }))) return;
    const n = await prisma.notification.create({ data: { studentId, kind, title: m.title, body: m.body, link: m.link ?? "/status", matchId: m.matchId ?? null, tournamentId: m.tournamentId ?? null, dedupeKey: m.dedupeKey ?? null } });
    // In-portal delivery happens by storing it: the student sees it in My account.
    await prisma.notificationDelivery.create({ data: { notificationId: n.id, channel: "IN_APP", status: "SENT", attempts: 1, lastAttemptAt: new Date() } });
    // SMS / WhatsApp: no provider is connected, so they are recorded as NOT_CONFIGURED (never as sent).
    await prisma.notificationDelivery.create({ data: { notificationId: n.id, channel: "SMS", status: "NOT_CONFIGURED" } });
    if (!s.email || !s.emailVerified) return; // shown in the portal only
    const svc = emailService();
    if (!svc) {
      await prisma.notification.update({ where: { id: n.id }, data: { emailStatus: "NOT_CONFIGURED" } });
      await prisma.notificationDelivery.create({ data: { notificationId: n.id, channel: "EMAIL", recipient: mask(s.email), status: "NOT_CONFIGURED" } });
      return;
    }
    const delivery = await prisma.notificationDelivery.create({ data: { notificationId: n.id, channel: "EMAIL", recipient: mask(s.email), status: "PENDING" } });
    const name = s.fullName ?? "athlete";
    try {
      const status = await svc.send({ to: s.email, subject: `${m.title} · ${APP_NAME}`, text: `Hi ${name},\n\n${m.body}\n\n${baseUrl()}${m.link ?? "/status"}`, html: emailHtml(name, m) });
      await prisma.notification.update({ where: { id: n.id }, data: { emailStatus: status } });
      // DEMO mode doesn't send anything, so it is recorded as such, not as SENT.
      await prisma.notificationDelivery.update({ where: { id: delivery.id }, data: { status: status === "SENT" ? "SENT" : status === "DEMO" ? "NOT_CONFIGURED" : "FAILED", attempts: 1, lastAttemptAt: new Date(), error: status === "DEMO" ? "Demo mode: email not sent" : null } });
      await audit({ actor: { type: "SYSTEM" }, action: "NOTIFICATION_SENT", studentId, summary: `Email ${status === "DEMO" ? "(demo, not sent)" : "sent"}: ${m.title}` });
    } catch (e) {
      const error = (e instanceof Error ? e.message : String(e)).slice(0, 200);
      await prisma.notification.update({ where: { id: n.id }, data: { emailStatus: "FAILED", emailError: error } });
      await prisma.notificationDelivery.update({ where: { id: delivery.id }, data: { status: "FAILED", attempts: 1, lastAttemptAt: new Date(), error } });
      await audit({ actor: { type: "SYSTEM" }, action: "NOTIFICATION_SENT", studentId, summary: `Email FAILED: ${m.title} (${error})` });
    }
  } catch (e) {
    console.error("[notify] could not record notification", e);
  }
}

// ---------- the messages, in plain words ----------
export const messages = {
  submitted: (studentId: string): Message => ({
    title: "Registration received",
    body: `Thank you. Your registration has been submitted.\nYour registration reference is ${registrationReference(studentId)}.\nNext: visit the verification desk with your original ID, where an official records your height and weight. We'll let you know as soon as you're approved.`,
  }),
  submittedFlagged: (studentId: string, reason: string): Message => ({
    title: "Registration received: a detail needs checking",
    body: `Your registration has been submitted (reference ${registrationReference(studentId)}), but some details don't match our records, so the sports office will review it.\n${reason}\nYou don't need to register again. Contact the sports office if you have any questions.`,
  }),
  approved: (sportsId: string): Message => ({
    title: "You're approved",
    body: `Your registration has been approved. Your QR Sports ID is ${sportsId}.\nOpen My account to download your ID card. Show it at venues for check-in.`,
  }),
  rejected: (reason: string): Message => ({
    title: "Registration not approved",
    body: `Your registration was not approved.\nReason: ${reason}\nIf you think this is a mistake, contact the sports office.`,
  }),
  flagged: (reason: string): Message => ({
    title: "Your registration needs attention",
    body: `The sports office has put your registration on hold for a check.\nReason: ${reason}\nOpen My account to see what to do next.`,
  }),
};

/** Every athlete affected by a match: individual sides and every member of each team. */
export async function athletesOfMatch(matchId: string): Promise<string[]> {
  const m = await prisma.match.findUnique({ where: { id: matchId }, select: { homeStudentId: true, awayStudentId: true, homeTeam: { select: { members: { select: { studentId: true } } } }, awayTeam: { select: { members: { select: { studentId: true } } } } } });
  if (!m) return [];
  return [...new Set([m.homeStudentId, m.awayStudentId, ...(m.homeTeam?.members ?? []).map((x) => x.studentId), ...(m.awayTeam?.members ?? []).map((x) => x.studentId)].filter((x): x is string => !!x))];
}

/** Notifies everyone in a match (schedule change, postponement, match call, result). Returns how many were notified. */
export async function notifyMatch(matchId: string, kind: NotificationKind, m: Message): Promise<number> {
  const ids = await athletesOfMatch(matchId);
  const match = await prisma.match.findUnique({ where: { id: matchId }, select: { event: { select: { tournamentId: true } } } });
  for (const id of ids) await notifyStudent(id, kind, { ...m, matchId, tournamentId: match?.event.tournamentId ?? null });
  return ids.length;
}

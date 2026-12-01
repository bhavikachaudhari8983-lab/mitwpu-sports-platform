// Tamper-evident certificates. Everything printed is frozen at issue time and signed with an HMAC,
// so /verify/<code> can prove a certificate is genuine and unchanged — and say so when it was revoked.
import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import QRCode from "qrcode";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { embedBrandFonts } from "./pdf-fonts";
import type { Certificate } from "@prisma/client";
import { prisma } from "./prisma";
import { audit, type Actor } from "./audit";
import { ApiError } from "./api";
import { getSettings } from "./settings";
import { institutionOf } from "./competition";
import { APP_NAME, CERT_LABEL, MEDAL_FOR_POSITION, type CertKind } from "./constants";
import { formatDob } from "./utils";
import { fromLegacyStatus } from "./tournament-lifecycle";

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function secret(): string {
  const s = process.env.QR_SIGNING_SECRET;
  if (!s) throw new Error("QR_SIGNING_SECRET is not set");
  return s;
}

type Signed = Pick<Certificate, "code" | "recipient" | "institution" | "title" | "kind" | "division" | "issuedAt">;
function signatureOf(c: Signed): string {
  const payload = ["CERT1", c.code, c.recipient, c.institution, c.title, c.kind, c.division ?? "", c.issuedAt.toISOString()].join("|");
  return createHmac("sha256", secret()).update(payload).digest("base64url").slice(0, 32);
}

export function certificateUrl(code: string): string {
  const base = (process.env.PUBLIC_BASE_URL || process.env.NEXTAUTH_URL || "http://localhost:3000").replace(/\/$/, "");
  return `${base}/verify/${code}`;
}

async function newCode(): Promise<string> {
  const yy = new Date().getFullYear().toString().slice(-2);
  for (let i = 0; i < 10; i++) {
    let c = "";
    for (let j = 0; j < 6; j++) c += ALPHABET[randomInt(ALPHABET.length)];
    const code = `CERT-${yy}-${c}`;
    if (!(await prisma.certificate.findUnique({ where: { code }, select: { id: true } }))) return code;
  }
  throw new Error("Could not allocate a certificate code");
}

/**
 * Issues certificates for a finalised event: participation for every approved athlete who took part,
 * and a medal certificate for every podium athlete (each member of a podium team). Existing ones are kept.
 */
export async function issueForEvent(eventId: string, actor: Actor & { type: "STAFF" }, ip: string | null) {
  const ev = await prisma.event.findUnique({ where: { id: eventId }, include: { sport: true, tournament: true } });
  if (!ev) throw new ApiError(404, "Event not found");
  if (!ev.resultsFinal) throw new ApiError(409, "Finalise the results first, so medal certificates are correct.");
  // Winner certificates only once the tournament's results are verified (lifecycle stage), not just this event's podium.
  const stage = ev.tournament ? fromLegacyStatus(ev.tournament.status, ev.tournament.registrationClosesAt) : null;
  const medalsAllowed = !stage || ["RESULTS_VERIFIED", "CERTIFICATES_ISSUED", "ARCHIVED"].includes(stage);
  const settings = await getSettings();
  const student = { select: { id: true, fullName: true, universityName: true, status: true, school: { select: { name: true } } } } as const;
  const [regs, placings] = await Promise.all([
    // Withdrawn, rejected, disqualified or waitlisted entries get no participation certificate.
    prisma.registration.findMany({ where: { eventId, student: { status: "APPROVED" }, status: { notIn: ["WITHDRAWN", "REJECTED", "DISQUALIFIED", "CANCELLED", "WAITLISTED", "DRAFT", "STARTED", "WAITLISTED", "INCOMPLETE"] } }, include: { weightCategory: true, student } }),
    prisma.placing.findMany({ where: { eventId, position: { lte: 3 } }, include: { student, team: { include: { members: { include: { student } } } } } }),
  ]);
  const wanted: Array<{ s: { id: string; fullName: string | null; universityName: string | null; school: { name: string } | null }; kind: CertKind; division: string | null }> = [];
  for (const r of regs) wanted.push({ s: r.student, kind: "PARTICIPATION", division: ev.sport.isWeightCategory ? r.weightCategory?.name ?? null : null });
  for (const p of medalsAllowed ? placings : []) {
    const kind = MEDAL_FOR_POSITION[p.position];
    if (p.student) wanted.push({ s: p.student, kind, division: p.division });
    for (const m of p.team?.members ?? []) if (m.student.status === "APPROVED") wanted.push({ s: m.student, kind, division: p.division });
  }

  let issued = 0;
  for (const w of wanted) {
    const exists = await prisma.certificate.findFirst({ where: { studentId: w.s.id, eventId, kind: w.kind, division: w.division }, select: { id: true } });
    if (exists) continue;
    const base = {
      code: await newCode(),
      recipient: w.s.fullName ?? "—",
      institution: institutionOf(w.s),
      title: `${ev.sport.name} · ${ev.name}${w.division ? ` · ${w.division}` : ""} — ${ev.tournament?.name ?? settings.meetName}`,
      kind: w.kind,
      division: w.division,
      issuedAt: new Date(Math.floor(Date.now() / 1000) * 1000),
    };
    await prisma.certificate.create({ data: { ...base, studentId: w.s.id, eventId, issuedById: actor.id, signature: signatureOf(base) } });
    issued++;
  }
  await audit({ actor, action: "CERTIFICATE_ISSUED", entityType: "Event", entityId: eventId, summary: `${issued} certificate${issued === 1 ? "" : "s"} issued for ${ev.sport.name} · ${ev.name}${medalsAllowed ? "" : " (participation only: medal certificates wait until the tournament's results are verified)"}`, ip });
  return issued;
}

/**
 * Certificate for someone who isn't a placed athlete: an official, referee, volunteer or organiser (by staff account or
 * a volunteer's name), or an individual award to an athlete (e.g. "Best Player"). Awards wait for verified results.
 */
export async function issuePersonCertificate(
  input: { eventId: string; kind: "AWARD" | "OFFICIAL" | "REFEREE" | "VOLUNTEER" | "ORGANISER"; staffId?: string | null; volunteerName?: string | null; studentId?: string | null; institution?: string | null; awardName?: string | null },
  actor: Actor & { type: "STAFF" },
  ip: string | null,
) {
  const ev = await prisma.event.findUnique({ where: { id: input.eventId }, include: { sport: true, tournament: true } });
  if (!ev) throw new ApiError(404, "Event not found");
  const settings = await getSettings();
  let recipient = "", institution = input.institution?.trim() || settings.meetName, recipientRef: string | null = null, studentId: string | null = null;
  if (input.kind === "AWARD") {
    if (!input.studentId || !input.awardName?.trim()) throw new ApiError(400, "Choose the athlete and name the award.", { awardName: "Required" });
    const stage = ev.tournament ? fromLegacyStatus(ev.tournament.status, ev.tournament.registrationClosesAt) : null;
    if (!ev.resultsFinal || (stage && !["RESULTS_VERIFIED", "CERTIFICATES_ISSUED", "ARCHIVED"].includes(stage))) throw new ApiError(409, "Award certificates are issued only after results are verified.");
    const s = await prisma.student.findUnique({ where: { id: input.studentId }, select: { id: true, fullName: true, status: true, universityName: true, school: { select: { name: true } } } });
    if (!s || s.status !== "APPROVED") throw new ApiError(409, "Awards go to approved athletes only.");
    recipient = s.fullName ?? "—"; institution = institutionOf(s); studentId = s.id;
  } else if (input.staffId) {
    const st = await prisma.staffUser.findUnique({ where: { id: input.staffId } });
    if (!st) throw new ApiError(404, "Staff member not found");
    recipient = st.name; recipientRef = st.id; institution = input.institution?.trim() || st.institution || "MIT World Peace University";
  } else if (input.volunteerName?.trim()) {
    recipient = input.volunteerName.trim().slice(0, 80); recipientRef = `volunteer:${recipient}`;
  } else throw new ApiError(400, "Choose a staff member or enter the volunteer's name.");
  const what = input.kind === "AWARD" ? `${input.awardName!.trim()} — ` : "";
  const base = {
    code: await newCode(), recipient, institution,
    title: `${what}${ev.sport.name} · ${ev.name} — ${ev.tournament?.name ?? settings.meetName}`,
    kind: input.kind, division: null, issuedAt: new Date(Math.floor(Date.now() / 1000) * 1000),
  };
  const dup = await prisma.certificate.findFirst({ where: { eventId: ev.id, kind: input.kind, recipient, revokedAt: null, title: base.title } });
  if (dup) throw new ApiError(409, `A valid certificate already exists (${dup.code}). Reissue it instead.`);
  const c = await prisma.certificate.create({ data: { ...base, studentId, recipientRef, awardName: input.awardName?.trim() || null, eventId: ev.id, issuedById: actor.id, signature: signatureOf(base) } });
  await audit({ actor, action: "CERTIFICATE_ISSUED", studentId, entityType: "Certificate", entityId: c.id, summary: `${CERT_LABEL[input.kind]} (${input.kind.toLowerCase()}) issued to ${recipient}: ${base.title}`, ip });
  return c;
}

/** Revokes a certificate (if still valid) and issues a corrected copy with a new code that points back to it. */
export async function reissueCertificate(code: string, reason: string, changes: { recipient?: string | null; institution?: string | null }, actor: Actor & { type: "STAFF" }, ip: string | null) {
  const old = await prisma.certificate.findUnique({ where: { code } });
  if (!old) throw new ApiError(404, "Certificate not found");
  if (reason.trim().length < 5) throw new ApiError(400, "Give a reason for reissuing.", { reason: "Required" });
  if (!old.revokedAt) await revokeCertificate(code, `Reissued: ${reason.trim()}`, actor, ip);
  const base = {
    code: await newCode(), recipient: changes.recipient?.trim() || old.recipient, institution: changes.institution?.trim() || old.institution,
    title: old.title, kind: old.kind, division: old.division, issuedAt: new Date(Math.floor(Date.now() / 1000) * 1000),
  };
  const c = await prisma.certificate.create({
    data: { ...base, studentId: old.studentId, recipientRef: old.recipientRef, awardName: old.awardName, eventId: old.eventId, issuedById: actor.id, signature: signatureOf(base), reissuedFromId: old.id },
  });
  await audit({ actor, action: "CERTIFICATE_ISSUED", studentId: old.studentId, entityType: "Certificate", entityId: c.id, summary: `Certificate ${old.code} reissued as ${c.code}: ${reason.trim()}`, before: { recipient: old.recipient, institution: old.institution }, after: { recipient: base.recipient, institution: base.institution }, reason, ip });
  return c;
}

export async function revokeCertificate(code: string, reason: string, actor: Actor, ip: string | null) {
  const c = await prisma.certificate.findUnique({ where: { code } });
  if (!c) throw new ApiError(404, "Certificate not found");
  if (c.revokedAt) throw new ApiError(409, "Already revoked.");
  await prisma.certificate.update({ where: { code }, data: { revokedAt: new Date(), revokeReason: reason } });
  await audit({ actor, action: "CERTIFICATE_REVOKED", studentId: c.studentId, entityType: "Certificate", entityId: c.id, summary: `Certificate ${code} revoked: ${reason}`, ip });
}

export type Verification =
  | { state: "VALID"; cert: Certificate }
  | { state: "REVOKED"; cert: Certificate }
  | { state: "TAMPERED"; cert: Certificate }
  | { state: "NOT_FOUND" };

/** Public check. Every lookup is logged (without the visitor's identity beyond IP). */
export async function verifyCertificate(code: string, ip: string | null): Promise<Verification> {
  const c = await prisma.certificate.findUnique({ where: { code: code.trim().toUpperCase() } });
  const result: Verification = !c
    ? { state: "NOT_FOUND" }
    : (() => {
        const expected = Buffer.from(signatureOf(c));
        const given = Buffer.from(c.signature);
        const intact = expected.length === given.length && timingSafeEqual(expected, given);
        return !intact ? { state: "TAMPERED", cert: c } : c.revokedAt ? { state: "REVOKED", cert: c } : { state: "VALID", cert: c };
      })();
  await audit({ actor: { type: "SYSTEM" }, action: "CERTIFICATE_VERIFIED", studentId: c?.studentId ?? null, entityType: "Certificate", entityId: c?.id, summary: `Certificate ${code.slice(0, 20)} checked: ${result.state}`, ip });
  return result;
}

const KIND_COLOUR: Record<CertKind, [number, number, number]> = {
  PARTICIPATION: [0.067, 0.275, 0.561], // MIT-WPU Navy Blue #11468F
  GOLD: [0.78, 0.6, 0.1],
  SILVER: [0.55, 0.58, 0.62],
  BRONZE: [0.66, 0.4, 0.2],
  AWARD: [0.78, 0.4, 0.0],
  OFFICIAL: [0.067, 0.275, 0.561],
  REFEREE: [0.067, 0.275, 0.561],
  VOLUNTEER: [0.18, 0.49, 0.2],
  ORGANISER: [0.067, 0.275, 0.561],
};
const VERB: Record<CertKind, string> = {
  PARTICIPATION: "took part in", GOLD: "won the gold medal in", SILVER: "won the silver medal in", BRONZE: "won the bronze medal in",
  AWARD: "received the award", OFFICIAL: "served as an official at", REFEREE: "refereed at", VOLUNTEER: "volunteered at", ORGANISER: "served on the organising team of",
};

/** A4 landscape PDF with a QR code that opens the public verification page. */
export async function renderCertificatePdf(c: Certificate): Promise<Uint8Array> {
  const W = 842, H = 595;
  const doc = await PDFDocument.create();
  doc.setTitle(`${CERT_LABEL[c.kind as CertKind] ?? c.kind} — ${c.recipient}`);
  doc.setAuthor(APP_NAME);
  const page = doc.addPage([W, H]);
  const lato = await embedBrandFonts(doc);
  const bold = lato.bold;
  const font = lato.regular;
  const mono = await doc.embedFont(StandardFonts.Courier);
  const navy = rgb(0.043, 0.165, 0.341); // #0B2A57, deep MIT-WPU navy
  const muted = rgb(0.35, 0.39, 0.47);
  const [r, g, b] = KIND_COLOUR[c.kind as CertKind] ?? KIND_COLOUR.PARTICIPATION;
  const accent = rgb(r, g, b);
  const clean = (t: string) => t.replace(/[−–—]/g, "-").replace(/[^\x20-\x7E·]/g, "");
  const centre = (t: string, y: number, size: number, f = font, color = navy) => {
    const s = clean(t);
    page.drawText(s, { x: (W - f.widthOfTextAtSize(s, size)) / 2, y, size, font: f, color });
  };

  page.drawRectangle({ x: 0, y: 0, width: W, height: H, color: rgb(1, 0.985, 0.965) });
  page.drawRectangle({ x: 24, y: 24, width: W - 48, height: H - 48, borderColor: accent, borderWidth: 3 });
  page.drawRectangle({ x: 34, y: 34, width: W - 68, height: H - 68, borderColor: navy, borderWidth: 0.6 });
  // MIT-WPU master logo (Brand Book 2026: the master version for official, outward-facing documents).
  const logoBytes = await readFile(join(process.cwd(), "public/brand/mitwpu-logo-master.png")).catch(() => null);
  if (logoBytes) {
    const logo = await doc.embedPng(logoBytes);
    const lw = 250, lh = (lw * logo.height) / logo.width;
    page.drawImage(logo, { x: (W - lw) / 2, y: H - 62 - lh, width: lw, height: lh });
  }
  centre("SPORTS & GYMKHANA", H - 152, 13, lato.black, rgb(0.067, 0.275, 0.561));
  page.drawRectangle({ x: W / 2 - 40, y: H - 162, width: 80, height: 2.5, color: rgb(1, 0.647, 0) });
  centre(CERT_LABEL[c.kind as CertKind] ?? c.kind, H - 205, 34, lato.black, accent);
  centre("This certifies that", H - 245, 13, font, muted);
  centre(c.recipient, H - 290, 30, bold);
  centre(c.institution, H - 318, 13, font, muted);
  centre(VERB[c.kind as CertKind] ?? "took part in", H - 352, 13, font, muted);
  const title = clean(c.title);
  const [line1, line2] = title.length > 70 ? [title.slice(0, title.lastIndexOf(" ", 70)), title.slice(title.lastIndexOf(" ", 70) + 1)] : [title, ""];
  centre(line1, H - 380, 15, bold);
  if (line2) centre(line2, H - 400, 15, bold);
  page.drawText(`Issued ${formatDob(c.issuedAt.toISOString().slice(0, 10))}`, { x: 70, y: 92, size: 11, font, color: muted });
  page.drawText(c.code, { x: 70, y: 74, size: 12, font: mono, color: navy });
  page.drawText("Scan the QR code or visit the link to verify this certificate.", { x: 70, y: 58, size: 8, font, color: muted });
  page.drawText(clean(certificateUrl(c.code)), { x: 70, y: 46, size: 8, font: mono, color: muted });

  const qr = await doc.embedPng(Buffer.from((await QRCode.toDataURL(certificateUrl(c.code), { margin: 1, width: 300, errorCorrectionLevel: "M" })).split(",")[1], "base64"));
  page.drawImage(qr, { x: W - 70 - 96, y: 46, width: 96, height: 96 });
  return doc.save();
}

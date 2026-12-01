// Registration receipt (Part 5): a PDF made from the saved registration at the moment it is downloaded. It states the
// current status as it is — a submitted registration's receipt says plainly that it is NOT an approval. Only what the
// receipt needs is printed (no date of birth, contact details or documents).
// (Relative imports only.)
import { PDFDocument, rgb, type PDFFont } from "pdf-lib";
import { prisma } from "./prisma";
import { ApiError } from "./api";
import { embedBrandFonts } from "./pdf-fonts";
import { DRAFTS, canSee, label, loadSubject, subjectKey, type Kind, type Viewer } from "./registration-workflow";

const NAVY = rgb(0.043, 0.165, 0.341), BLUE = rgb(0.067, 0.275, 0.561), MUTED = rgb(0.39, 0.45, 0.55), ORANGE = rgb(1, 0.647, 0);
const fmt = (d: Date | null) => (d ? d.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }) + " IST" : "—");

/** Characters the font can't draw are replaced, so a name in another script never breaks the receipt. */
function safe(font: PDFFont, text: string): string {
  let out = "";
  for (const ch of text) {
    try { font.encodeText(ch); out += ch; } catch { out += "?"; }
  }
  return out;
}

export async function registrationReceipt(kind: Kind, id: string, v: Viewer) {
  const s = await loadSubject(kind, id);
  if (!(await canSee(s, v))) throw new ApiError(404, "Registration not found.");
  if (DRAFTS.includes(s.status)) throw new ApiError(409, "A receipt is available once the registration is submitted.");
  const approvedAt = s.status === "APPROVED" ? (await prisma.registrationHistory.findFirst({ where: { ...subjectKey(s), toStatus: "APPROVED" }, orderBy: { createdAt: "desc" } }))?.createdAt ?? null : null;
  const doc = await PDFDocument.create();
  doc.setTitle(`Registration ${s.regNumber ?? s.id}`);
  doc.setProducer("MIT-WPU Sports & Gymkhana");
  const page = doc.addPage([595, 842]);
  const f = await embedBrandFonts(doc);
  let y = 780;
  const text = (t: string, x: number, size: number, font: PDFFont, color = NAVY) => page.drawText(safe(font, t), { x, y, size, font, color });
  page.drawRectangle({ x: 0, y: 812, width: 595, height: 30, color: ORANGE });
  text("MIT-WPU Sports & Gymkhana", 48, 18, f.black, BLUE); y -= 26;
  text("Registration receipt", 48, 14, f.bold); y -= 40;
  const rows: Array<[string, string]> = [
    ["Reference", s.regNumber ?? "—"],
    ["Tournament", s.event.tournament?.name ?? "—"],
    [s.kind === "team" ? "Team" : "Athlete", s.name],
    ["Institution", s.institution?.officialName ?? (s.kind === "entry" ? s.student?.universityName ?? "—" : "—")],
    ["Sport · event", `${s.event.sport.name} · ${s.event.name}`],
    ["Registered by", s.type === "DELEGATION" ? "The institution (delegation)" : s.kind === "team" ? "Team registration" : "The athlete"],
    ["Submitted", fmt(s.submittedAt)],
    ["Current status", label(s.status)],
    ...(approvedAt ? [["Approved on", fmt(approvedAt)] as [string, string]] : []),
    ...(s.kind === "team" ? [["Players", String(s.members.length)] as [string, string]] : []),
  ];
  for (const [k, val] of rows) {
    text(k, 48, 10, f.regular, MUTED);
    text(val.slice(0, 90), 190, 11, k === "Current status" ? f.bold : f.regular);
    y -= 22;
  }
  y -= 16;
  const statement = s.status === "APPROVED"
    ? "This registration has been approved by the tournament organisers."
    : s.status === "WAITLISTED" ? "This registration is on the waitlist. It is NOT an approval: a place may or may not become available."
    : ["REJECTED", "WITHDRAWN", "CANCELLED", "DISQUALIFIED"].includes(s.status) ? `This registration is ${label(s.status).toLowerCase()}. It does not entitle anyone to take part.`
    : "This confirms that the registration was submitted. It is NOT an approval: the registration is still being reviewed.";
  page.drawRectangle({ x: 40, y: y - 10, width: 515, height: 34, color: rgb(0.96, 0.97, 0.99), borderColor: rgb(0.85, 0.88, 0.93), borderWidth: 1 });
  y += 2;
  text(statement, 50, 10, f.bold);
  y -= 50;
  text(`Generated ${fmt(new Date())} from the registration as it is saved now. Check the current status at My registrations.`, 48, 8, f.regular, MUTED);
  return { pdf: await doc.save(), filename: `registration-${s.regNumber ?? s.id}.pdf` };
}

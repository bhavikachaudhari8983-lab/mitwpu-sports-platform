// Per-tournament reports: CSV for every record type, and PDF for the printable ones (fixtures, results, standings,
// medal table). Personal contact data is masked; nothing here exports documents, Aadhaar digits or medical data.
// (Relative imports only.)
import { PDFDocument, rgb } from "pdf-lib";
import { prisma } from "./prisma";
import { listAssignments } from "./role-assignments";
import { ApiError } from "./api";
import { embedBrandFonts } from "./pdf-fonts";
import { formatIst } from "./tournaments";
import { matchesFor, sideOf, standings } from "./competition";
import { isPublishable } from "./result-status";
import { maskEmail, maskPhone } from "./utils";

export const REPORTS = ["participants", "teams", "entries", "verification", "attendance", "fixtures", "results", "standings", "medals", "certificates", "staff", "schedule-changes", "audit", "notifications"] as const;
export type ReportKind = (typeof REPORTS)[number];
export const PDF_REPORTS: readonly ReportKind[] = ["fixtures", "results", "standings", "medals"];

export function csvCell(v: unknown): string {
  let s = v === null || v === undefined ? "" : v instanceof Date ? v.toISOString() : String(v);
  if (/^[=@\t\r]/.test(s) || /^[+-](?!\d)/.test(s)) s = `'${s}`; // spreadsheet formula injection
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
const csv = (rows: unknown[][]) => "﻿" + rows.map((r) => r.map(csvCell).join(",")).join("\r\n");

/** Rows (header first) for one report of one tournament. */
export async function reportRows(tournamentId: string, kind: ReportKind): Promise<unknown[][]> {
  const t = await prisma.tournament.findUnique({ where: { id: tournamentId } });
  if (!t) throw new ApiError(404, "Tournament not found");
  const inT = { event: { tournamentId } };
  switch (kind) {
    case "participants":
    case "entries": {
      const regs = await prisma.registration.findMany({ where: inT, include: { event: { include: { sport: true } }, weightCategory: true, student: true }, orderBy: [{ event: { name: "asc" } }, { createdAt: "asc" }] });
      return [["Reg number", "Sports ID", "Name", "Institution", "Gender", "Sport", "Event", "Weight class", "Entry status", "Reason", "Fee paid", "Seed", "Profile status", "Mobile", "Email"],
        ...regs.map((r) => [r.regNumber, r.student.sportsId, r.student.fullName, r.student.universityName, r.student.gender, r.event.sport.name, r.event.name, r.weightCategory?.name, r.status, r.statusReason, r.feePaid ? "yes" : "no", r.seed, r.student.status, r.student.mobile && maskPhone(r.student.mobile), r.student.email && maskEmail(r.student.email)])];
    }
    case "teams": {
      const teams = await prisma.team.findMany({ where: inT, include: { event: { include: { sport: true } }, members: { include: { student: true } }, manager: { select: { name: true } } } });
      return [["Team number", "Team", "Institution", "Sport", "Event", "Status", "Locked", "Manager", "Coach", "Captain", "Players"],
        ...teams.map((x) => [x.regNumber, x.name, x.collegeName, x.event.sport.name, x.event.name, x.status, x.lockedAt ? "yes" : "no", x.manager?.name, x.coachName, x.members.find((m) => m.studentId === x.captainId)?.student.fullName, x.members.map((m) => `${m.student.fullName} (${m.student.sportsId ?? "-"})`).join("; ")])];
    }
    case "verification": {
      const studentIds = (await prisma.registration.findMany({ where: inT, select: { studentId: true }, distinct: ["studentId"] })).map((r) => r.studentId);
      const rows = await prisma.verificationDecision.findMany({ where: { studentId: { in: studentIds } }, orderBy: { createdAt: "asc" } });
      const names = new Map((await prisma.student.findMany({ where: { id: { in: studentIds } }, select: { id: true, fullName: true, sportsId: true } })).map((s) => [s.id, s]));
      return [["When", "Athlete", "Sports ID", "Check", "Decision", "Notes", "By"], ...rows.map((r) => [r.createdAt, names.get(r.studentId)?.fullName, names.get(r.studentId)?.sportsId, r.item, r.status, r.notes, r.actorName])];
    }
    case "attendance": {
      const rows = await prisma.attendance.findMany({ where: { tournamentId }, include: { match: { include: { event: true } } }, orderBy: { createdAt: "asc" } });
      return [["When", "Event", "Match", "Who (type)", "Who (id)", "Status", "Method", "Eligibility re-checked", "Notes", "Checked by"], ...rows.map((r) => [r.createdAt, r.match?.event.name, r.match?.roundLabel, r.subjectType, r.subjectId, r.status, r.method, r.eligibilityRechecked ? "yes" : "no", r.notes, r.checkedByName])];
    }
    case "fixtures":
    case "results": {
      const events = await prisma.event.findMany({ where: { tournamentId }, include: { sport: true }, orderBy: { name: "asc" } });
      const out: unknown[][] = [["Match no.", "Sport", "Event", "Group", "Round", "Date and time", "Court", "Home", "Away", "Status", "Score", "Tiebreak", "Winner", "Result status", "Published"]];
      for (const e of events) for (const m of await matchesFor(e.id)) {
        if (m.bye) continue;
        const h = sideOf(m, "HOME"), a = sideOf(m, "AWAY");
        const showScore = isPublishable(m.resultStatus) && m.homeScore != null;
        if (kind === "results" && m.status !== "COMPLETED" && m.status !== "WALKOVER") continue;
        out.push([m.matchNumber, e.sport.name, e.name, m.group, m.roundLabel, m.scheduledAt ? formatIst(m.scheduledAt) : "", m.court ? `${m.court.venue.name} · ${m.court.name}` : m.venue, h?.name, a?.name, m.status, showScore ? `${m.homeScore}-${m.awayScore}` : "", m.homeTiebreak != null ? `${m.homeTiebreak}-${m.awayTiebreak}` : "", showScore ? m.winner : "", m.resultStatus, m.publishedAt ? "Yes" : "No (draft)"]);
      }
      return out;
    }
    case "standings": {
      const events = await prisma.event.findMany({ where: { tournamentId, format: { in: ["LEAGUE", "SWISS", "GROUPS_KNOCKOUT"] } }, include: { sport: true } });
      const out: unknown[][] = [["Sport", "Event", "Group", "Pos", "Team/athlete", "Institution", "P", "W", "D", "L", "For", "Against", "Diff", "Pts"]];
      for (const e of events) {
        const ms = await matchesFor(e.id);
        const groups = e.format === "GROUPS_KNOCKOUT" ? [...new Set(ms.map((m) => m.group).filter((g): g is string => !!g))].sort() : [null];
        for (const g of groups) standings(g ? ms.filter((m) => m.group === g) : ms, e.pointsWin, e.pointsDraw, e.tieBreakers?.split(",")).forEach((r, i) => out.push([e.sport.name, e.name, g, i + 1, r.name, r.institution, r.p, r.w, r.d, r.l, r.f, r.a, r.f - r.a, r.pts]));
      }
      return out;
    }
    case "medals": {
      const placings = await prisma.placing.findMany({ where: { event: { tournamentId, resultsFinal: true }, position: { lte: 3 } }, include: { event: { include: { sport: true } }, team: true, student: { select: { fullName: true, universityName: true } } } });
      const tally = new Map<string, { g: number; s: number; b: number }>();
      for (const p of placings) {
        const inst = p.team?.collegeName ?? p.student?.universityName ?? t.hostInstitution ?? "MIT World Peace University";
        const row = tally.get(inst) ?? { g: 0, s: 0, b: 0 };
        if (p.position === 1) row.g++; else if (p.position === 2) row.s++; else row.b++;
        tally.set(inst, row);
      }
      const sorted = [...tally.entries()].sort((x, y) => y[1].g - x[1].g || y[1].s - x[1].s || y[1].b - x[1].b);
      return [["Rank", "Institution", "Gold", "Silver", "Bronze", "Total"], ...sorted.map(([inst, r], i) => [i + 1, inst, r.g, r.s, r.b, r.g + r.s + r.b])];
    }
    case "certificates": {
      const certs = await prisma.certificate.findMany({ where: { event: { tournamentId } }, orderBy: { issuedAt: "asc" } });
      return [["Code", "Type", "Recipient", "Institution", "Title", "Issued", "Revoked", "Revoke reason", "Reissued from"], ...certs.map((c) => [c.code, c.kind, c.recipient, c.institution, c.title, c.issuedAt, c.revokedAt, c.revokeReason, c.reissuedFromId])];
    }
    case "staff": {
      const rows = await listAssignments({ tournamentId }, false);
      const duties = await prisma.matchOfficial.findMany({ where: { match: inT }, include: { staff: { select: { name: true } }, match: { include: { event: true } } } });
      return [["Name", "Email", "Role", "Scope", "Status", "Assigned at", "Assigned by", "Expires", "Revoked at", "Revoked by", "Revoke reason"], ...rows.map((r) => [r.staffName, maskEmail(r.staffEmail), r.roleLabel, r.scopeLabel, r.expired ? "EXPIRED" : r.status, r.assignedAt, r.assignedByName, r.expiresAt, r.revokedAt, r.revokedByName, r.revokeReason]), ...duties.map((d) => [d.staff.name, "", `${d.duty} · ${d.match.event.name} ${d.match.roundLabel}`, "Match", "ACTIVE", d.createdAt, "", "", "", "", ""])];
    }
    case "schedule-changes": {
      const rows = await prisma.scheduleChange.findMany({ where: { match: inT }, include: { match: { include: { event: true } } }, orderBy: { createdAt: "asc" } });
      return [["When", "Event", "Match", "Change", "Before", "After", "Reason", "Affected", "By"], ...rows.map((r) => [r.createdAt, r.match.event.name, r.match.roundLabel, r.kind, r.before, r.after, r.reason, r.affected, r.actorName])];
    }
    case "audit": {
      const eventIds = (await prisma.event.findMany({ where: { tournamentId }, select: { id: true } })).map((e) => e.id);
      const matchIds = (await prisma.match.findMany({ where: { eventId: { in: eventIds } }, select: { id: true } })).map((m) => m.id);
      const rows = await prisma.auditLog.findMany({ where: { OR: [{ entityId: tournamentId }, { entityId: { in: eventIds } }, { entityId: { in: matchIds } }] }, orderBy: { createdAt: "asc" } });
      return [["When", "Who", "Role", "Action", "Entity", "Summary", "Reason", "Before", "After"], ...rows.map((r) => [r.createdAt, r.actorName, r.actorRole, r.action, `${r.entityType ?? ""} ${r.entityId ?? ""}`, r.summary, r.reason, r.before, r.after])];
    }
    case "notifications": {
      const rows = await prisma.notificationDelivery.findMany({ where: { notification: { tournamentId } }, include: { notification: { select: { kind: true, title: true, createdAt: true } } }, orderBy: { createdAt: "asc" } });
      return [["Created", "Type", "Message", "Channel", "Recipient", "Status", "Attempts", "Error"], ...rows.map((r) => [r.notification.createdAt, r.notification.kind, r.notification.title, r.channel, r.recipient, r.status, r.attempts, r.error])];
    }
  }
}

export async function reportCsv(tournamentId: string, kind: ReportKind) {
  return csv(await reportRows(tournamentId, kind));
}

/** Simple, legible A4 table PDF for printable reports. */
export async function reportPdf(tournamentId: string, kind: ReportKind): Promise<Uint8Array> {
  if (!PDF_REPORTS.includes(kind)) throw new ApiError(400, "This report is available as CSV only.");
  const t = await prisma.tournament.findUniqueOrThrow({ where: { id: tournamentId } });
  const rows = (await reportRows(tournamentId, kind)).map((r) => r.map((c) => (c == null ? "" : c instanceof Date ? formatIst(c) : String(c))));
  const doc = await PDFDocument.create();
  const fonts = await embedBrandFonts(doc);
  const W = 842, H = 595, margin = 30, size = 7.5, lineH = 11;
  const clean = (s: string) => s.replace(/[−–—]/g, "-").replace(/[^\x20-\x7E·]/g, "");
  const header = rows[0], body = rows.slice(1);
  const colW = header.map((_, i) => Math.min(170, Math.max(30, ...rows.slice(0, 200).map((r) => fonts.regular.widthOfTextAtSize(clean(r[i] ?? ""), size) + 8))));
  const scale = Math.min(1, (W - 2 * margin) / colW.reduce((a, b) => a + b, 0));
  const widths = colW.map((w) => w * scale);
  let page = doc.addPage([W, H]);
  let y = H - margin;
  const title = () => {
    page.drawText(clean(`${t.name} · ${kind.replace("-", " ")}`), { x: margin, y: y - 12, size: 13, font: fonts.black, color: rgb(0.043, 0.165, 0.341) });
    page.drawText(clean(`Generated ${formatIst(new Date())} · MIT-WPU Sports & Gymkhana`), { x: margin, y: y - 25, size: 7, font: fonts.regular, color: rgb(0.35, 0.39, 0.47) });
    y -= 40;
  };
  const drawRow = (r: string[], bold: boolean) => {
    let x = margin;
    r.forEach((c, i) => {
      let s = clean(c);
      const f = bold ? fonts.bold : fonts.regular;
      while (s && f.widthOfTextAtSize(s, size) > widths[i] - 4) s = s.slice(0, -1);
      page.drawText(s, { x: x + 2, y, size, font: f, color: rgb(0.043, 0.165, 0.341) });
      x += widths[i];
    });
    y -= lineH;
  };
  title();
  drawRow(header, true);
  for (const r of body) {
    if (y < margin + lineH) { page = doc.addPage([W, H]); y = H - margin; title(); drawRow(header, true); }
    drawRow(r, false);
  }
  if (!body.length) drawRow(["No records yet."], false);
  return doc.save();
}

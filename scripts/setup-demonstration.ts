// Prepares a HOSTED DEMONSTRATION database (synthetic data only) for teachers and university staff:
//   - every staff account gets a new random password (the seed's published passwords stop working) and is signed out
//     everywhere (session version bump);
//   - the Official becomes Organiser of every published tournament, so the tournament workspace / My work can be shown;
//   - a fictional institution with an approved institution representative is added.
// Credentials are written ONLY to the file given as the first argument (mode 600) and never printed.
//
//   CONFIRM_DEMONSTRATION_DB=yes DATABASE_URL=<demo database> npx tsx scripts/setup-demonstration.ts <out-file>
//
// Refuses to run without the confirmation variable. Never run it against a database holding real people's records.
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import bcrypt from "bcryptjs";
import { PrismaClient } from "@prisma/client";

const out = process.argv[2];
if (process.env.CONFIRM_DEMONSTRATION_DB !== "yes" || !out) {
  console.error("Refusing: set CONFIRM_DEMONSTRATION_DB=yes and pass an output file for the credentials.");
  process.exit(1);
}
const prisma = new PrismaClient();
// 16 characters from an unambiguous alphabet, plus a symbol and digits to satisfy any password rule.
const password = () => `${[...randomBytes(14)].map((b) => "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789"[b % 56]).join("")}#${randomBytes(1)[0] % 90 + 10}`;

async function main() {
  const accounts: Array<{ role: string; email: string; password: string; note: string }> = [];
  const admin = await prisma.staffUser.findFirstOrThrow({ where: { role: "SUPER_ADMIN" } });

  // Fictional institution + representative (Part 2), approved through the same records the real flow creates.
  const instName = "Sahyadri Institute of Technology (fictional)";
  const inst = await prisma.institution.findFirst({ where: { officialName: instName } })
    ?? await prisma.institution.create({ data: { officialName: instName, normalizedName: instName.toLowerCase(), type: "COLLEGE", status: "VERIFIED", city: "Pune", state: "Maharashtra" } });
  const repEmail = "rep@sahyadri-demo.example";
  const rep = await prisma.staffUser.findUnique({ where: { email: repEmail } })
    ?? await prisma.staffUser.create({ data: { email: repEmail, name: "Rohan Patwardhan", role: "REPRESENTATIVE", passwordHash: "!" } });
  if (!(await prisma.institutionRepresentative.findFirst({ where: { staffId: rep.id } }))) {
    const ra = await prisma.roleAssignment.create({ data: { staffId: rep.id, role: "UNIVERSITY_REPRESENTATIVE", scopeType: "INSTITUTION", scopeId: inst.id, assignedById: admin.id } });
    await prisma.institutionRepresentative.create({ data: { staffId: rep.id, institutionId: inst.id, repType: "SPORTS_DIRECTOR", fullName: rep.name, designation: "Director of Sports", officialEmail: repEmail, status: "APPROVED", roleAssignmentId: ra.id, submittedAt: new Date(), decidedAt: new Date(), decidedById: admin.id, decisionReason: "Demonstration account" } });
  }

  // The Official organises every published tournament (the running one and the one taking registrations).
  const official = await prisma.staffUser.findFirstOrThrow({ where: { role: "OFFICIAL" } });
  for (const t of await prisma.tournament.findMany({ where: { status: { notIn: ["DRAFT", "ARCHIVED", "CANCELLED"] } } })) {
    if (!(await prisma.roleAssignment.findFirst({ where: { staffId: official.id, role: "ORGANIZER", tournamentId: t.id, status: "ACTIVE" } })))
      await prisma.roleAssignment.create({ data: { staffId: official.id, role: "ORGANIZER", scopeType: "TOURNAMENT", scopeId: t.id, tournamentId: t.id, assignedById: admin.id } });
  }

  const NOTE: Record<string, string> = {
    SUPER_ADMIN: "Platform administrator: everything, including users & roles",
    ADMIN: "Administrator (second admin for maker-checker approvals)",
    OFFICIAL: "Official + Organiser of the published tournaments: My work, tournament workspace, registrations, squads, match day, scoring",
    MEDICAL: "Medical officer: fitness certificates",
    COACH: "Coach: own players",
    TEAM_MANAGER: "Team manager: own teams, squads, fixtures",
    REPRESENTATIVE: `Institution representative of ${instName}`,
  };
  for (const s of await prisma.staffUser.findMany({ orderBy: { createdAt: "asc" } })) {
    const pw = password();
    await prisma.staffUser.update({ where: { id: s.id }, data: { passwordHash: await bcrypt.hash(pw, 12), sessionVersion: { increment: 1 }, active: true, status: "ACTIVE", failedLoginCount: 0, lockedUntil: null } });
    accounts.push({ role: s.role, email: s.email, password: pw, note: NOTE[s.role] ?? s.role });
  }
  const text = [
    "MIT-WPU Sports & Gymkhana — DEMONSTRATION accounts (synthetic data). PRIVATE: share only directly with the people you invite.",
    `Site: ${process.env.PUBLIC_BASE_URL ?? "https://mitwpu-sports-platform.vercel.app"}/staff/login`,
    `Generated: ${new Date().toISOString()}`,
    "",
    ...accounts.map((a) => `${a.role.padEnd(15)} ${a.email.padEnd(34)} ${a.password}   — ${a.note}`),
    "",
  ].join("\n");
  writeFileSync(out, text, { mode: 0o600 });
  console.log(`Prepared ${accounts.length} demonstration accounts; credentials written to the private file.`);
}
main().finally(() => prisma.$disconnect());

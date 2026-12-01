// Screenshots of the Part 5 screens (run after the registrations e2e suite): BASE=http://localhost:3322 node tests/tour-registrations.mjs
import { PrismaClient } from "@prisma/client";
import { launch, studentLogin } from "./e2e/helpers.mjs";
const BASE = process.env.BASE ?? "http://localhost:3322";
const out = new URL("../docs/tour/", import.meta.url).pathname;
const db = new PrismaClient({ datasources: { db: { url: "file:./e2e.db" } } });
const b = await launch();
try {
  const t = await db.tournament.findFirst({ where: { name: { startsWith: "E2E Registration Cup" } }, orderBy: { createdAt: "desc" } });
  const r = await db.registration.findFirst({ where: { tournamentId: t.id, status: "APPROVED" }, include: { student: true } });
  const w = await db.registration.findFirst({ where: { tournamentId: t.id, status: "WAITLISTED" } });
  const p = await (await b.createBrowserContext()).newPage();
  await p.setViewport({ width: 1366, height: 900 });
  const shot = async (path, name) => { await p.goto(BASE + path, { waitUntil: "networkidle0" }); await p.screenshot({ path: `${out}${name}.png`, fullPage: true }); console.log("saved", name); };
  await p.goto(BASE + "/staff/login", { waitUntil: "networkidle0" });
  await p.type("#email", "admin@mitwpu.example"); await p.type("#password", "Admin@12345");
  await Promise.all([p.waitForNavigation({ waitUntil: "networkidle0" }).catch(() => {}), p.click("form button[type=submit]")]);
  await shot(`/admin/tournaments/${t.id}/registrations`, "32-registration-review-list");
  await shot(`/admin/tournaments/${t.id}/registrations/entry/${w.id}`, "33-registration-review-detail");
  await shot(`/admin/tournaments/${t.id}/settings?tab=registration`, "34-settings-registration-form");
  const s = await (await b.createBrowserContext()).newPage();
  await s.setViewport({ width: 1366, height: 900 });
  await studentLogin(s, r.student.mobile);
  for (const [path, name] of [["/registrations", "35-athlete-my-registrations"], [`/registrations/${r.id}`, "36-athlete-registration-detail"]]) { await s.goto(BASE + path, { waitUntil: "networkidle0" }); await s.screenshot({ path: `${out}${name}.png`, fullPage: true }); console.log("saved", name); }
} finally { await b.close(); await db.$disconnect(); }

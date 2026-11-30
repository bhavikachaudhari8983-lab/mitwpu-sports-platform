// Screenshots of the Part 3 screens (run after the e2e suite): BASE=http://localhost:3322 node tests/tour-lifecycle.mjs
import { PrismaClient } from "@prisma/client";
import { launch } from "./e2e/helpers.mjs";
const BASE = process.env.BASE ?? "http://localhost:3322";
const out = new URL("../docs/tour/", import.meta.url).pathname;
const db = new PrismaClient({ datasources: { db: { url: "file:./e2e.db" } } });
const b = await launch();
try {
  const p = await (await b.createBrowserContext()).newPage();
  await p.setViewport({ width: 1366, height: 900 });
  await p.goto(BASE + "/staff/login", { waitUntil: "networkidle0" });
  await p.type("#email", "admin@mitwpu.example"); await p.type("#password", "Admin@12345");
  await Promise.all([p.waitForNavigation({ waitUntil: "networkidle0" }).catch(() => {}), p.click("form button[type=submit]")]);
  const shot = async (path, name) => { await p.goto(BASE + path, { waitUntil: "networkidle0" }); await p.screenshot({ path: `${out}${name}.png`, fullPage: true }); console.log("saved", name); };
  const t = await db.tournament.findFirst({ where: { name: { startsWith: "E2E Lifecycle Cup" } }, orderBy: { createdAt: "desc" } });
  const d = await db.tournament.findFirst({ where: { name: { startsWith: "E2E Wizard Cup" } }, orderBy: { createdAt: "desc" } });
  await shot("/admin/tournaments", "20-tournament-list");
  await shot(`/admin/tournaments/${d.id}/edit?step=1`, "21-creation-wizard");
  await shot(`/admin/tournaments/${t.id}`, "22-tournament-dashboard");
  await shot(`/admin/tournaments/${t.id}/manage?action=change-dates`, "23-change-dates");
  const o = await db.tournament.findFirst({ where: { name: { startsWith: "E2E Other Cup" } }, orderBy: { createdAt: "desc" } });
  await shot(`/admin/tournaments/${o.id}/manage?action=cancel`, "24-cancel-confirmation");
} finally { await b.close(); await db.$disconnect(); }

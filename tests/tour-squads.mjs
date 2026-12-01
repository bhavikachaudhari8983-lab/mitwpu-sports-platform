// Screenshots of the Part 7 screens (run after the squads e2e suite): BASE=http://localhost:3322 node tests/tour-squads.mjs
import { PrismaClient } from "@prisma/client";
import { launch } from "./e2e/helpers.mjs";
const BASE = process.env.BASE ?? "http://localhost:3322";
const out = new URL("../docs/tour/", import.meta.url).pathname;
const db = new PrismaClient({ datasources: { db: { url: "file:./e2e.db" } } });
const b = await launch();
const login = async (email, password) => {
  const p = await (await b.createBrowserContext()).newPage();
  await p.setViewport({ width: 1366, height: 900 });
  await p.goto(BASE + "/staff/login", { waitUntil: "networkidle0" });
  await p.type("#email", email); await p.type("#password", password);
  await Promise.all([p.waitForNavigation({ waitUntil: "networkidle0" }).catch(() => {}), p.click("form button[type=submit]")]);
  return p;
};
const shot = async (p, path, name) => { await p.goto(BASE + path, { waitUntil: "networkidle0" }); await p.screenshot({ path: `${out}${name}.png`, fullPage: true }); console.log("saved", name); };
try {
  const t = await db.tournament.findFirst({ where: { name: { startsWith: "E2E Squad Cup" } }, orderBy: { createdAt: "desc" } });
  const team = await db.team.findFirst({ where: { tournamentId: t.id } });
  const a = await login("admin@mitwpu.example", "Admin@12345");
  await shot(a, `/admin/tournaments/${t.id}/teams`, "41-teams-list");
  await shot(a, `/admin/tournaments/${t.id}/teams/${team.id}`, "42-squad-review");
  const m = await login("manager@coep.example", "Manager@12345");
  await shot(m, `/portal/teams/${team.id}`, "43-manager-squad-page");
} finally { await b.close(); await db.$disconnect(); }

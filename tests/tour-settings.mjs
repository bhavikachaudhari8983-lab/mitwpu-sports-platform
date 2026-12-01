// Screenshots of the Part 4 screens (run after the e2e suite): BASE=http://localhost:3322 node tests/tour-settings.mjs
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
  const t = await db.tournament.findFirst({ where: { name: { startsWith: "E2E Settings Cup" } }, orderBy: { createdAt: "desc" } });
  const S = `/admin/tournaments/${t.id}/settings`;
  await shot(`${S}?tab=general`, "25-settings-general");
  await shot(`${S}?tab=governing`, "26-settings-governing-body");
  await shot(`${S}?tab=eligibility`, "27-settings-eligibility");
  await shot(`${S}?tab=deadlines`, "28-settings-deadlines");
  await shot(`${S}?tab=review`, "29-settings-review-publish");
  await shot(`${S}?tab=history&v=1`, "30-settings-history-v1");
  await shot("/admin/rulebooks", "31-rulebook-library");
} finally { await b.close(); await db.$disconnect(); }

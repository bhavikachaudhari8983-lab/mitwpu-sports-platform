// Screenshot tour of the tournament system (for showing the work). Run against a seeded server:
//   BASE=http://localhost:3322 node tests/tour.mjs
import { mkdirSync } from "node:fs";
import { launch } from "./e2e/helpers.mjs";

const BASE = process.env.BASE ?? "http://localhost:3322";
const out = new URL("../docs/tour/", import.meta.url).pathname;
mkdirSync(out, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const b = await launch();
const p = await b.newPage();
await p.setViewport({ width: 1366, height: 900 });
const go = async (path) => { await p.goto(BASE + path, { waitUntil: "networkidle0" }); await sleep(600); };
const shot = async (name, full = false) => { await p.screenshot({ path: `${out}${name}.png`, fullPage: full }); console.log("saved", name); };
const clickText = async (prefix) => {
  for (const x of await p.$$("button")) {
    const t = await x.evaluate((n) => n.textContent ?? "");
    if (t.startsWith(prefix)) { await x.click(); await sleep(400); return true; }
  }
  return false;
};
const login = async (page, email, pw) => {
  await page.goto(BASE + "/staff/login", { waitUntil: "networkidle0" });
  await page.type("#email", email);
  await page.type("#password", pw);
  await Promise.all([page.waitForNavigation({ waitUntil: "networkidle0" }).catch(() => {}), page.click("form button[type=submit]")]);
};

try {
  await login(p, "admin@mitwpu.example", "Admin@12345");
  await go("/admin/tournaments");
  await clickText("History");
  await shot("01-tournaments-lifecycle");
  await clickText("Settings and staff");
  await shot("02-tournament-settings-staff", true);
  const tid = await p.$eval('a[href^="/admin/tournaments/c"]', (a) => a.getAttribute("href"));
  await go(tid);
  await shot("03-organiser-dashboard", true);

  await go("/admin/competition");
  const comp = await p.$$eval('a[href^="/admin/competition/"]', (as) => as.map((a) => a.getAttribute("href")));
  if (comp[0]) { await go(comp[0]); await shot("04-event-format-fixtures", true); }

  await go("/admin/students");
  const stu = await p.$eval('a[href^="/admin/students/c"]', (a) => a.getAttribute("href"));
  await go(stu);
  await shot("05-athlete-entries-checklist", true);

  await go("/score");
  const match = await p.$eval('a[href^="/score/c"]', (a) => a.getAttribute("href"));
  await go(match);
  await clickText("Check-in");
  await p.evaluate(() => document.querySelectorAll("details").forEach((d) => (d.open = true)));
  await shot("06-live-scorer-and-checkin", true);

  await go("/events");
  const evs = await p.$$eval('a[href^="/events/c"]', (as) => [...new Set(as.map((a) => a.getAttribute("href")))]);
  for (const e of evs) {
    await go(e);
    if ((await p.content()).includes(">Bracket<")) { await shot("07-public-bracket", true); break; }
  }
  await go("/tournaments");
  const slug = await p.$eval('a[href^="/tournaments/"]', (a) => a.getAttribute("href"));
  await go(slug);
  await shot("08-public-tournament-page", true);
  await go(`${slug}/scoreboard`);
  await shot("09-venue-scoreboard");

  const p2 = await (await b.createBrowserContext()).newPage(); // separate session
  await p2.setViewport({ width: 1366, height: 900 });
  await login(p2, "manager@coep.example", "Manager@12345");
  await p2.goto(BASE + "/manager", { waitUntil: "networkidle0" });
  await p2.screenshot({ path: `${out}10-team-manager.png`, fullPage: true });
  console.log("saved 10-team-manager");
} finally {
  await b.close();
}

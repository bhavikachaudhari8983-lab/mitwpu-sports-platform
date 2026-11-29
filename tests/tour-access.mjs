// Screenshots of the Part 1 screens: BASE=http://localhost:3322 node tests/tour-access.mjs
import { launch } from "./e2e/helpers.mjs";
const BASE = process.env.BASE ?? "http://localhost:3322";
const out = new URL("../docs/tour/", import.meta.url).pathname;
const b = await launch();
const login = async (email, pw) => {
  const p = await (await b.createBrowserContext()).newPage();
  await p.setViewport({ width: 1366, height: 900 });
  await p.goto(BASE + "/staff/login", { waitUntil: "networkidle0" });
  await p.type("#email", email); await p.type("#password", pw);
  await Promise.all([p.waitForNavigation({ waitUntil: "networkidle0" }).catch(() => {}), p.click("form button[type=submit]")]);
  return p;
};
try {
  const a = await login("admin@mitwpu.example", "Admin@12345");
  await a.goto(BASE + "/admin/users", { waitUntil: "networkidle0" });
  await a.screenshot({ path: `${out}11-users.png`, fullPage: true });
  await a.goto(BASE + "/admin/users?q=official%40mitwpu.example", { waitUntil: "networkidle0" });
  const href = await a.$eval('a[href^="/admin/users/c"]', (x) => x.getAttribute("href"));
  await a.goto(BASE + href, { waitUntil: "networkidle0" });
  await a.screenshot({ path: `${out}12-user-detail.png`, fullPage: true });
  const o = await login("official@mitwpu.example", "Official@12345");
  await o.goto(BASE + "/account", { waitUntil: "networkidle0" });
  await o.screenshot({ path: `${out}13-my-access.png`, fullPage: true });
  console.log("ok");
} finally { await b.close(); }

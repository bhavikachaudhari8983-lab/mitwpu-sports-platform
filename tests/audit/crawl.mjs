// Functionality audit crawler. Signs in as each seeded role, visits every page it can reach through links (same site,
// no APIs or downloads), and records: HTTP errors, JavaScript errors, dead links (href="#", empty, 404/500 targets),
// buttons with no handler (no React onClick, not a submit button in a form, not a <summary>/popover control),
// placeholder text, and sideways scrolling on a 390 px phone. Writes docs/audit/crawl-<date>.json and prints a summary.
//
//   BASE=http://localhost:3322 node tests/audit/crawl.mjs [role…]
//
// Needs the e2e database (npm run test:e2e:db) and a running server. Test setup only: it gives the seeded official an
// organiser assignment and creates one approved institution representative, so those roles can be crawled too.
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import { mkdirSync, writeFileSync } from "node:fs";
import { BASE, STAFF, enterDemoOtp, launch, newPage, wait } from "../e2e/helpers.mjs";

const db = new PrismaClient({ datasources: { db: { url: process.env.E2E_DATABASE_URL ?? "file:./e2e.db" } } });
const PUB = process.env.PUB_SLUG ?? "mitwpu-inter-university-games-2026";
const MAX_PAGES = Number(process.env.MAX_PAGES ?? 140);
const PER_PATTERN = 2;

async function setup() {
  const t = await db.tournament.findUnique({ where: { slug: PUB } });
  const official = await db.staffUser.findUnique({ where: { email: STAFF.official[0] } });
  const admin = await db.staffUser.findUnique({ where: { email: STAFF.admin[0] } });
  if (!(await db.roleAssignment.findFirst({ where: { staffId: official.id, role: "ORGANIZER", tournamentId: t.id } })))
    await db.roleAssignment.create({ data: { staffId: official.id, role: "ORGANIZER", scopeType: "TOURNAMENT", scopeId: t.id, tournamentId: t.id, assignedById: admin.id } });
  const email = "rep-audit@mitwpu.example";
  let rep = await db.staffUser.findUnique({ where: { email } });
  if (!rep) rep = await db.staffUser.create({ data: { email, name: "Rita Representative (audit)", role: "REPRESENTATIVE", passwordHash: await bcrypt.hash("Rep@12345", 10) } });
  if (!(await db.institutionRepresentative.findFirst({ where: { staffId: rep.id } }))) {
    const inst = (await db.institution.findFirst({ where: { status: "VERIFIED" } })) ?? (await db.institution.create({ data: { officialName: "Audit Test University (fictional)", normalizedName: "audit test university fictional", type: "UNIVERSITY", status: "VERIFIED" } }));
    const ra = await db.roleAssignment.create({ data: { staffId: rep.id, role: "UNIVERSITY_REPRESENTATIVE", scopeType: "INSTITUTION", scopeId: inst.id, assignedById: admin.id } });
    await db.institutionRepresentative.create({ data: { staffId: rep.id, institutionId: inst.id, repType: "SPORTS_DIRECTOR", fullName: rep.name, designation: "Director of Sports", officialEmail: email, status: "APPROVED", roleAssignmentId: ra.id, decidedAt: new Date(), decidedById: admin.id } });
  }
  const student = await db.student.findFirst({ where: { status: "APPROVED", mobile: { not: null } } });
  return { student };
}

const ROLES = {
  anonymous: { login: null, start: ["/", "/tournaments", `/tournaments/${PUB}`, "/events", "/register", "/status", "/privacy", "/verify"] },
  admin: { login: STAFF.admin, start: ["/admin"] },
  organiser: { login: STAFF.official, start: ["/desk"] },
  medical: { login: STAFF.medical, start: ["/medical"] },
  coach: { login: STAFF.coach, start: ["/coach"] },
  manager: { login: [process.env.MANAGER_EMAIL ?? "manager@coep.example", "Manager@12345"], start: ["/manager"] },
  representative: { login: ["rep-audit@mitwpu.example", "Rep@12345"], start: ["/portal"] },
  student: { login: "STUDENT", start: ["/status"] },
};

const SKIP = [/^\/api\//, /sign-?out/i, /\/export/, /\.(csv|pdf|png|jpg|zip|json|xml|txt)$/i, /^\/staff\/(login|forgot|set-password)/, /^\/register\/?$/];
const pattern = (p) => p.replace(/\/c[a-z0-9]{20,}/g, "/:id").replace(/\/[0-9a-f-]{30,}/g, "/:id").replace(/\/\d+(?=\/|$)/g, "/:n");

async function login(page, role, ctx) {
  const r = ROLES[role];
  if (!r.login) return;
  if (r.login === "STUDENT") {
    await page.goto(`${BASE}/status`, { waitUntil: "load" });
    await page.waitForSelector("#login-mobile");
    await page.type("#login-mobile", ctx.student.mobile.replace(/^\+91/, ""));
    await page.locator("button::-p-text(Send code)").click();
    await enterDemoOtp(page);
    await wait(1500);
    return;
  }
  await page.goto(`${BASE}/staff/login`, { waitUntil: "load" });
  await page.waitForSelector("#email");
  await page.type("#email", r.login[0]);
  await page.type("#password", r.login[1]);
  await page.locator("form button[type=submit]::-p-text(Sign in)").click();
  await page.waitForFunction(() => !location.pathname.startsWith("/staff/login"), { timeout: 20_000 });
}

async function inspect(page) {
  return page.evaluate(() => {
    const visible = (el) => { if (el.closest("details:not([open])") && !el.closest("summary")) return false; const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none"; };
    const propsOf = (el) => { const k = Object.keys(el).find((x) => x.startsWith("__reactProps$")); return k ? el[k] : null; };
    const deadButtons = [];
    for (const b of document.querySelectorAll("button, [role=button]")) {
      if (!visible(b) || b.disabled || b.getAttribute("aria-disabled") === "true") continue;
      const p = propsOf(b) ?? {};
      const ok = p.onClick || p.onPointerDown || p.onMouseDown || p.onKeyDown || (b.type === "submit" && b.form) || b.closest("summary") || b.hasAttribute("popovertarget") || b.hasAttribute("commandfor") || (b.tagName === "BUTTON" && b.type === "reset" && b.form);
      // Parents that handle clicks for their buttons (e.g. a delegated toolbar)
      const parentHandles = (() => { let e = b.parentElement; for (let i = 0; i < 3 && e; i++, e = e.parentElement) { const pp = propsOf(e); if (pp?.onClick) return true; } return false; })();
      if (!ok && !parentHandles) deadButtons.push((b.innerText || b.getAttribute("aria-label") || b.outerHTML.slice(0, 80)).trim().slice(0, 60));
    }
    const links = [...document.querySelectorAll("a[href]")].filter(visible).map((a) => ({ href: a.getAttribute("href"), text: (a.innerText || a.getAttribute("aria-label") || "").trim().slice(0, 50) }));
    const deadLinks = links.filter((l) => !l.href || l.href === "#" || l.href.startsWith("javascript:")).map((l) => l.text);
    const text = document.body.innerText;
    const placeholders = ["lorem ipsum", "coming soon", "todo", "not implemented", "placeholder", "no data found", "undefined", "NaN", "[object Object]"].filter((w) => new RegExp(`\\b${w.replace(/[[\]]/g, "\\$&")}\\b`, w === "NaN" ? "" : "i").test(text));
    const h1 = document.querySelectorAll("h1").length;
    const noLabel = [...document.querySelectorAll("input:not([type=hidden]):not([type=submit]), select, textarea")].filter(visible).filter((i) => !(i.labels?.length || i.getAttribute("aria-label") || i.getAttribute("aria-labelledby") || i.title)).map((i) => i.name || i.id || i.type).slice(0, 10);
    const iconOnlyEls = [...document.querySelectorAll("button, a[href]")].filter(visible).filter((b) => !b.innerText.trim() && !b.getAttribute("aria-label") && !b.title && !b.querySelector("img[alt]:not([alt=''])") && !b.querySelector(".sr-only"));
    const iconOnly = iconOnlyEls.length;
    const iconOnlyList = [...new Set(iconOnlyEls.map((b) => b.outerHTML.replace(/<svg[\s\S]*?<\/svg>/g, "<svg/>").slice(0, 160)))].slice(0, 4);
    return { title: document.title, h1, deadButtons, deadLinks, links: links.map((l) => l.href), placeholders, noLabel, iconOnly, iconOnlyList };
  });
}

async function crawl(browser, role, ctx) {
  const page = await newPage(browser, 1280);
  page.setDefaultTimeout(45_000); page.setDefaultNavigationTimeout(45_000);
  const consoleErrors = [];
  page.on("console", (m) => { if (m.type() === "error" && !/favicon|Failed to load resource: the server responded with a status of 40[134]/.test(m.text())) consoleErrors.push(`${new URL(page.url()).pathname}: ${m.text().slice(0, 160)}`); });
  await login(page, role, ctx);
  const queue = [...ROLES[role].start];
  const seen = new Set(), perPattern = new Map(), pages = [], allLinks = new Map();
  while (queue.length && pages.length < MAX_PAGES) {
    const url = queue.shift();
    const u = new URL(url, BASE);
    const key = u.pathname + u.search;
    if (seen.has(key)) continue;
    seen.add(key);
    const pat = pattern(u.pathname) + (u.search ? "?…" : "");
    if ((perPattern.get(pat) ?? 0) >= PER_PATTERN) continue;
    perPattern.set(pat, (perPattern.get(pat) ?? 0) + 1);
    page.jsErrors.length = 0;
    let status = 0;
    try {
      const res = await page.goto(BASE + key, { waitUntil: "networkidle2", timeout: 30_000 });
      status = res?.status() ?? 0;
    } catch (e) { pages.push({ path: key, pattern: pat, status: "TIMEOUT", error: String(e.message).slice(0, 100) }); continue; }
    const finalPath = new URL(page.url()).pathname;
    let info;
    try { info = await inspect(page); } catch (e) { // the page navigated mid-inspection (redirect, auto-refresh): retry once
      await new Promise((r) => setTimeout(r, 1500));
      try { info = await inspect(page); } catch { pages.push({ path: key, pattern: pat, status: "NAVIGATED", error: String(e.message).slice(0, 80) }); continue; }
    }
    // Switching to a phone viewport makes Chrome reload the page: wait for that, and retry if it is still navigating.
    let overflow = { wide: false, out: [] };
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
        await page.waitForNetworkIdle({ idleTime: 300, timeout: 15_000 }).catch(() => {});
        overflow = await page.evaluate(() => { const w = document.documentElement.clientWidth; const out = [...document.querySelectorAll("body *")].filter((e) => { const r = e.getBoundingClientRect(); return r.right > w + 2 && getComputedStyle(e).position !== "fixed" && !e.closest("[class*=overflow-x-auto],[class*=overflow-auto],[class*=overflow-x-scroll],table,pre,.overflow-hidden"); }).slice(0, 3).map((e) => `${e.tagName.toLowerCase()}.${String(e.className).split(" ").slice(0, 3).join(".")}`); return { wide: document.documentElement.scrollWidth > w + 1, out }; });
        break;
      } catch { await wait(1000); }
    }
    try { await page.setViewport({ width: 1280, height: 860 }); } catch { /* reload still running: the next goto replaces the page anyway */ }
    await page.waitForNetworkIdle({ idleTime: 300, timeout: 15_000 }).catch(() => {});
    pages.push({ path: key, final: finalPath !== u.pathname ? finalPath : undefined, pattern: pat, status, title: info.title, h1: info.h1, deadButtons: info.deadButtons, deadLinks: info.deadLinks, placeholders: info.placeholders, noLabel: info.noLabel, iconOnly: info.iconOnly, iconOnlyList: info.iconOnlyList, overflow: overflow.wide ? overflow.out : undefined, jsErrors: [...page.jsErrors] });
    for (const h of info.links) {
      if (!h || h.startsWith("#") || h.startsWith("mailto:") || h.startsWith("tel:") || /^https?:/.test(h) && !h.startsWith(BASE)) continue;
      const lu = new URL(h, BASE + key);
      if (lu.origin !== new URL(BASE).origin) continue;
      allLinks.set(lu.pathname + lu.search, key);
      if (SKIP.some((r) => r.test(lu.pathname))) continue;
      if (role !== "anonymous" && role !== "student" && !/^\/(admin|desk|scan|score|medical|coach|manager|portal|verification|account)/.test(lu.pathname) && pages.length > 5) continue; // staff crawls stay in staff areas
      queue.push(lu.pathname + lu.search);
    }
  }
  // Check every link target that wasn't visited (downloads, skipped areas) for 404 / 500.
  const brokenTargets = [];
  for (const [target, from] of allLinks) {
    if (seen.has(target) || /sign-?out/i.test(target)) continue;
    const st = await page.evaluate(async (t) => { try { const r = await fetch(t, { method: "GET", redirect: "manual" }); return r.status; } catch { return -1; } }, target);
    if (st === 404 || st >= 500 || st === -1) brokenTargets.push({ target, from, status: st });
  }
  for (const p of pages) if (typeof p.status === "number" && (p.status >= 400)) brokenTargets.push({ target: p.path, from: "(visited)", status: p.status });
  await page.close();
  return { role, visited: pages.length, pages, brokenTargets, consoleErrors: [...new Set(consoleErrors)] };
}

const browser = await launch();
const ctx = await setup();
const want = process.argv.slice(2).filter((r) => r in ROLES);
const out = [];
try {
  for (const role of want.length ? want : Object.keys(ROLES)) {
    const t0 = Date.now();
    try { out.push(await crawl(browser, role, ctx)); } catch (e) { out.push({ role, error: String(e.message ?? e).slice(0, 300) }); }
    console.error(`${role}: ${out.at(-1).visited ?? "ERR"} pages in ${Math.round((Date.now() - t0) / 1000)} s`);
  }
} finally {
  await browser.close();
  await db.$disconnect();
}
mkdirSync(new URL("../../docs/audit/", import.meta.url), { recursive: true });
const file = new URL(`../../docs/audit/crawl.json`, import.meta.url);
writeFileSync(file, JSON.stringify(out, null, 1));
for (const r of out) {
  if (r.error) { console.log(`\n## ${r.role}: ERROR ${r.error}`); continue; }
  const issues = r.pages.filter((p) => p.deadButtons?.length || p.deadLinks?.length || p.jsErrors?.length || p.overflow || p.placeholders?.length || p.h1 !== 1 || p.noLabel?.length || p.iconOnly || p.status !== 200);
  console.log(`\n## ${r.role}: ${r.visited} pages, ${issues.length} with findings, ${r.brokenTargets.length} broken link targets, ${r.consoleErrors.length} console errors`);
  for (const p of issues) console.log(`  ${p.status} ${p.path}${p.final ? ` → ${p.final}` : ""}${p.h1 !== 1 ? ` h1=${p.h1}` : ""}${p.deadButtons?.length ? ` DEAD-BTN[${p.deadButtons.join(" | ")}]` : ""}${p.deadLinks?.length ? ` DEAD-LINK[${p.deadLinks.join(" | ")}]` : ""}${p.jsErrors?.length ? ` JS[${p.jsErrors.join(" | ")}]` : ""}${p.overflow ? ` OVERFLOW[${p.overflow.join(", ")}]` : ""}${p.placeholders?.length ? ` TEXT[${p.placeholders.join(",")}]` : ""}${p.noLabel?.length ? ` NOLABEL[${p.noLabel.join(",")}]` : ""}${p.iconOnly ? ` ICON-ONLY=${p.iconOnly}` : ""}`);
  for (const b of r.brokenTargets) console.log(`  BROKEN ${b.status} ${b.target} (from ${b.from})`);
  for (const c of r.consoleErrors.slice(0, 8)) console.log(`  CONSOLE ${c}`);
}

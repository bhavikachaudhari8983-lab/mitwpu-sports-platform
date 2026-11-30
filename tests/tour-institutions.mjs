// Screenshots of the Part 2 screens (run after the e2e suite, which creates the data):
//   BASE=http://localhost:3322 node tests/tour-institutions.mjs
import { PrismaClient } from "@prisma/client";
import { launch } from "./e2e/helpers.mjs";
const BASE = process.env.BASE ?? "http://localhost:3322";
const out = new URL("../docs/tour/", import.meta.url).pathname;
const db = new PrismaClient({ datasources: { db: { url: "file:./e2e.db" } } });
const b = await launch();
const login = async (email, pw) => {
  const p = await (await b.createBrowserContext()).newPage();
  await p.setViewport({ width: 1366, height: 900 });
  await p.goto(BASE + "/staff/login", { waitUntil: "networkidle0" });
  await p.type("#email", email); await p.type("#password", pw);
  await Promise.all([p.waitForNavigation({ waitUntil: "networkidle0" }).catch(() => {}), p.click("form button[type=submit]")]);
  return p;
};
const shot = async (p, path, name) => { await p.goto(BASE + path, { waitUntil: "networkidle0" }); await p.screenshot({ path: `${out}${name}.png`, fullPage: true }); console.log("saved", name); };
try {
  const inst = await db.institution.findFirst({ where: { officialName: { startsWith: "Alpha World Peace University" }, status: "VERIFIED" }, orderBy: { createdAt: "desc" } });
  const del = await db.delegation.findFirst({ where: { institutionId: inst.id }, orderBy: { createdAt: "desc" } });
  const a = await login("admin@mitwpu.example", "Admin@12345");
  await shot(a, "/admin/institutions", "14-institution-registry");
  await shot(a, `/admin/institutions/${inst.id}`, "15-institution-profile");
  await shot(a, `/admin/tournaments/${del.tournamentId}/institutions`, "16-tournament-invitations-delegations");
  await shot(a, `/admin/tournaments/${del.tournamentId}/delegations/${del.id}`, "17-delegation-review");
  const rep = await db.institutionRepresentative.findFirst({ where: { institutionId: inst.id, status: "APPROVED" } });
  const acct = await db.staffUser.findUnique({ where: { id: rep.staffId } });
  const r = await login(acct.email, "Repr3sentative");
  await shot(r, `/portal/institutions/${inst.id}`, "18-portal-institution");
  await shot(r, `/portal/delegations/${del.id}`, "19-portal-delegation");
} finally { await b.close(); await db.$disconnect(); }

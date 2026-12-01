// Tournament settings & rules over real HTTP (Part 4), then the screens.
import { PrismaClient } from "@prisma/client";
import { BASE, STAFF, go, hasText, newPage, staffLogin, suite } from "./helpers.mjs";

const db = new PrismaClient({ datasources: { db: { url: process.env.E2E_DATABASE_URL ?? "file:./e2e.db" } } }); // test setup lookups only

const run = Date.now().toString(36);
const day = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const local = (n) => new Date(Date.now() + n * 86_400_000 + 5.5 * 3600_000).toISOString().slice(0, 16);
const PDF = Buffer.from("%PDF-1.4\n% e2e rulebook\n%%EOF\n");

function client() {
  const jar = new Map();
  const keep = (res) => { for (const c of res.headers.getSetCookie?.() ?? []) { const [pair] = c.split(";"); const i = pair.indexOf("="); jar.set(pair.slice(0, i), pair.slice(i + 1)); } };
  const cookie = () => [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
  return {
    async signIn(email, password) {
      const c = await fetch(`${BASE}/api/auth/csrf`, { headers: { cookie: cookie() } }); keep(c);
      const { csrfToken } = await c.json();
      const res = await fetch(`${BASE}/api/auth/callback/staff`, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded", cookie: cookie() }, body: new URLSearchParams({ csrfToken, email, password, json: "true" }) });
      keep(res);
      return [...jar.keys()].some((k) => k.endsWith("next-auth.session-token"));
    },
    async post(path, body) { const res = await fetch(`${BASE}${path}`, { method: "POST", headers: { "content-type": "application/json", cookie: cookie() }, body: JSON.stringify(body) }); keep(res); return { status: res.status, body: await res.json().catch(() => ({})) }; },
    async get(path) { const res = await fetch(`${BASE}${path}`, { redirect: "manual", headers: { cookie: cookie() } }); keep(res); return { status: res.status, text: await res.text() }; },
    async upload(path) { const fd = new FormData(); fd.set("file", new Blob([PDF], { type: "application/pdf" }), "rulebook.pdf"); const res = await fetch(`${BASE}${path}`, { method: "POST", headers: { cookie: cookie() }, body: fd }); keep(res); return { status: res.status, body: await res.json().catch(() => ({})) }; },
  };
}
const expect = (cond, msg) => { if (!cond) throw new Error(msg); };

export async function settingsSuite(browser) {
  const t = suite("settings");
  const page = await newPage(browser);
  const admin = client(), org = client(), other = client(), anon = client();
  const S = {};
  const L = (id) => `/api/admin/tournaments/${id}/lifecycle`;
  const E = (id = S.T) => `/api/admin/tournaments/${id}/settings`;
  try {
    await t.step("Setup: two tournaments, organisers assigned", page, async () => {
      expect(await admin.signIn(...STAFF.admin) && await org.signIn(...STAFF.official) && await other.signIn(...STAFF.medical), "sign-ins");
      const mk = async (name, scope) => {
        const c = await admin.post(L("new"), { op: "wizard", step: 1, data: { name: `${name} ${run}`, season: "2026-27", category: "CHAMPIONSHIP" } });
        await admin.post(L(c.body.id), { op: "wizard", step: 2, data: { scope } });
        await admin.post(L(c.body.id), { op: "wizard", step: 3, data: { startDate: day(30), endDate: day(32), registrationOpensAt: local(-1), registrationClosesAt: local(20), timezone: "Asia/Kolkata" } });
        return c.body.id;
      };
      S.T = await mk("E2E Settings Cup", "INTER_UNIVERSITY");
      S.T2 = await mk("E2E Internal Cup", "INTERNAL");
      const staff = Object.fromEntries((await db.staffUser.findMany({ where: { email: { in: [STAFF.official[0], STAFF.medical[0]] } } })).map((u) => [u.email, u.id]));
      const orgId = staff[STAFF.official[0]], otherId = staff[STAFF.medical[0]];
      expect(orgId && otherId, "staff ids");
      expect((await admin.post(L(S.T), { op: "assign-staff", staffId: orgId, role: "ORGANIZER" })).status === 201, "organiser");
      expect((await admin.post(L(S.T2), { op: "assign-staff", staffId: otherId, role: "ORGANIZER" })).status === 201, "other organiser");
      const sport = await admin.get(`/admin/tournaments/${S.T}/settings?tab=events`);
      expect(sport.status === 200, "settings page");
    });
    await t.step("Scope: another tournament's organiser and anonymous callers are refused", page, async () => {
      expect((await other.post(E(), { op: "section", section: "teams", data: { minTeamSize: 3 } })).status === 404, "other organiser");
      expect((await other.get(`${E()}?export=1`)).status === 404, "other organiser export");
      expect((await anon.post(E(), { op: "publish" })).status === 401, "anonymous");
      expect((await org.post(E(), { op: "requires-approval", on: true })).status === 403, "organiser can't change approval rules");
    });
    await t.step("Internal tournaments can't accept external institutions", page, async () => {
      expect((await other.post(E(S.T2), { op: "section", section: "participation", data: { invitationRequired: true } })).status === 409, "invitations on internal");
      expect((await other.post(E(S.T2), { op: "section", section: "registration", data: { modes: ["DELEGATION"] } })).status === 409, "delegation mode on internal");
    });
    await t.step("AIU as governing body implies nothing; a rulebook must be applied and confirmed", page, async () => {
      const gb = await admin.post("/api/admin/rulebooks", { op: "governing-body", name: `Association of Indian Universities ${run}`, shortName: "AIU", orgType: "UNIVERSITY_AUTHORITY", website: "https://aiu.ac.in" });
      expect(gb.status === 200, `governing body ${gb.status} ${JSON.stringify(gb.body)}`);
      S.gb = gb.body.id;
      expect((await org.post("/api/admin/rulebooks", { op: "governing-body", name: `Org body ${run}`, orgType: "OTHER" })).status === 403, "organisers can't add to the catalogue");
      expect((await org.post(E(), { op: "governing-body", governingBodyId: S.gb, role: "PRIMARY", link: true })).status === 200, "link AIU");
      const problems = JSON.parse((await org.get(E())).text);
      expect(problems.errors.some((e) => e.includes("no rulebook is applied")), "rulebook required");
      expect((await org.post(E(), { op: "section", section: "registration", data: { modes: ["INDIVIDUAL", "DELEGATION"] } })).status === 200, "registration modes");
      expect((await org.post(E(), { op: "publish" })).status === 409, "publish blocked");
      const exp = JSON.parse((await org.get(`${E()}?export=draft`)).text);
      expect(exp.config.criteria.length === 0 && exp.config.requirements.length === 0, "no AIU requirements invented");
    });
    await t.step("Rulebook: organiser uploads, administrator verifies, organiser applies and confirms", page, async () => {
      const rb = await org.post(E(), { op: "create-rulebook", title: `AIU Regulations ${run}`, governingBodyId: S.gb, version: "2026-27", edition: "2026-27", documentType: "OFFICIAL_RULEBOOK", sourceUrl: "https://aiu.ac.in" });
      expect(rb.status === 201, `create rulebook ${rb.status} ${JSON.stringify(rb.body)}`);
      S.rb = rb.body.id;
      expect((await org.upload(`/api/admin/rulebooks/${S.rb}/file`)).status === 201, "upload");
      expect((await org.post("/api/admin/rulebooks", { op: "status", id: S.rb, to: "VERIFIED" })).status === 403, "organiser can't verify");
      expect((await admin.post("/api/admin/rulebooks", { op: "status", id: S.rb, to: "VERIFIED" })).status === 200, "admin verifies");
      expect((await org.post(E(), { op: "attach-rulebook", rulebookId: S.rb })).status === 200, "apply");
      const linkId = (await db.tournamentRulebook.findFirst({ where: { tournamentId: S.T, rulebookId: S.rb } }))?.id;
      expect(linkId, "link id");
      expect((await org.post(E(), { op: "confirm-rulebook", linkId })).status === 200, "confirm");
      expect((await other.get(`/api/admin/rulebooks/${S.rb}/file`)).status === 404, "other organiser can't open it");
      expect((await org.get(`/api/admin/rulebooks/${S.rb}/file`)).status === 200, "organiser opens it");
    });
    await t.step("Eligibility entered from the rules; publish v1; later edits stay draft; v2 needs a reason", page, async () => {
      expect((await org.post(E(), { op: "criterion", name: "Age (regulations s.4)", category: "AGE", kind: "AGE_RANGE", params: { maxAge: 24 }, validationMethod: "AUTOMATIC", verifier: "VERIFICATION_OFFICER" })).status === 400, "cut-off date required");
      expect((await org.post(E(), { op: "criterion", name: "Age (regulations s.4)", category: "AGE", kind: "AGE_RANGE", params: { minAge: 17, maxAge: 24, cutoffDate: "2026-07-01" }, validationMethod: "AUTOMATIC", verifier: "VERIFICATION_OFFICER", ruleSource: "AIU Regulations 2026-27 s.4" })).status === 200, "criterion");
      const p1 = await org.post(E(), { op: "publish" });
      expect(p1.status === 200 && p1.body.version === 1, `publish v1 ${p1.status} ${JSON.stringify(p1.body)}`);
      expect((await org.post(E(), { op: "requirement", kind: "DECLARATION", name: "Eligibility declaration" })).status === 200, "requirement");
      const exp = JSON.parse((await org.get(`${E()}?export=1`)).text);
      expect(exp.version === 1 && !exp.config.requirements.some((r) => r.name === "Eligibility declaration"), "published version unchanged by the draft");
      expect((await org.post(E(), { op: "publish" })).status === 400, "reason required");
      const p2 = await org.post(E(), { op: "publish", reason: "Added the eligibility declaration" });
      expect(p2.status === 200 && p2.body.version === 2, `publish v2 ${p2.status}`);
    });
    await t.step("Screens: every settings tab, the rulebook library", page, async () => {
      await staffLogin(page, "admin", "/admin");
      for (const tab of ["general", "governing", "rules", "events", "eligibility", "registration", "teams", "format", "documents", "deadlines", "review", "history"]) {
        await go(page, `/admin/tournaments/${S.T}/settings?tab=${tab}`);
        expect(!(await hasText(page, "Something went wrong")) && await hasText(page, "Settings & rules"), `tab ${tab}`);
      }
      await go(page, `/admin/tournaments/${S.T}/settings?tab=history&v=1`);
      expect(await hasText(page, "Version 1 as published"), "historical version view");
      await go(page, "/admin/rulebooks");
      expect(await hasText(page, `AIU Regulations ${run}`) && await hasText(page, "never assumes"), "library page");
    });
  } finally {
    await page.close();
    await db.$disconnect();
  }
  return t.results;
}

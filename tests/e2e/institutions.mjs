// Institutions & Delegations over real HTTP (Part 2): registry, duplicate warning, representative approval,
// invitations, delegation submission and review, documents, and — above all — that institution A's representative
// can't reach institution B's data by changing ids, and organisers only see their own tournament.
// Test setup (a tournament open to other universities, one event) is written straight to the test database.
import { PrismaClient } from "@prisma/client";
import { BASE, STAFF, go, hasText, newPage, staffLogin, suite } from "./helpers.mjs";

const run = Date.now().toString(36);
const db = new PrismaClient({ datasources: { db: { url: process.env.E2E_DATABASE_URL ?? "file:./e2e.db" } } });
const PDF = Buffer.from("%PDF-1.4\n% e2e test document\n%%EOF\n");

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
      const body = await res.json().catch(() => ({}));
      return [...jar.keys()].some((k) => k.endsWith("next-auth.session-token")) && !(body.url && new URL(body.url).searchParams.get("error"));
    },
    async post(path, body) { const res = await fetch(`${BASE}${path}`, { method: "POST", headers: { "content-type": "application/json", cookie: cookie() }, body: JSON.stringify(body) }); keep(res); return { status: res.status, body: await res.json().catch(() => ({})) }; },
    async get(path) { const res = await fetch(`${BASE}${path}`, { redirect: "manual", headers: { cookie: cookie() } }); keep(res); return { status: res.status, text: await res.text() }; },
    async upload(fields) {
      const fd = new FormData();
      for (const [k, v] of Object.entries(fields)) fd.set(k, v);
      fd.set("file", new Blob([PDF], { type: "application/pdf" }), "doc.pdf");
      const res = await fetch(`${BASE}/api/institution-docs`, { method: "POST", headers: { cookie: cookie() }, body: fd }); keep(res);
      return { status: res.status, body: await res.json().catch(() => ({})) };
    },
  };
}
const expect = (cond, msg) => { if (!cond) throw new Error(msg); };
const tokenOf = (link) => new URL(link).searchParams.get("token");

export async function institutionsSuite(browser) {
  const t = suite("institutions");
  const page = await newPage(browser);
  const anon = client(), admin = client(), org = client(), otherOrg = client(), repA = client(), repB = client();
  const S = {};
  try {
    await t.step("Setup: a tournament open to other universities, with an event", page, async () => {
      const sport = await db.sport.findFirst({ where: { active: true } });
      const mk = (n) => db.tournament.create({ data: { name: `E2E Inter Cup ${n} ${run}`, slug: `e2e-${n}-${run}`, season: "2026-27", status: "REGISTRATION_OPEN", scope: "INTER_UNIVERSITY", startDate: "2027-03-01", endDate: "2027-03-03" } });
      S.T = (await mk("one")).id;
      S.T2 = (await mk("two")).id;
      S.E = (await db.event.create({ data: { sportId: sport.id, tournamentId: S.T, name: `Open ${run}`, gender: "MIXED" } })).id;
      expect(await admin.signIn(...STAFF.admin), "admin sign-in");
      expect(await org.signIn(...STAFF.official), "official sign-in");
      expect(await otherOrg.signIn(...STAFF.medical), "medical sign-in");
      const ids = Object.fromEntries((await db.staffUser.findMany({ where: { email: { in: [STAFF.official[0], STAFF.medical[0]] } } })).map((u) => [u.email, u.id]));
      expect((await admin.post("/api/admin/users", { op: "assign", id: ids[STAFF.official[0]], tournamentId: S.T, role: "ORGANIZER" })).status === 201, "assign organiser");
      expect((await admin.post("/api/admin/users", { op: "assign", id: ids[STAFF.medical[0]], tournamentId: S.T2, role: "ORGANIZER" })).status === 201, "assign other organiser");
    });
    await t.step("Registry: create, duplicate warning, verify (admins only)", page, async () => {
      const a = await admin.post("/api/admin/institutions", { op: "create", officialName: `Alpha World Peace University ${run}`, shortName: `AWPU${run}`, type: "UNIVERSITY", city: "Pune" });
      expect(a.status === 201, `create A ${a.status} ${JSON.stringify(a.body)}`);
      S.A = a.body.id;
      const dup = await admin.post("/api/admin/institutions", { op: "create", officialName: `Alpha World Peace University ${run} Pune`, type: "UNIVERSITY" });
      expect(dup.status === 409 && dup.body.candidates?.some((c) => c.id === S.A), `duplicate warning ${dup.status}`);
      S.B = (await admin.post("/api/admin/institutions", { op: "create", officialName: `Beta Technological University ${run}`, type: "UNIVERSITY", city: "Mumbai" })).body.id;
      expect((await org.post("/api/admin/institutions", { op: "create", officialName: "Should Not Exist", type: "COLLEGE" })).status === 403, "organiser can't create");
      for (const id of [S.A, S.B]) expect((await admin.post("/api/admin/institutions", { op: "status", id, to: "VERIFIED", method: "OFFICIAL_WEBSITE" })).status === 200, "verify");
    });
    await t.step("Representatives: invited accounts ask; nothing is granted until approved", page, async () => {
      for (const [who, c] of [["a", repA], ["b", repB]]) {
        const inv = await admin.post("/api/admin/users", { op: "invite", name: `Rep ${who.toUpperCase()} ${run}`, email: `rep-${who}-${run}@t.example`, role: "REPRESENTATIVE" });
        expect(inv.status === 201, `invite rep ${inv.status}`);
        await anon.post("/api/account/token", { op: "set-password", token: tokenOf(inv.body.link), password: "Repr3sentative" });
        expect(await c.signIn(`rep-${who}-${run}@t.example`, "Repr3sentative"), `rep ${who} sign-in`);
      }
      const ra = await repA.post("/api/portal", { op: "request", institutionId: S.A, repType: "SPORTS_OFFICER", fullName: "Rep A", designation: "Director of Sports", officialEmail: `dsa-${run}@alpha.example`, submit: true });
      const rb = await repB.post("/api/portal", { op: "request", institutionId: S.B, repType: "SPORTS_OFFICER", fullName: "Rep B", designation: "Sports Officer", officialEmail: `so-${run}@beta.example`, submit: true });
      expect(ra.status === 201 && rb.status === 201, "requests");
      S.repAReq = ra.body.id; S.repBReq = rb.body.id;
      expect((await repA.get(`/portal/institutions/${S.A}`)).status === 404, "no access before approval");
      expect((await repA.post("/api/admin/institutions", { op: "rep", id: S.repAReq, action: "APPROVE" })).status === 403, "can't approve own request");
      for (const id of [S.repAReq, S.repBReq]) expect((await admin.post("/api/admin/institutions", { op: "rep", id, action: "APPROVE" })).status === 200, "approve");
      expect((await repA.get(`/portal/institutions/${S.A}`)).status === 200, "own institution after approval");
    });
    await t.step("Isolation: A's representative can't open or change B by changing ids", page, async () => {
      expect((await repA.get(`/portal/institutions/${S.B}`)).status === 404, "B's page");
      expect((await repA.post("/api/portal", { op: "update-institution", id: S.B, city: "Hacked" })).status === 403, "B's profile");
      expect((await repA.post("/api/portal", { op: "start-delegation", tournamentId: S.T, institutionId: S.B })).status === 403, "B's delegation");
      expect((await repA.get("/admin/institutions")).status === 403 || (await repA.get("/admin/institutions")).text.includes("forbidden"), "admin registry");
      expect((await repA.post("/api/admin/institutions", { op: "status", id: S.B, to: "SUSPENDED", reason: "nope" })).status === 403, "admin API");
    });
    await t.step("Invitations: only this tournament's organisers; each institution sees only its own", page, async () => {
      const inv = await org.post(`/api/admin/tournaments/${S.T}/institutions`, { op: "invite", institutionIds: [S.A, S.B], deadline: "2030-01-01" });
      expect(inv.status === 200 && inv.body.invited.length === 2, `invite ${inv.status} ${JSON.stringify(inv.body)}`);
      expect(["NOT_CONFIGURED", "DEMO", "NO_RECIPIENT", "SENT"].includes(inv.body.emailStatus), "email status reported");
      expect((await otherOrg.post(`/api/admin/tournaments/${S.T}/institutions`, { op: "invite", institutionIds: [S.A] })).status === 403, "other tournament's organiser");
      expect((await repA.post(`/api/admin/tournaments/${S.T}/institutions`, { op: "invite", institutionIds: [S.A] })).status === 403, "representative");
      S.invA = (await db.tournamentInvitation.findFirst({ where: { tournamentId: S.T, institutionId: S.A } })).id;
      expect((await repB.post("/api/portal", { op: "respond", invitationId: S.invA, accept: false })).status === 404, "B can't answer A's invitation");
      const acc = await repA.post("/api/portal", { op: "respond", invitationId: S.invA, accept: true });
      expect(acc.status === 200 && acc.body.delegationId, "A accepts");
      S.delA = acc.body.delegationId;
    });
    await t.step("Delegation: complete, submit once; others can't see or edit it", page, async () => {
      expect((await repA.post("/api/portal", { op: "submit-delegation", id: S.delA, declaration: true })).status === 400, "incomplete refused");
      const up = await repA.post("/api/portal", { op: "update-delegation", id: S.delA, contactName: "Rep A", contactEmail: `dsa-${run}@alpha.example`, eventIds: [S.E], managers: [{ name: "Manager One", email: `m1-${run}@alpha.example` }] });
      expect(up.status === 200, `update ${up.status} ${JSON.stringify(up.body)}`);
      expect((await repA.post("/api/portal", { op: "submit-delegation", id: S.delA, declaration: true })).status === 200, "submit");
      expect((await repA.post("/api/portal", { op: "submit-delegation", id: S.delA, declaration: true })).status === 409, "double submit");
      expect((await repB.get(`/portal/delegations/${S.delA}`)).status === 404, "B can't open A's delegation");
      expect((await repB.post("/api/portal", { op: "update-delegation", id: S.delA, notes: "x" })).status === 404, "B can't edit it");
      expect((await otherOrg.get(`/admin/tournaments/${S.T}/delegations/${S.delA}`)).status !== 200, "other tournament's organiser can't open it");
    });
    await t.step("Documents: private, permission-checked downloads", page, async () => {
      const d = await repA.upload({ type: "DELEGATION_DECLARATION", delegationId: S.delA });
      expect(d.status === 409, "submitted delegation is locked for uploads");
      const priv = await repA.upload({ type: "INSTITUTION_PROOF", institutionId: S.A });
      expect(priv.status === 201, `private upload ${priv.status} ${JSON.stringify(priv.body)}`);
      const bad = await (async () => { const fd = new FormData(); fd.set("type", "OTHER"); fd.set("institutionId", S.A); fd.set("file", new Blob([Buffer.from("MZ\x90\x00 not allowed binary")]), "x.exe"); return fetch(`${BASE}/api/institution-docs`, { method: "POST", body: fd }); })();
      expect(bad.status === 401, "anonymous upload refused");
      expect((await repA.get(`/api/institution-docs/${priv.body.id}`)).status === 200, "owner institution opens it");
      expect((await repB.get(`/api/institution-docs/${priv.body.id}`)).status === 404, "other institution");
      expect((await org.get(`/api/institution-docs/${priv.body.id}`)).status === 404, "organisers don't get institutions' private documents");
      expect((await anon.get(`/api/institution-docs/${priv.body.id}`)).status === 401, "anonymous");
      // A delegation document (uploaded while correction is requested) is visible to this tournament's organiser only.
      expect((await org.post(`/api/admin/tournaments/${S.T}/institutions`, { op: "review", delegationId: S.delA, action: "REQUEST_CORRECTION", reason: "Please attach the declaration" })).status === 200, "request correction");
      const dd = await repA.upload({ type: "DELEGATION_DECLARATION", delegationId: S.delA });
      expect(dd.status === 201, `delegation upload ${dd.status}`);
      expect((await org.get(`/api/institution-docs/${dd.body.id}`)).status === 200, "organiser opens delegation document");
      expect((await otherOrg.get(`/api/institution-docs/${dd.body.id}`)).status === 404, "other tournament's organiser");
      S.doc = dd.body.id;
    });
    await t.step("Review: correction loop and approval; reviewers of other tournaments refused", page, async () => {
      expect((await repA.post("/api/portal", { op: "submit-delegation", id: S.delA, declaration: true })).status === 200, "resubmit");
      expect((await otherOrg.post(`/api/admin/tournaments/${S.T2}/institutions`, { op: "review", delegationId: S.delA, action: "APPROVE" })).status === 404, "wrong tournament in URL");
      expect((await org.post(`/api/admin/tournaments/${S.T}/institutions`, { op: "review", delegationId: S.delA, action: "REJECT" })).status === 400, "reason required");
      expect((await org.post(`/api/admin/tournaments/${S.T}/institutions`, { op: "review", delegationId: S.delA, action: "APPROVE" })).status === 200, "approve");
      const d = await db.delegation.findUnique({ where: { id: S.delA } });
      expect(d.status === "APPROVED", `status ${d.status}`);
    });
    await t.step("Revocation ends access within the same session", page, async () => {
      expect((await repB.get(`/portal/institutions/${S.B}`)).status === 200, "before");
      expect((await admin.post("/api/admin/institutions", { op: "rep", id: S.repBReq, action: "REVOKE", note: "Left the institution" })).status === 200, "revoke");
      expect((await repB.get(`/portal/institutions/${S.B}`)).status === 404, "after");
    });
    await t.step("Screens: registry, profile, tournament delegations, portal", page, async () => {
      await staffLogin(page, "admin", "/admin");
      await go(page, `/admin/institutions?q=${encodeURIComponent(`Alpha World Peace University ${run}`)}`);
      expect(await hasText(page, `Alpha World Peace University ${run}`), "registry row");
      for (const tab of ["overview", "representatives", "documents", "delegations", "tournaments", "participants", "history", "merge", "edit"]) {
        await go(page, `/admin/institutions/${S.A}?tab=${tab}`);
        expect(!(await hasText(page, "Something went wrong")), `tab ${tab} broke`);
      }
      expect(await hasText(page, "Save changes"), "edit form");
      await go(page, `/admin/tournaments/${S.T}/institutions`);
      expect(await hasText(page, "Invite institutions") && await hasText(page, `Beta Technological University ${run}`), "tournament page");
      await go(page, `/admin/tournaments/${S.T}/delegations/${S.delA}`);
      expect(await hasText(page, "Manager One") && await hasText(page, "History"), "delegation page");
      await go(page, "/admin/institutions/requests?status=");
      expect(await hasText(page, "Rep A"), "requests page");
      await go(page, "/admin/institutions/names");
      expect(await hasText(page, "Names in older records"), "names page");
    });
  } finally {
    await page.close();
    await db.$disconnect();
  }
  return t.results;
}

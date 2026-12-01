// Registration management over real HTTP (Part 5): athlete registration, privacy, review, capacity, deadline, export,
// documents and receipts; then the screens.
import { PrismaClient } from "@prisma/client";
import { BASE, STAFF, go, hasText, newPage, staffLogin, suite } from "./helpers.mjs";

const db = new PrismaClient({ datasources: { db: { url: process.env.E2E_DATABASE_URL ?? "file:./e2e.db" } } }); // test setup lookups only
const run = Date.now().toString(36);
const day = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const local = (n) => new Date(Date.now() + n * 86_400_000 + 5.5 * 3600_000).toISOString().slice(0, 16);
const PDF = Buffer.from("%PDF-1.4\n% e2e registration document\n%%EOF\n");

function client() {
  const jar = new Map();
  const keep = (res) => { for (const c of res.headers.getSetCookie?.() ?? []) { const [pair] = c.split(";"); const i = pair.indexOf("="); jar.set(pair.slice(0, i), pair.slice(i + 1)); } };
  const cookie = () => [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
  const auth = async (provider, fields) => {
    const c = await fetch(`${BASE}/api/auth/csrf`, { headers: { cookie: cookie() } }); keep(c);
    const { csrfToken } = await c.json();
    const res = await fetch(`${BASE}/api/auth/callback/${provider}`, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded", cookie: cookie() }, body: new URLSearchParams({ csrfToken, ...fields, json: "true" }) });
    keep(res);
    return [...jar.keys()].some((k) => k.endsWith("next-auth.session-token"));
  };
  return {
    signIn: (email, password) => auth("staff", { email, password }),
    async signInStudent(mobile) {
      const r = await fetch(`${BASE}/api/otp/send`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ path: "LOGIN", channel: "SMS", mobile }) });
      const { challengeId, demoCode } = await r.json();
      if (!demoCode) throw new Error("demo OTP not available");
      return auth("student-otp", { challengeId, code: demoCode });
    },
    async post(path, body) { const res = await fetch(`${BASE}${path}`, { method: "POST", headers: { "content-type": "application/json", cookie: cookie() }, body: JSON.stringify(body) }); keep(res); return { status: res.status, body: await res.json().catch(() => ({})) }; },
    async get(path) { const res = await fetch(`${BASE}${path}`, { redirect: "manual", headers: { cookie: cookie() } }); keep(res); return { status: res.status, type: res.headers.get("content-type") ?? "", text: await res.text() }; },
    async upload(path, fields) { const fd = new FormData(); fd.set("file", new Blob([PDF], { type: "application/pdf" }), "proof.pdf"); for (const [k, v] of Object.entries(fields)) fd.set(k, v); const res = await fetch(`${BASE}${path}`, { method: "POST", headers: { cookie: cookie() }, body: fd }); keep(res); return { status: res.status, body: await res.json().catch(() => ({})) }; },
  };
}
const expect = (cond, msg) => { if (!cond) throw new Error(msg); };

export async function registrationsSuite(browser) {
  const t = suite("registrations");
  const page = await newPage(browser);
  const admin = client(), org = client(), other = client(), anon = client(), stuA = client(), stuB = client();
  const S = {};
  const L = (id) => `/api/admin/tournaments/${id}/lifecycle`;
  const E = () => `/api/admin/tournaments/${S.T}/settings`;
  const R = () => `/api/admin/tournaments/${S.T}/registrations`;
  try {
    await t.step("Setup: tournament with settings-driven registration, open", page, async () => {
      expect(await admin.signIn(...STAFF.admin) && await org.signIn(...STAFF.official) && await other.signIn(...STAFF.medical), "staff sign-ins");
      const students = await db.student.findMany({ where: { status: "APPROVED", mobileVerified: true, mobile: { not: null } }, select: { id: true, mobile: true }, orderBy: { mobile: "asc" }, take: 2 });
      expect(students.length === 2, "two demo athletes");
      [S.a, S.b] = students;
      expect(await stuA.signInStudent(S.a.mobile) && await stuB.signInStudent(S.b.mobile), "athlete sign-ins");
      const c = await admin.post(L("new"), { op: "wizard", step: 1, data: { name: `E2E Registration Cup ${run}`, season: "2026-27", category: "CHAMPIONSHIP" } });
      S.T = c.body.id;
      await admin.post(L(S.T), { op: "wizard", step: 2, data: { scope: "INTER_UNIVERSITY" } });
      await admin.post(L(S.T), { op: "wizard", step: 3, data: { startDate: day(30), endDate: day(32), registrationOpensAt: local(-1), registrationClosesAt: local(20), timezone: "Asia/Kolkata" } });
      const sport = await db.sport.findFirst({ where: { isTeam: false, active: true, isWeightCategory: false } });
      for (const name of ["Open", "Final spot"]) expect((await admin.post(E(), { op: "add-event", sportId: sport.id, name: `${name} ${run}`, gender: "MIXED" })).status === 201, "event");
      const evs = await db.event.findMany({ where: { tournamentId: S.T }, orderBy: { createdAt: "asc" } });
      [S.ev, S.evSmall] = evs.map((e) => e.id);
      expect((await admin.post(E(), { op: "event", eventId: S.evSmall, maxEntries: 1 })).status === 200, "capacity 1");
      const orgId = (await db.staffUser.findUnique({ where: { email: STAFF.official[0] } })).id;
      expect((await admin.post(L(S.T), { op: "assign-staff", staffId: orgId, role: "ORGANIZER" })).status === 201, "organiser");
      expect((await org.post(E(), { op: "section", section: "registration", data: { modes: ["INDIVIDUAL"], waitlistEnabled: true, approvalSteps: ["ORGANISER"] } })).status === 200, "registration settings");
      expect((await org.post(E(), { op: "form-field", key: "shirt", label: "Shirt size", fieldType: "SELECT", options: "S\nM\nL", required: true })).status === 200, "form field");
      expect((await org.post(E(), { op: "requirement", kind: "DOCUMENT", name: "Enrolment proof", appliesTo: "PARTICIPANT", mandatory: true })).status === 200, "document requirement");
      expect((await org.post(E(), { op: "requirement", kind: "DECLARATION", name: "Fair play declaration", appliesTo: "PARTICIPANT", mandatory: true })).status === 200, "declaration");
      const p = await org.post(E(), { op: "publish" });
      expect(p.status === 200, `publish settings ${p.status} ${JSON.stringify(p.body)}`);
      expect((await admin.post(L(S.T), { op: "publish" })).status === 200, "publish tournament");
      expect((await admin.post(L(S.T), { op: "visibility", visibility: "PUBLIC", reason: "Open to the public" })).status === 200, "public");
      expect((await admin.post(L(S.T), { op: "open-registration" })).status === 200, "open registration");
      const reqs = await db.tournamentRequirement.findMany({ where: { tournamentId: S.T } });
      S.doc = reqs.find((r) => r.kind === "DOCUMENT").id;
      S.decl = reqs.find((r) => r.kind === "DECLARATION").id;
    });
    await t.step("Athlete: start, dynamic form, document, declaration, submit (not approved), receipt", page, async () => {
      expect((await anon.post("/api/registrations", { op: "start", eventId: S.ev })).status === 401, "anonymous refused");
      const st = await stuA.post("/api/registrations", { op: "start", eventId: S.ev });
      expect(st.status === 201, `start ${st.status} ${JSON.stringify(st.body)}`);
      S.r = st.body.id;
      expect((await stuA.post("/api/registrations", { op: "start", eventId: S.ev })).body.id === S.r, "same draft, no duplicate");
      expect((await stuA.post("/api/registrations", { op: "answers", kind: "entry", id: S.r, answers: { shirt: "XXL" } })).status === 400, "option validated");
      expect((await stuA.post("/api/registrations", { op: "answers", kind: "entry", id: S.r, answers: { shirt: "M" } })).status === 200, "answer saved");
      expect((await stuA.post("/api/registrations", { op: "submit", kind: "entry", id: S.r })).status === 400, "missing document blocks submission");
      expect((await stuA.upload(`/api/registrations/entry/${S.r}/documents`, { requirementId: S.doc })).status === 201, "upload");
      expect((await stuA.post("/api/registrations", { op: "declare", kind: "entry", id: S.r, requirementId: S.decl })).status === 200, "declaration");
      const sub = await stuA.post("/api/registrations", { op: "submit", kind: "entry", id: S.r });
      expect(sub.status === 200 && sub.body.status === "PENDING_REVIEW", `submitted, waiting for review: ${JSON.stringify(sub.body)}`);
      expect((await stuA.post("/api/registrations", { op: "submit", kind: "entry", id: S.r })).status === 409, "double submission refused");
      const rc = await stuA.get(`/api/registrations/entry/${S.r}/receipt`);
      expect(rc.status === 200 && rc.type.includes("pdf"), "receipt PDF");
    });
    await t.step("Privacy: another athlete, other staff and anonymous callers can't see or change it", page, async () => {
      expect((await stuB.post("/api/registrations", { op: "answers", kind: "entry", id: S.r, answers: { shirt: "S" } })).status === 404, "other athlete can't edit");
      expect((await stuB.get(`/api/registrations/entry/${S.r}/receipt`)).status === 404, "other athlete can't get the receipt");
      expect((await stuB.get(`/registrations/${S.r}`)).status === 404, "other athlete's page: not found");
      const docId = (await db.registrationDocument.findFirst({ where: { registrationId: S.r } })).id;
      expect((await stuA.get(`/api/registration-docs/${docId}`)).status === 200, "owner opens the document");
      expect((await stuB.get(`/api/registration-docs/${docId}`)).status === 404, "other athlete can't open it");
      expect((await anon.get(`/api/registration-docs/${docId}`)).status === 401, "no public link");
      expect((await other.get(R())).status === 404, "staff of other tournaments: not found");
      expect((await other.post(R(), { op: "approve", kind: "entry", id: S.r })).status === 404, "and can't approve");
    });
    await t.step("Review: organiser sees it, rejection needs a reason, approval recorded", page, async () => {
      const list = JSON.parse((await org.get(R())).text);
      expect(list.rows.some((r) => r.id === S.r && r.status === "PENDING_REVIEW"), "in the review list");
      expect((await org.post(R(), { op: "reject", kind: "entry", id: S.r, reason: "" })).status === 400, "reason required");
      const a = await org.post(R(), { op: "approve", kind: "entry", id: S.r, notes: "Checked" });
      expect(a.status === 200, `approve ${a.status} ${JSON.stringify(a.body)}`);
      expect((await db.registration.findUnique({ where: { id: S.r } })).status === "APPROVED", "approved");
      expect((await db.registrationHistory.count({ where: { registrationId: S.r } })) >= 4, "history kept");
    });
    await t.step("Capacity: the last place goes to one athlete, the next is waitlisted", page, async () => {
      const go1 = async (c) => { const s = await c.post("/api/registrations", { op: "start", eventId: S.evSmall }); await c.post("/api/registrations", { op: "answers", kind: "entry", id: s.body.id, answers: { shirt: "S" } }); await c.upload(`/api/registrations/entry/${s.body.id}/documents`, { requirementId: S.doc }); await c.post("/api/registrations", { op: "declare", kind: "entry", id: s.body.id, requirementId: S.decl }); return s.body.id; };
      const [x, y] = [await go1(stuA), await go1(stuB)];
      const [rx, ry] = await Promise.all([stuA.post("/api/registrations", { op: "submit", kind: "entry", id: x }), stuB.post("/api/registrations", { op: "submit", kind: "entry", id: y })]);
      const results = [rx.body, ry.body];
      expect(rx.status === 200 && ry.status === 200, "both accepted as submissions");
      expect(results.filter((r) => r.waitlisted).length === 1 && results.filter((r) => r.status === "PENDING_REVIEW").length === 1, `one place, one waitlisted: ${JSON.stringify(results)}`);
    });
    await t.step("Deadline: once registration closes, the API refuses new registrations", page, async () => {
      expect((await admin.post(L(S.T), { op: "close-registration" })).status === 200, "close registration");
      const extra = await admin.post(E(), { op: "add-event", sportId: (await db.event.findUnique({ where: { id: S.ev } })).sportId, name: `Late ${run}`, gender: "MIXED" });
      const r = await stuB.post("/api/registrations", { op: "start", eventId: extra.body.id });
      expect(r.status === 409, `refused after the deadline (${r.status})`);
    });
    await t.step("Export: organiser downloads CSV; others can't", page, async () => {
      const c = await org.get(`${R()}?export=csv&status=EVERYTHING`);
      expect(c.status === 200 && c.type.includes("text/csv") && c.text.includes("Reference"), "CSV");
      expect(!c.text.includes("registration-docs"), "no document links");
      expect((await other.get(`${R()}?export=csv`)).status === 404, "other staff refused");
    });
    await t.step("Screens: athlete registrations, review list and detail", page, async () => {
      await staffLogin(page, "admin", "/admin");
      await go(page, `/admin/tournaments/${S.T}/registrations`);
      expect(await hasText(page, "Registrations") && !(await hasText(page, "Something went wrong")), "review list");
      await go(page, `/admin/tournaments/${S.T}/registrations/entry/${S.r}`);
      expect(await hasText(page, "Status history") && await hasText(page, "Approved"), "review detail");
      await go(page, `/admin/tournaments/${S.T}/settings?tab=registration`);
      expect(await hasText(page, "Registration form") && await hasText(page, "Shirt size"), "form builder");
    });
  } finally {
    await page.close();
    await db.$disconnect();
  }
  return t.results;
}

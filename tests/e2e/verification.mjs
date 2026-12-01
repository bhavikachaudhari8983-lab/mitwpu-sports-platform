// Verification & eligibility over real HTTP (Part 6): a case built from the tournament's rules, an officer asking for a
// correction, the athlete re-uploading and responding, verification, eligibility; permissions, export; screens.
import { PrismaClient } from "@prisma/client";
import { BASE, STAFF, go, hasText, newPage, staffLogin, suite } from "./helpers.mjs";

const db = new PrismaClient({ datasources: { db: { url: process.env.E2E_DATABASE_URL ?? "file:./e2e.db" } } }); // test setup lookups only
const run = Date.now().toString(36);
const day = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const local = (n) => new Date(Date.now() + n * 86_400_000 + 5.5 * 3600_000).toISOString().slice(0, 16);
const PDF = Buffer.from("%PDF-1.4\n% e2e verification\n%%EOF\n");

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
    async upload(path, fields) { const fd = new FormData(); fd.set("file", new Blob([PDF], { type: "application/pdf" }), "enrolment.pdf"); for (const [k, v] of Object.entries(fields)) fd.set(k, v); const res = await fetch(`${BASE}${path}`, { method: "POST", headers: { cookie: cookie() }, body: fd }); keep(res); return { status: res.status, body: await res.json().catch(() => ({})) }; },
  };
}
const expect = (cond, msg) => { if (!cond) throw new Error(msg); };

export async function verificationSuite(browser) {
  const t = suite("verification");
  const page = await newPage(browser);
  const admin = client(), org = client(), officer = client(), outsider = client(), stuA = client(), stuB = client();
  const S = {};
  const L = (id) => `/api/admin/tournaments/${id}/lifecycle`;
  const E = () => `/api/admin/tournaments/${S.T}/settings`;
  const V = "/api/verification";
  const line = async (key) => (await db.verificationRequirement.findFirst({ where: { caseId: S.case, key } }));
  try {
    await t.step("Setup: tournament with rules (age on a cut-off, a document), an officer, registration open", page, async () => {
      expect(await admin.signIn(...STAFF.admin) && await org.signIn(...STAFF.official) && await officer.signIn(...STAFF.coach) && await outsider.signIn(...STAFF.medical), "staff sign-ins");
      const students = await db.student.findMany({ where: { status: "APPROVED", mobileVerified: true, mobile: { not: null }, dob: { not: null } }, select: { id: true, mobile: true }, orderBy: { mobile: "desc" }, take: 2 });
      [S.a, S.b] = students;
      expect(await stuA.signInStudent(S.a.mobile) && await stuB.signInStudent(S.b.mobile), "athlete sign-ins");
      const c = await admin.post(L("new"), { op: "wizard", step: 1, data: { name: `E2E Verification Cup ${run}`, season: "2026-27", category: "CHAMPIONSHIP" } });
      S.T = c.body.id;
      await admin.post(L(S.T), { op: "wizard", step: 2, data: { scope: "INTER_UNIVERSITY" } });
      await admin.post(L(S.T), { op: "wizard", step: 3, data: { startDate: day(30), endDate: day(32), registrationOpensAt: local(-1), registrationClosesAt: local(20), timezone: "Asia/Kolkata" } });
      const sport = await db.sport.findFirst({ where: { isTeam: false, active: true, isWeightCategory: false } });
      expect((await admin.post(E(), { op: "add-event", sportId: sport.id, name: `Open ${run}`, gender: "MIXED" })).status === 201, "event");
      S.ev = (await db.event.findFirst({ where: { tournamentId: S.T } })).id;
      const ids = Object.fromEntries((await db.staffUser.findMany({ where: { email: { in: [STAFF.official[0], STAFF.coach[0]] } } })).map((u) => [u.email, u.id]));
      expect((await admin.post(L(S.T), { op: "assign-staff", staffId: ids[STAFF.official[0]], role: "ORGANIZER" })).status === 201, "organiser");
      expect((await admin.post(L(S.T), { op: "assign-staff", staffId: ids[STAFF.coach[0]], role: "VERIFICATION_OFFICER" })).status === 201, "verification officer");
      expect((await org.post(E(), { op: "section", section: "registration", data: { modes: ["INDIVIDUAL"], institutionConfirmation: "NOT_REQUIRED" } })).status === 200, "registration settings");
      expect((await org.post(E(), { op: "criterion", name: "Age 15–40 on the cut-off", category: "AGE", kind: "AGE_RANGE", params: { minAge: 15, maxAge: 40, cutoffDate: day(29) }, validationMethod: "AUTOMATIC", verifier: "VERIFICATION_OFFICER", ruleSource: "Organiser's rules s.2" })).status === 200, "age criterion");
      expect((await org.post(E(), { op: "requirement", kind: "DOCUMENT", name: "Enrolment proof", appliesTo: "PARTICIPANT", mandatory: true })).status === 200, "document requirement");
      expect((await org.post(E(), { op: "publish" })).status === 200, "publish settings");
      expect((await admin.post(L(S.T), { op: "publish" })).status === 200 && (await admin.post(L(S.T), { op: "visibility", visibility: "PUBLIC", reason: "Open to the public" })).status === 200 && (await admin.post(L(S.T), { op: "open-registration" })).status === 200, "tournament open");
      S.doc = (await db.tournamentRequirement.findFirst({ where: { tournamentId: S.T, kind: "DOCUMENT" } })).id;
    });
    await t.step("Athlete submits; a case opens from the rules, eligibility pending with reasons", page, async () => {
      const st = await stuA.post("/api/registrations", { op: "start", eventId: S.ev });
      S.r = st.body.id;
      expect((await stuA.upload(`/api/registrations/entry/${S.r}/documents`, { requirementId: S.doc })).status === 201, "upload");
      expect((await stuA.post("/api/registrations", { op: "submit", kind: "entry", id: S.r })).status === 200, "submit");
      const c = await db.verificationCase.findFirst({ where: { tournamentId: S.T, studentId: S.a.id }, include: { requirements: true } });
      expect(c, "case created");
      S.case = c.id;
      expect(c.requirements.some((r) => r.key === `R:${S.doc}`) && c.requirements.some((r) => r.kind === "AGE_RANGE"), "checklist from the rules");
      expect(c.eligibility === "PENDING" && JSON.parse(c.reasons).some((x) => x.startsWith("Enrolment proof")), `pending with reasons: ${c.reasons}`);
    });
    await t.step("Officer asks for a correction; the athlete re-uploads and responds; officer verifies → eligible", page, async () => {
      const doc = await line(`R:${S.doc}`);
      expect((await officer.post(V, { op: "decide", caseId: S.case, requirementId: doc.id, decision: "NEEDS_CORRECTION", comments: "" })).status === 400, "comment required");
      expect((await officer.post(V, { op: "decide", caseId: S.case, requirementId: doc.id, decision: "NEEDS_CORRECTION", comments: "The seal is not visible" })).status === 200, "needs correction");
      expect((await line(`R:${S.doc}`)).status === "NEEDS_CORRECTION", "line needs correction");
      expect((await stuA.upload(`/api/registrations/entry/${S.r}/documents`, { requirementId: S.doc })).status === 201, "re-upload while in review");
      expect((await stuA.post(V, { op: "respond", caseId: S.case, requirementId: doc.id, response: "New scan with the seal" })).status === 200, "response");
      const age = await line("C:" + (await db.tournamentCriterion.findFirst({ where: { tournamentId: S.T } })).id);
      expect((await officer.post(V, { op: "decide", caseId: S.case, requirementId: age.id, decision: "INELIGIBLE", comments: "Looks older" })).status === 403, "officer can't overrule an automatic result");
      expect((await officer.post(V, { op: "decide", caseId: S.case, requirementId: doc.id, decision: "VERIFIED" })).status === 200, "verified");
      const c = await db.verificationCase.findUnique({ where: { id: S.case } });
      expect(c.eligibility === "ELIGIBLE", `eligible: ${c.eligibility} ${c.reasons}`);
      expect((await db.verificationReview.count({ where: { caseId: S.case } })) >= 5, "history kept");
      expect((await db.registrationDocument.count({ where: { registrationId: S.r, status: "REPLACED" } })) === 1, "old file kept");
    });
    await t.step("Permissions: participants, other athletes and other staff can't decide or see the case", page, async () => {
      const doc = await line(`R:${S.doc}`);
      expect((await stuA.post(V, { op: "decide", caseId: S.case, requirementId: doc.id, decision: "VERIFIED" })).status === 404, "participant can't approve their own");
      expect((await stuB.post(V, { op: "respond", caseId: S.case, requirementId: doc.id, response: "Not mine" })).status === 404, "another athlete");
      expect((await outsider.post(V, { op: "decide", caseId: S.case, requirementId: doc.id, decision: "REJECTED", comments: "Not my tournament" })).status === 404, "unassigned staff");
      expect((await outsider.get(`/api/admin/tournaments/${S.T}/verification`)).status === 404, "unassigned staff: dashboard data");
      expect((await officer.post(V, { op: "exempt", caseId: S.case, reason: "Committee decision" })).status === 403, "officer can't exempt");
    });
    await t.step("Report: officer exports CSV; no documents or dates of birth", page, async () => {
      const r = await officer.get(`/api/admin/tournaments/${S.T}/verification?export=csv`);
      expect(r.status === 200 && r.type.includes("text/csv") && r.text.includes("Eligibility"), "CSV");
      const dob = (await db.student.findUnique({ where: { id: S.a.id } })).dob;
      expect(!r.text.includes(dob) && !r.text.includes("registration-docs"), "no DOB, no document links");
      expect((await outsider.get(`/api/admin/tournaments/${S.T}/verification?export=csv`)).status === 404, "outsider refused");
    });
    await t.step("Screens: dashboard, case page, athlete's verification panel", page, async () => {
      await staffLogin(page, "admin", "/admin");
      await go(page, `/admin/tournaments/${S.T}/verification`);
      expect(await hasText(page, "Verification & eligibility") && await hasText(page, "Institution confirmation pending"), "dashboard");
      await go(page, `/admin/tournaments/${S.T}/verification/${S.case}`);
      expect(await hasText(page, "Checklist") && await hasText(page, "Eligible") && await hasText(page, "History"), "case page");
      const mine = await stuA.get(`/registrations/${S.r}`);
      expect(mine.status === 200 && mine.text.includes("Verification &amp; eligibility") && mine.text.includes("Eligible"), "athlete sees their verification and eligibility");
      expect((await stuB.get(`/registrations/${S.r}`)).status === 404, "another athlete: not found");
    });
  } finally {
    await page.close();
    await db.$disconnect();
  }
  return t.results;
}

// Tournament lifecycle over real HTTP (Part 3): wizard, publish, registration, dates, postponement, pause / resume,
// completion, archive / reopen, visibility of the public page, and scope (organisers of other tournaments, wrong ids,
// anonymous callers). Then the screens: list, wizard, dashboard and a workflow page in a browser.
import { PrismaClient } from "@prisma/client";
import { BASE, STAFF, click, go, hasText, newPage, staffLogin, suite, waitText } from "./helpers.mjs";

const run = Date.now().toString(36);
const db = new PrismaClient({ datasources: { db: { url: process.env.E2E_DATABASE_URL ?? "file:./e2e.db" } } });
const day = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const local = (n) => new Date(Date.now() + n * 86_400_000 + 5.5 * 3600_000).toISOString().slice(0, 16);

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
    async get(path) { const res = await fetch(`${BASE}${path}`, { redirect: "manual", headers: { cookie: cookie() } }); keep(res); return { status: res.status, type: res.headers.get("content-type"), text: await res.text() }; },
    async upload(path, fd) { const res = await fetch(`${BASE}${path}`, { method: "POST", headers: { cookie: cookie() }, body: fd }); keep(res); return { status: res.status, body: await res.json().catch(() => ({})) }; },
  };
}
const expect = (cond, msg) => { if (!cond) throw new Error(msg); };

export async function lifecycleSuite(browser) {
  const t = suite("lifecycle");
  const page = await newPage(browser);
  const admin = client(), org = client(), other = client(), anon = client();
  const S = {};
  const L = (id = S.T) => `/api/admin/tournaments/${id}/lifecycle`;
  try {
    await t.step("Wizard over HTTP: admins create drafts; others can't", page, async () => {
      expect(await admin.signIn(...STAFF.admin) && await org.signIn(...STAFF.official) && await other.signIn(...STAFF.medical), "sign-ins");
      expect((await org.post(L("new"), { op: "wizard", step: 1, data: { name: `E2E Cup ${run}`, season: "2026-27" } })).status === 403, "official can't create");
      expect((await anon.post(L("new"), { op: "wizard", step: 1, data: { name: "x", season: "2026-27" } })).status === 401, "anonymous");
      const sport = await db.sport.findFirst({ where: { active: true } });
      const venue = await db.venue.findFirst({ where: { active: true } });
      const c = await admin.post(L("new"), { op: "wizard", step: 1, data: { name: `E2E Lifecycle Cup ${run}`, season: "2026-27", category: "CHAMPIONSHIP", sportIds: [sport.id] } });
      expect(c.status === 201 && c.body.id, `create ${c.status} ${JSON.stringify(c.body)}`);
      S.T = c.body.id;
      expect((await admin.post(L(), { op: "wizard", step: 3, data: { startDate: day(20), endDate: day(18) } })).status === 400, "end before start");
      for (const [step, data] of [[2, { scope: "INTER_UNIVERSITY", competitionType: "TEAM", governingBody: "AIU" }], [3, { startDate: day(20), endDate: day(22), registrationOpensAt: local(-1), registrationClosesAt: local(10), timezone: "Asia/Kolkata" }], [4, { primaryVenueId: venue?.id ?? null }], [6, { visibility: "PUBLIC" }]]) {
        const r = await admin.post(L(), { op: "wizard", step, data });
        expect(r.status === 200, `step ${step}: ${r.status} ${JSON.stringify(r.body)}`);
      }
      expect((await admin.post(L(), { op: "add-event", sportId: sport.id, name: "Open", gender: "MIXED" })).status === 201, "event");
      const ids = Object.fromEntries((await db.staffUser.findMany({ where: { email: { in: [STAFF.official[0], STAFF.medical[0]] } } })).map((u) => [u.email, u.id]));
      expect((await admin.post(L(), { op: "assign-staff", staffId: ids[STAFF.official[0]], role: "ORGANIZER" })).status === 201, "organiser");
      const c2 = await admin.post(L("new"), { op: "wizard", step: 1, data: { name: `E2E Other Cup ${run}`, season: "2026-27", category: "LEAGUE" } });
      S.T2 = c2.body.id;
      expect((await admin.post(L(S.T2), { op: "assign-staff", staffId: ids[STAFF.medical[0]], role: "ORGANIZER" })).status === 201, "other organiser");
    });
    await t.step("Scope: another tournament's organiser can't see or change this one", page, async () => {
      for (const body of [{ op: "publish" }, { op: "change-dates", endDate: day(23), reason: "Trying to change it" }, { op: "pause", category: "WEATHER", reason: "Not my tournament" }, { op: "visibility", visibility: "PRIVATE" }]) {
        const r = await other.post(L(), body);
        expect(r.status === 404, `${body.op} by other organiser gave ${r.status}`);
      }
      expect((await other.get(`/admin/tournaments/${S.T}`)).status !== 200, "dashboard of another tournament");
    });
    await t.step("Publish, registration, date change with history", page, async () => {
      expect((await org.post(L(), { op: "publish" })).status === 200, "publish");
      const png = () => { const fd = new FormData(); fd.set("kind", "logo"); fd.set("file", new Blob([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82])], { type: "image/png" }), "logo.png"); return fd; };
      expect((await other.upload(`/api/admin/tournaments/${S.T}/image`, png())).status === 404, "other organiser can't upload");
      const up = await org.upload(`/api/admin/tournaments/${S.T}/image`, png());
      expect(up.status === 201, `upload ${up.status} ${JSON.stringify(up.body)}`);

      expect((await org.post(L(), { op: "open-registration" })).status === 200, "open registration");
      expect((await org.post(L(), { op: "change-dates", endDate: day(23), reason: "" })).status === 400, "reason required");
      const r = await org.post(L(), { op: "change-dates", endDate: day(23), reason: "Extra day for finals", acknowledgeConflicts: true });
      expect(r.status === 200, `change dates ${r.status} ${JSON.stringify(r.body)}`);
      expect((await db.tournamentActivity.count({ where: { tournamentId: S.T, category: "DATE", field: "endDate", oldValue: day(22) } })) === 1, "old date kept");
      expect((await org.post(L(), { op: "close-registration" })).status === 200, "close registration");
    });
    await t.step("Postpone without a date, confirm later, resume; public page shows it", page, async () => {
      const p = await org.post(L(), { op: "postpone", reason: "Venue flooded after rain" });
      expect(p.status === 200 && p.body.notification, `postpone ${p.status}`);
      expect(["NOT_CONFIGURED", "DEMO", "NO_RECIPIENTS", "FAILED", "SENT"].includes(p.body.notification.institutionEmailStatus), "email status reported honestly");
      const slug = (await db.tournament.findUnique({ where: { id: S.T } })).slug;
      S.slug = slug;
      expect((await anon.get(`/tournaments/${slug}`)).text.includes("postponed"), "public notice");
      expect((await org.post(L(), { op: "resume-postponed" })).status === 409, "needs confirmed dates");
      expect((await org.post(L(), { op: "confirm-dates", startDate: day(30), endDate: day(32), reason: "New slot booked", acknowledgeConflicts: true })).status === 200, "confirm dates");
      expect((await org.post(L(), { op: "resume-postponed" })).status === 200, "resume");
      const tt = await db.tournament.findUnique({ where: { id: S.T } });
      expect(tt.startDate === day(30) && tt.status === "REGISTRATION_CLOSED", `after resume: ${tt.status} ${tt.startDate}`);
      expect((await db.tournamentPostponement.findFirst({ where: { tournamentId: S.T } })).previousStartDate === day(20), "original date kept");
    });
    await t.step("Pause only in progress; resume; complete; organisers can't archive or reopen", page, async () => {
      expect((await org.post(L(), { op: "pause", category: "WEATHER", reason: "Lightning nearby" })).status === 409, "not in progress yet");
      expect((await admin.post(L(), { op: "advance", to: "TOURNAMENT_IN_PROGRESS", reason: "Entries verified on paper" })).status === 200, "start (admin skip)");
      expect((await org.post(L(), { op: "pause", category: "WEATHER", reason: "Lightning nearby" })).status === 200, "pause");
      expect((await anon.get(`/tournaments/${S.slug}`)).text.includes("paused"), "public shows pause");
      expect((await org.post(L(), { op: "resume", notes: "All clear" })).status === 200, "resume");
      expect((await org.post(L(), { op: "complete", confirm: false })).status === 400, "confirmation required");
      expect((await org.post(L(), { op: "complete", confirm: true })).status === 200, "complete");
      expect((await org.post(L(), { op: "archive", confirm: true })).status === 403, "organiser can't archive");
      expect((await admin.post(L(), { op: "archive", confirm: true })).status === 200, "admin archives");
      expect((await org.post(L(), { op: "reopen", reason: "Correct a result" })).status === 403, "organiser can't reopen");
      expect((await admin.post(L(), { op: "reopen", reason: "Correct a result please" })).status === 200, "admin reopens");
    });
    await t.step("Visibility decides the public page; private documents never become public", page, async () => {
      expect((await admin.post(L(), { op: "visibility", visibility: "PRIVATE", reason: "Hide for now" })).status === 200, "private");
      expect((await anon.get(`/tournaments/${S.slug}`)).status === 404, "private page hidden");
      expect((await admin.post(L(), { op: "visibility", visibility: "PUBLIC" })).status === 200, "public");
      expect((await anon.get(`/tournaments/${S.slug}`)).status === 200, "public page visible");
    });
    await t.step("Scheduled jobs refuse callers without the secret; the logo is shown only while the tournament is visible", page, async () => {
      expect((await anon.get("/api/cron/lifecycle")).status === 401, "cron without secret");
      const pub = await anon.get(`/api/tournament-image/${S.T}?kind=logo`);
      expect(pub.status === 200 && pub.type === "image/png", `public logo ${pub.status} ${pub.type}`);
      expect((await admin.post(L(), { op: "visibility", visibility: "PRIVATE" })).status === 200, "private");
      expect((await anon.get(`/api/tournament-image/${S.T}?kind=logo`)).status === 404, "hidden from the public while private");
      expect((await org.get(`/api/tournament-image/${S.T}?kind=logo`)).status === 200, "still visible to its staff");
      expect((await admin.post(L(), { op: "visibility", visibility: "PUBLIC" })).status === 200, "public again");
    });
    await t.step("Screens: list with views, wizard creates a draft, dashboard actions, workflow page", page, async () => {
      await staffLogin(page, "admin", "/admin");
      await go(page, `/admin/tournaments?q=${encodeURIComponent(`E2E Lifecycle Cup ${run}`)}`);
      expect(await hasText(page, `E2E Lifecycle Cup ${run}`), "list row");
      await go(page, "/admin/tournaments?view=drafts");
      expect(await hasText(page, `E2E Other Cup ${run}`), "drafts view");
      await go(page, "/admin/tournaments/new");
      await page.type("#w-name", `E2E Wizard Cup ${run}`);
      await page.select("#w-cat", "CUP");
      await click(page, "button", "Save and continue");
      await page.waitForFunction(() => location.pathname.endsWith("/edit"), { timeout: 20_000 });
      const id = new URL(page.url()).pathname.split("/")[3];
      expect((await db.tournament.findUnique({ where: { id } }))?.status === "DRAFT", "draft saved");
      await go(page, `/admin/tournaments/${S.T2}`);
      expect(await hasText(page, "Overview") && await hasText(page, "Activity history"), "dashboard sections");
      await go(page, `/admin/tournaments/${S.T}/manage?action=postpone`);
      expect(await hasText(page, "This action isn't available"), "a completed tournament can't be postponed, and the page says so");
      await go(page, `/admin/tournaments/${S.T2}/manage?action=cancel`);
      expect(await hasText(page, "What cancelling does") && await hasText(page, "match(es) still to play"), "cancel consequences with impact counts");
      await waitText(page, "I understand the consequences");
    });
  } finally {
    await page.close();
    await db.$disconnect();
  }
  return t.results;
}

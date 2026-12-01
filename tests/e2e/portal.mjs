// Public tournament portal over real HTTP and Chrome (Part 10): discovery, visibility (draft / private / preview /
// visibility change), sitemap and robots, announcements workflow and attachments, live stream, public API privacy,
// roster settings, accessibility basics, no JavaScript / hydration errors, and screenshots on phone and desktop.
import { PrismaClient } from "@prisma/client";
import { BASE, STAFF, go, hasText, newPage, suite, wait } from "./helpers.mjs";
import { client, expect } from "./squads.mjs";

const db = new PrismaClient({ datasources: { db: { url: process.env.E2E_DATABASE_URL ?? "file:./e2e.db" } } }); // test setup only
const PUB = "mitwpu-inter-university-games-2026";
const DRAFT = "hoop-it-up-2027-demo";
const anon = async (path) => { const r = await fetch(`${BASE}${path}`, { redirect: "manual" }); return { status: r.status, type: r.headers.get("content-type") ?? "", text: await r.text(), headers: r.headers }; };
const shot = (page, name) => page.screenshot({ path: new URL(`../../docs/tour/${name}.png`, import.meta.url).pathname, fullPage: true });

export async function portalSuite(browser) {
  const t = suite("portal");
  const page = await newPage(browser, 390);
  const admin = client(), outsider = client();
  const S = {};
  try {
    await t.step("Discovery: search, filters, empty state, API paging; drafts never listed", page, async () => {
      expect(await admin.signIn(...STAFF.admin) && await outsider.signIn(...STAFF.medical), "sign-ins");
      S.t = await db.tournament.findUnique({ where: { slug: PUB } });
      const list = await anon("/tournaments?q=inter-university");
      expect(list.status === 200 && list.text.includes("MIT-WPU Inter-University Games 2026"), "search finds it (case-insensitive)");
      const none = await anon("/tournaments?q=zzzz-nothing");
      expect(none.text.includes("No tournaments match these filters"), "empty state");
      const api = await anon("/api/public/tournaments?page=1");
      const body = JSON.parse(api.text);
      expect(api.status === 200 && body.items.some((i) => i.slug === PUB) && !body.items.some((i) => i.slug === DRAFT) && body.page === 1, "API lists public tournaments only");
      const st = JSON.parse((await anon("/api/public/tournaments?status=completed")).text);
      expect(!st.items.some((i) => i.slug === PUB), "status filter");
    });
    await t.step("Visibility: draft 404 everywhere; preview only for staff with access; sitemap and robots", page, async () => {
      for (const p of [`/tournaments/${DRAFT}`, `/tournaments/${DRAFT}/schedule`, `/api/public/tournaments/${DRAFT}`, `/api/public/tournaments/${DRAFT}/fixtures`]) expect((await anon(p)).status === 404, `${p} hidden`);
      expect((await anon(`/tournaments/${DRAFT}?preview=1`)).status === 404, "no anonymous preview");
      expect((await outsider.get(`/tournaments/${DRAFT}?preview=1`)).status === 404, "no preview for unrelated staff");
      const pv = await admin.get(`/tournaments/${DRAFT}?preview=1`);
      expect(pv.status === 200 && pv.text.includes("Preview") && pv.text.includes("noindex"), "admin preview, never indexed");
      const sm = await anon("/sitemap.xml");
      expect(sm.text.includes(`/tournaments/${PUB}`) && !sm.text.includes(DRAFT), "sitemap: public only");
      const rb = await anon("/robots.txt");
      expect(rb.text.includes("Disallow: /admin") && rb.text.includes("Sitemap:"), "robots");
      const og = await anon(`/api/public/tournaments/${PUB}/og`);
      expect(og.status === 200 && og.type.startsWith("image/png"), "share image");
      const page0 = await anon(`/tournaments/${PUB}`);
      expect(page0.text.includes('rel="canonical"') && page0.text.includes("og:title") && page0.text.includes("application/ld+json"), "SEO metadata");
    });
    await t.step("Making the tournament private hides page, matches, APIs, feeds and logo previews at once", page, async () => {
      const r = await admin.post(`/api/admin/tournaments/${S.t.id}/lifecycle`, { op: "visibility", visibility: "PRIVATE", reason: "e2e: hide temporarily" });
      expect(r.status === 200, `private ${JSON.stringify(r.body)}`);
      const match = await db.match.findFirst({ where: { event: { tournamentId: S.t.id }, publishedAt: { not: null }, bye: false } });
      expect((await anon(`/tournaments/${PUB}`)).status === 404, "page gone");
      expect((await anon(`/matches/${match.id}`)).status === 404, "match page gone");
      expect((await anon(`/api/public/matches/${match.id}`)).status === 404, "match API gone");
      const live = JSON.parse((await anon(`/api/public/live?tournament=${PUB}`)).text);
      expect(live.matches.length === 0, "live feed empty");
      expect(!(await anon("/sitemap.xml")).text.includes(PUB), "out of the sitemap");
      expect(!(await anon("/")).text.includes(match.id), "home page lists none of its matches");
      expect((await admin.post(`/api/admin/tournaments/${S.t.id}/lifecycle`, { op: "visibility", visibility: "PUBLIC", reason: "e2e: back" })).status === 200, "public again");
      expect((await anon(`/tournaments/${PUB}`)).status === 200, "page back");
    });
    await t.step("Announcements: draft hidden, publish shows, attachment public only while published; others can't publish", page, async () => {
      const ep = `/api/admin/tournaments/${S.t.id}/public`;
      expect((await outsider.post(ep, { op: "announce", title: "x", body: "y", category: "GENERAL", priority: "NORMAL", publish: "NOW" })).status === 404, "unrelated staff refused");
      const d = await admin.post(ep, { op: "announce", title: "E2E pitch inspection", body: "Pitch inspection at 8 am.", category: "VENUE", priority: "IMPORTANT", publish: "DRAFT" });
      expect(d.status === 200, `draft ${JSON.stringify(d.body)}`);
      S.ann = d.body.id;
      expect(!(await anon(`/tournaments/${PUB}/announcements`)).text.includes("E2E pitch inspection"), "draft hidden");
      const png = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));
      const f = new FormData(); f.set("file", new Blob([png], { type: "image/png" }), "map.png"); f.set("announcementId", S.ann);
      expect((await admin.upload(ep, f)).status === 200, "attached");
      expect((await anon(`/api/public/announcements/${S.ann}/attachment`)).status === 404, "attachment hidden while draft");
      expect((await admin.post(ep, { op: "announce-status", announcementId: S.ann, to: "PUBLISHED" })).status === 200, "published");
      const pageA = await anon(`/tournaments/${PUB}/announcements`);
      expect(pageA.text.includes("E2E pitch inspection") && pageA.text.includes("map.png"), "public now, with attachment");
      expect((await anon(`/api/public/announcements/${S.ann}/attachment`)).status === 200, "attachment public");
      expect((await admin.post(ep, { op: "announce-status", announcementId: S.ann, to: "UNPUBLISHED" })).status === 200, "unpublished");
      expect(!(await anon(`/tournaments/${PUB}/announcements`)).text.includes("E2E pitch inspection") && (await anon(`/api/public/announcements/${S.ann}/attachment`)).status === 404, "gone again");
    });
    await t.step("Live: the stream sends events; public match JSON has no private fields", page, async () => {
      const ctl = new AbortController();
      const res = await fetch(`${BASE}/api/public/tournaments/${PUB}/live/stream`, { signal: ctl.signal });
      expect(res.headers.get("content-type")?.startsWith("text/event-stream"), "event stream");
      const reader = res.body.getReader();
      let text = "";
      for (let i = 0; i < 5 && !text.includes("data:"); i++) text += new TextDecoder().decode((await reader.read()).value ?? new Uint8Array());
      ctl.abort();
      expect(text.includes("data:") && text.includes('"live"'), "first live snapshot pushed");
      const m = await db.match.findFirst({ where: { event: { tournamentId: S.t.id }, opStatus: "IN_PROGRESS" } });
      const j = await anon(`/api/public/matches/${m.id}`);
      expect(j.status === 200, "match JSON");
      for (const k of ["refereeNotes", "primaryDeviceId", "opStatusReason\":\"", "email", "dob", "sportsId", "deviceId"]) expect(!j.text.includes(k), `no ${k}`);
    });
    await t.step("Rosters only when the organisers make them public", page, async () => {
      const ep = `/api/admin/tournaments/${S.t.id}/public`;
      const member = await db.teamMember.findFirst({ where: { team: { tournamentId: S.t.id, status: "APPROVED" } }, include: { student: true } });
      const name = member.student.fullName;
      const teamPage = `/tournaments/${PUB}/teams/${member.teamId}`;
      expect(!(await anon(teamPage)).text.includes(name), "hidden by default");
      expect((await admin.post(ep, { op: "portal", config: { showTeams: true, showRosters: true } })).status === 200, "rosters on");
      expect((await anon(teamPage)).text.includes(name), "shown");
      expect((await admin.post(ep, { op: "portal", config: { showTeams: true, showRosters: false } })).status === 200, "rosters off");
      expect(!(await anon(teamPage)).text.includes(name), "hidden again");
      expect((await outsider.post(ep, { op: "portal", config: { showRosters: true } })).status === 404, "unrelated staff can't change it");
    });
    await t.step("Pages on a phone and a desktop: one heading, labelled images, no sideways scrolling; screenshots", page, async () => {
      const paths = ["/tournaments", `/tournaments/${PUB}`, `/tournaments/${PUB}/schedule`, `/tournaments/${PUB}/fixtures`, `/tournaments/${PUB}/live`, `/tournaments/${PUB}/results`, `/tournaments/${PUB}/standings`, `/tournaments/${PUB}/teams`, `/tournaments/${PUB}/announcements`, `/tournaments/${PUB}/venues`];
      for (const p of paths) {
        await go(page, p);
        const a11y = await page.evaluate(() => ({ h1: document.querySelectorAll("h1").length, noAlt: [...document.images].filter((i) => !i.hasAttribute("alt")).length, wide: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1 }));
        expect(a11y.h1 === 1, `${p}: one h1 (${a11y.h1})`);
        expect(a11y.noAlt === 0, `${p}: images have alt text`);
        expect(!a11y.wide, `${p}: no sideways scrolling on a phone`);
      }
      await go(page, "/tournaments"); await shot(page, "50-portal-discovery-phone");
      await go(page, `/tournaments/${PUB}/schedule`); await shot(page, "51-portal-schedule-phone");
      const m = await db.match.findFirst({ where: { event: { tournamentId: S.t.id }, opStatus: "IN_PROGRESS" } });
      await go(page, `/matches/${m.id}`); await wait(1500);
      expect(await hasText(page, "Live updates on") || await hasText(page, "Updating every") || await hasText(page, "Reconnecting"), "live status shown");
      await shot(page, "52-portal-match-phone");
      const desk = await newPage(browser, 1280);
      await go(desk, `/tournaments/${PUB}`); await shot(desk, "53-portal-overview-desktop");
      await go(desk, `/tournaments/${PUB}/standings`); await shot(desk, "54-portal-standings-desktop");
      await go(desk, `/tournaments/${PUB}/fixtures`); await shot(desk, "55-portal-fixtures-desktop");
      const errs = [...page.jsErrors, ...desk.jsErrors];
      await desk.close();
      expect(errs.length === 0, `no JavaScript or hydration errors: ${errs.join(" | ")}`);
    });
  } finally {
    await page.close();
    await db.$disconnect();
  }
  return t.results;
}

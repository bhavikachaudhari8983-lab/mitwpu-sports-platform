// Formats, draws & fixtures over real HTTP (Part 8): readiness, a reproducible draft draw that stays private, approval
// by an administrator, publication by the organiser, automatic scheduling with a report, permissions (404 for
// unrelated staff, 403 + audit for missing rights), CSV export, public visibility, and the screens.
import { PrismaClient } from "@prisma/client";
import { STAFF, go, hasText, newPage, staffLogin, suite } from "./helpers.mjs";
import { client, expect } from "./squads.mjs";

const db = new PrismaClient({ datasources: { db: { url: process.env.E2E_DATABASE_URL ?? "file:./e2e.db" } } }); // test setup only
const run = Date.now().toString(36);
const day = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const local = (n) => new Date(Date.now() + n * 86_400_000 + 5.5 * 3600_000).toISOString().slice(0, 16);

export async function fixturesSuite(browser) {
  const t = suite("fixtures");
  const page = await newPage(browser);
  const admin = client(), org = client(), outsider = client();
  const S = {};
  const L = (id) => `/api/admin/tournaments/${id}/lifecycle`;
  const F = () => `/api/admin/tournaments/${S.T}/fixtures`;
  try {
    await t.step("Setup: tournament, individual event, organiser, five approved entries", page, async () => {
      expect(await admin.signIn(...STAFF.admin) && await org.signIn(...STAFF.official) && await outsider.signIn(...STAFF.medical), "staff sign-ins");
      const c = await admin.post(L("new"), { op: "wizard", step: 1, data: { name: `E2E Fixtures Cup ${run}`, season: "2026-27", category: "CHAMPIONSHIP" } });
      S.T = c.body.id;
      await admin.post(L(S.T), { op: "wizard", step: 2, data: { scope: "INTER_UNIVERSITY" } });
      await admin.post(L(S.T), { op: "wizard", step: 3, data: { startDate: day(30), endDate: day(32), registrationOpensAt: local(-1), registrationClosesAt: local(20), timezone: "Asia/Kolkata" } });
      const sport = await db.sport.findFirst({ where: { isTeam: false, isWeightCategory: false, active: true } });
      expect((await admin.post(`/api/admin/tournaments/${S.T}/settings`, { op: "add-event", sportId: sport.id, name: `Open ${run}`, gender: "MALE" })).status === 201, "event");
      S.ev = (await db.event.findFirst({ where: { tournamentId: S.T } })).id;
      // Part 10: events of a draft tournament are not public at all; open the tournament so the draw checks below
      // test the draw's own privacy (test setup only).
      expect((await org.get(`/events/${S.ev}`)).status === 404, "draft tournament's event page hidden");
      await db.tournament.update({ where: { id: S.T }, data: { status: "REGISTRATION_OPEN", visibility: "PUBLIC" } });
      const orgId = (await db.staffUser.findUnique({ where: { email: STAFF.official[0] } })).id;
      expect((await admin.post(L(S.T), { op: "assign-staff", staffId: orgId, role: "ORGANIZER" })).status === 201, "organiser");
      expect((await org.post(`/api/admin/competition/${S.ev}`, { op: "format", format: "KNOCKOUT", periods: 1, periodMinutes: 30, shootout: false, pointsWin: 3, pointsDraw: 1, rosterMin: null, rosterMax: null, breakMinutes: 20 })).status === 200, "format set by the organiser");
      const athletes = await db.student.findMany({ where: { status: "APPROVED", gender: "MALE" }, select: { id: true, fullName: true }, take: 6 });
      for (const a of athletes.slice(0, 5)) await db.registration.create({ data: { studentId: a.id, eventId: S.ev, status: "APPROVED" } });
      await db.registration.create({ data: { studentId: athletes[5].id, eventId: S.ev, status: "WITHDRAWN" } });
      S.names = athletes.slice(0, 5).map((a) => a.fullName);
    });
    await t.step("Unrelated staff get 404; readiness lists the withdrawn entry with its reason", page, async () => {
      expect((await outsider.get(`${F()}`)).status === 404, "GET hidden");
      expect((await outsider.post(F(), { op: "draw-create", eventId: S.ev, method: "RANDOM" })).status === 404, "POST hidden");
      const p = await org.get(`/admin/tournaments/${S.T}/fixtures/${S.ev}`);
      const html = p.text.replace(/<!-- -->/g, "");
      expect(p.status === 200 && html.includes("5 ready, 1 not ready") && html.includes("Entry is withdrawn"), "readiness checklist");
    });
    await t.step("Draft draw: no invented seeds; recorded seed; private until published; approval needs an administrator", page, async () => {
      const seeded = await org.post(F(), { op: "draw-create", eventId: S.ev, method: "SEEDED" });
      expect(seeded.status === 400 && /No seeds/.test(seeded.body.error), "seeded draw refused without seeds");
      const d = await org.post(F(), { op: "draw-create", eventId: S.ev, method: "RANDOM", rngSeed: `e2e-${run}` });
      expect(d.status === 200 && d.body.matches === 4, `draft ${d.status} ${JSON.stringify(d.body)}`);
      S.draw = d.body.drawId;
      const pub = await org.get(`/events/${S.ev}`);
      expect(pub.status === 200 && !S.names.some((n) => pub.text.includes(n)), "public event page shows nothing from the draft");
      const denied = await org.post(F(), { op: "draw-approve", eventId: S.ev, drawId: S.draw });
      expect(denied.status === 403, "organiser can't approve");
      expect(await db.auditLog.findFirst({ where: { action: "ACCESS_DENIED", summary: "Access denied: fixtures.approve" } }), "refusal audited");
      expect((await org.post(F(), { op: "draw-publish", eventId: S.ev, drawId: S.draw })).status === 409, "can't publish a draft");
    });
    await t.step("Administrator approves and locks; organiser publishes; the public sees it", page, async () => {
      expect((await admin.post(F(), { op: "draw-approve", eventId: S.ev, drawId: S.draw })).status === 200, "approved");
      expect((await admin.post(F(), { op: "draw-lock", eventId: S.ev, drawId: S.draw })).status === 200, "locked");
      expect((await org.post(F(), { op: "draw-create", eventId: S.ev, method: "RANDOM" })).status === 409, "locked draw can't be redrawn");
      const p = await org.post(F(), { op: "draw-publish", eventId: S.ev, drawId: S.draw });
      expect(p.status === 200 && p.body.notified >= 5, `published ${JSON.stringify(p.body)}`);
      const pub = await org.get(`/events/${S.ev}`);
      expect(S.names.some((n) => pub.text.includes(n)), "now public");
    });
    await t.step("Automatic scheduling explains itself; CSV export; overview views", page, async () => {
      const venue = await db.venue.findFirst({ include: { courts: true } });
      const courtIds = venue.courts.filter((c) => c.active).slice(0, 2).map((c) => c.id);
      const r = await org.post(F(), { op: "auto-schedule", eventId: S.ev, courtIds, from: `${day(30)}T09:00`, to: "", dayStart: "09:00", dayEnd: "18:00", gapMinutes: 10 });
      expect(r.status === 200 && r.body.report.scheduled.length >= 2 && r.body.report.explanation.length >= 2, `auto ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`);
      const csv = await org.get(`${F()}?event=${S.ev}&export=csv`);
      expect(csv.status === 200 && csv.type.includes("text/csv") && csv.text.includes("Date and time (IST)") && csv.text.includes("Published"), "CSV");
      for (const v of ["list", "calendar", "venue", "team"]) {
        const o = await org.get(`/admin/tournaments/${S.T}/fixtures?view=${v}`);
        expect(o.status === 200 && /Fixtures (&amp;|&) draws/.test(o.text), `${v} view ${o.status}`);
      }
      const pr = await org.get(`/admin/tournaments/${S.T}/fixtures?print=1`);
      expect(pr.status === 200 && pr.text.includes("Save as PDF"), "printable list");
      const mgr = client();
      expect(await mgr.signIn("manager@coep.example", "Manager@12345"), "manager sign-in");
      const mine = await mgr.get("/portal/fixtures");
      expect(mine.status === 200 && mine.text.includes("Published fixtures of your teams"), `manager fixtures page ${mine.status}`);
      expect((await mgr.get(`/admin/tournaments/${S.T}/fixtures`)).status !== 200, "manager can't open the organiser view");
    });
    await t.step("Screens: fixtures overview, event draw page, calendar", page, async () => {
      await staffLogin(page, "admin", "/admin");
      await go(page, `/admin/tournaments/${S.T}/fixtures`);
      expect(await hasText(page, "Fixtures & draws") && await hasText(page, "Published"), "overview");
      await page.screenshot({ path: new URL("../../docs/tour/44-fixtures-overview.png", import.meta.url).pathname, fullPage: true });
      await go(page, `/admin/tournaments/${S.T}/fixtures/${S.ev}`);
      expect(await hasText(page, "1. Format") && await hasText(page, "3. Draw") && await hasText(page, "Version 1") && await hasText(page, "Winner of Match"), "event page");
      await page.screenshot({ path: new URL("../../docs/tour/45-event-draw.png", import.meta.url).pathname, fullPage: true });
      await go(page, `/admin/tournaments/${S.T}/fixtures?view=calendar`);
      await page.screenshot({ path: new URL("../../docs/tour/46-fixtures-calendar.png", import.meta.url).pathname, fullPage: true });
    });
  } finally {
    await page.close();
    await db.$disconnect();
  }
  return t.results;
}

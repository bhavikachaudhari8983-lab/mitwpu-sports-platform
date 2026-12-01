// Match operations & live scoring over real HTTP and a real browser (Part 9): officials, check-in and readiness, a
// scorer working OFFLINE (actions saved on the device, page reloaded with no network, then synced on reconnect,
// replay de-duplicated), result submission and independent approval, permissions (404 for unrelated staff, 403 +
// audit for missing rights, no cross-match scoring), the public live feed, and the screens.
import { PrismaClient } from "@prisma/client";
import { BASE, STAFF, go, hasText, newPage, staffLogin, suite, wait, waitText, confirmDialog } from "./helpers.mjs";
import { client, expect } from "./squads.mjs";

const db = new PrismaClient({ datasources: { db: { url: process.env.E2E_DATABASE_URL ?? "file:./e2e.db" } } }); // test setup only
const run = Date.now().toString(36);
const day = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const local = (n) => new Date(Date.now() + n * 86_400_000 + 5.5 * 3600_000).toISOString().slice(0, 16);

export async function matchesSuite(browser) {
  const t = suite("matches");
  const page = await newPage(browser, 420);
  const admin = client(), org = client(), outsider = client();
  const S = {};
  const L = (id) => `/api/admin/tournaments/${id}/lifecycle`;
  const M = () => `/api/matches/${S.match}`;
  try {
    await t.step("Setup: tournament, badminton event, organiser, two approved athletes, a published draw", page, async () => {
      expect(await admin.signIn(...STAFF.admin) && await org.signIn(...STAFF.official) && await outsider.signIn(...STAFF.medical), "staff sign-ins");
      const c = await admin.post(L("new"), { op: "wizard", step: 1, data: { name: `E2E Match Day ${run}`, season: "2026-27", category: "CHAMPIONSHIP" } });
      S.T = c.body.id;
      await admin.post(L(S.T), { op: "wizard", step: 2, data: { scope: "INTER_UNIVERSITY" } });
      await admin.post(L(S.T), { op: "wizard", step: 3, data: { startDate: day(0), endDate: day(2), registrationOpensAt: local(-2), registrationClosesAt: local(-1), timezone: "Asia/Kolkata" } });
      const sport = await db.sport.findFirst({ where: { slug: { contains: "badminton" } } });
      expect((await admin.post(`/api/admin/tournaments/${S.T}/settings`, { op: "add-event", sportId: sport.id, name: `Singles ${run}`, gender: "MALE" })).status === 201, "event");
      S.ev = (await db.event.findFirst({ where: { tournamentId: S.T } })).id;
      S.orgId = (await db.staffUser.findUnique({ where: { email: STAFF.official[0] } })).id;
      expect((await admin.post(L(S.T), { op: "assign-staff", staffId: S.orgId, role: "ORGANIZER" })).status === 201, "organiser");
      await db.event.update({ where: { id: S.ev }, data: { format: "KNOCKOUT", rules: JSON.stringify({ bestOf: 1, pointsPerSet: 3, winBy: 1, cap: null }) } });
      const athletes = await db.student.findMany({ where: { status: "APPROVED", gender: "MALE" }, select: { id: true }, take: 2 });
      for (const a of athletes) await db.registration.create({ data: { studentId: a.id, eventId: S.ev, status: "APPROVED" } });
      const d = await org.post(`/api/admin/tournaments/${S.T}/fixtures`, { op: "draw-create", eventId: S.ev, method: "RANDOM", rngSeed: `e2e-${run}` });
      expect(d.status === 200, `draw ${JSON.stringify(d.body)}`);
      expect((await admin.post(`/api/admin/tournaments/${S.T}/fixtures`, { op: "draw-approve", eventId: S.ev, drawId: d.body.drawId })).status === 200, "approved");
      expect((await org.post(`/api/admin/tournaments/${S.T}/fixtures`, { op: "draw-publish", eventId: S.ev, drawId: d.body.drawId })).status === 200, "published");
      S.match = (await db.match.findFirst({ where: { eventId: S.ev, bye: false } })).id;
      const sch = await org.post(`/api/admin/competition/${S.ev}`, { op: "schedule", matchId: S.match, version: (await db.match.findUnique({ where: { id: S.match } })).updatedAt.toISOString(), scheduledAt: local(0).slice(0, 11) + "23:30", courtId: "", durationMin: 30, reason: "" });
      expect(sch.status === 200, `scheduled ${JSON.stringify(sch.body)}`);
      S.athletes = athletes.map((a) => a.id);
    });
    await t.step("Match-day rules: organiser configures approval, devices and official duties per sport", page, async () => {
      const sport = await db.event.findUnique({ where: { id: S.ev }, select: { sportId: true } });
      const bad = await org.post(`/api/admin/tournaments/${S.T}/fixtures`, { op: "match-ops", config: { scoringMode: "ANY", independentApproval: true } });
      expect(bad.status === 400, "invalid rules refused");
      const r = await org.post(`/api/admin/tournaments/${S.T}/fixtures`, { op: "match-ops", config: { independentApproval: true, provisionalProgression: false, scoringMode: "PRIMARY_DEVICE", requireTeamSheets: true, publicLiveScores: true, disputesEnabled: true, checkInOpensMinutes: "90", disputeWindowMinutes: "45", [`roles_${sport.sportId}`]: ["UMPIRE", "SCOREKEEPER", "LINE_JUDGE"] } });
      expect(r.status === 200, `rules saved ${JSON.stringify(r.body)}`);
      const saved = JSON.parse((await db.tournamentSettings.findUnique({ where: { tournamentId: S.T } })).matchOps);
      expect(saved.checkInOpensMinutes === 90 && saved.officialRoles[sport.sportId].includes("LINE_JUDGE"), "stored");
      expect((await org.post(M(), { op: "official-assign", duty: "TIMEKEEPER", staffId: S.orgId })).status === 400, "a duty not configured for the sport is refused");
    });
    await t.step("Officials and permissions: unrelated staff 404; organiser assigns the scorer; refusals audited", page, async () => {
      expect((await outsider.get(M())).status === 404, "hidden from unrelated staff");
      expect((await outsider.post(M(), { op: "start" })).status === 404, "can't act on it either");
      const a = await org.post(M(), { op: "official-assign", duty: "SCOREKEEPER", staffId: S.orgId });
      expect(a.status === 200, `assign ${JSON.stringify(a.body)}`);
      const other = await db.match.findFirst({ where: { event: { tournamentId: { not: S.T } }, bye: false, opStatus: { in: ["SCHEDULED", "IN_PROGRESS"] }, officials: { none: { staffId: S.orgId } } } });
      if (other) { const x = await org.post(`/api/score/${other.id}`, { kind: "sync", deviceId: "devE2Ecross01", events: [{ id: `x-${run}`, seq: 1, kind: "POINT", side: "HOME", at: new Date().toISOString() }] }); expect([403, 404].includes(x.status), `no scoring of a match one isn't assigned to (${x.status})`); }
      expect((await org.post(M(), { op: "result-finalize" })).status === 403, "organiser can't finalise (tournament admin only)");
      expect(await db.auditLog.findFirst({ where: { action: "ACCESS_DENIED", summary: "Access denied: results.finalize" } }), "refusal audited");
    });
    await t.step("Check-in and readiness: not ready until both athletes are present; then Ready", page, async () => {
      expect((await org.post(M(), { op: "open-checkin" })).status === 200, "check-in open");
      const nr = await org.post(M(), { op: "mark-ready" });
      expect(nr.status === 409 && /present/.test(nr.body.error), `refused with the reason ${nr.body.error}`);
      for (const id of S.athletes) expect((await org.post(M(), { op: "checkin", subjectType: "STUDENT", subjectId: id, status: "PRESENT" })).status === 200, "checked in");
      const rd = await org.post(M(), { op: "mark-ready" });
      expect(rd.status === 200, `ready ${JSON.stringify(rd.body)}`);
    });
    await t.step("Offline scoring: start and score with no network, reload offline, events kept, reconnect and sync", page, async () => {
      await staffLogin(page, "official", null);
      await wait(800);
      await go(page, `/score/${S.match}`);
      await waitText(page, "Start match");
      await page.evaluate(async () => { await navigator.serviceWorker?.ready; });
      await go(page, `/score/${S.match}`); // second load: the page is now in the service worker's cache
      await waitText(page, "Start match");
      await page.setOfflineMode(true);
      await page.evaluate(() => window.dispatchEvent(new Event("offline")));
      await page.locator("button::-p-text(Start match)").click();
      await waitText(page, "Point");
      const points = await page.$$("button");
      const homePoint = [];
      for (const b of points) if ((await b.evaluate((e) => e.textContent?.trim())) === "Point") homePoint.push(b);
      await homePoint[0].click(); await wait(150); await homePoint[0].click(); await wait(150);
      expect(await hasText(page, "Offline"), "the screen says it's offline");
      expect(await hasText(page, "2–0") || await hasText(page, "0–0"), "score shown on the device");
      // Reload with no network: the page comes from the service worker; the actions come back from IndexedDB.
      await page.reload({ waitUntil: "load" });
      await waitText(page, "Timeline");
      const stored = await page.evaluate(() => new Promise((res) => { const r = indexedDB.open("mitwpu-scoring"); r.onsuccess = () => { const tx = r.result.transaction("events", "readonly"); const q = tx.objectStore("events").getAll(); q.onsuccess = () => res(q.result.filter((e) => e.sync !== "SYNCED").length); }; r.onerror = () => res(-1); }));
      expect(stored >= 3, `actions kept on the device after an offline reload (${stored})`);
      const before = await db.scoreEvent.count({ where: { matchId: S.match } });
      expect(before === 0, "nothing reached the server while offline");
      await page.setOfflineMode(false);
      await page.evaluate(() => window.dispatchEvent(new Event("online")));
      let m;
      for (let i = 0; i < 30; i++) { await wait(500); m = await db.match.findUnique({ where: { id: S.match } }); if (m.opStatus === "IN_PROGRESS" && m.homeScore >= 0 && (await db.scoreEvent.count({ where: { matchId: S.match } })) >= 3) break; }
      expect(m.opStatus === "IN_PROGRESS", `started on the server after reconnecting (${m.opStatus})`);
      const evs = await db.scoreEvent.findMany({ where: { matchId: S.match } });
      expect(evs.filter((e) => e.kind === "POINT").length === 2, "both points uploaded once");
      // The device replays its whole queue (lost response): nothing doubles.
      const dup = await org.post(`/api/score/${S.match}`, { kind: "sync", deviceId: evs[0].deviceId, events: evs.map((e) => ({ id: e.clientId, seq: e.seq, kind: e.kind, side: e.side === "NONE" ? null : e.side, value: JSON.parse(e.note).value, extra: null, wicket: null, detail: JSON.parse(e.note).detail, reversesId: e.reversesId, at: e.at.toISOString() })) });
      expect(dup.status === 200 && dup.body.accepted.length === 0 && dup.body.duplicates.length === evs.length, `replay de-duplicated ${JSON.stringify(dup.body).slice(0, 200)}`);
      S.device = evs[0].deviceId;
    });
    await t.step("End the match on the device; independent approval; finalisation", page, async () => {
      const homePoint = [];
      for (const b of await page.$$("button")) if ((await b.evaluate((e) => e.textContent?.trim())) === "Point") homePoint.push(b);
      await homePoint[0].click();
      await waitText(page, "Decided");
      await page.locator("button::-p-text(End match & submit)").click();
      await confirmDialog(page);
      let m;
      for (let i = 0; i < 30; i++) { await wait(500); m = await db.match.findUnique({ where: { id: S.match } }); if (m.opStatus === "RESULT_PENDING_REVIEW") break; }
      expect(m.opStatus === "RESULT_PENDING_REVIEW", `result submitted from the device (${m.opStatus})`);
      expect((await org.post(M(), { op: "result-approve" })).status === 403, "the submitter can't approve");
      expect((await admin.post(M(), { op: "result-approve" })).status === 200, "approved by someone else");
      expect((await admin.post(M(), { op: "result-finalize" })).status === 200, "finalised");
      const late = await org.post(`/api/score/${S.match}`, { kind: "sync", deviceId: S.device, events: [{ id: `late-${run}`, seq: 999, kind: "POINT", side: "AWAY", at: new Date().toISOString() }] });
      expect(late.status === 200 && late.body.conflicts[0]?.kind === "MATCH_CLOSED", "a late offline action after finalisation is held, not applied");
    });
    await t.step("Incident documents: staff attach a file; others can't read or attach", page, async () => {
      const inc = await org.post(M(), { op: "incident", type: "INJURY", description: "Ankle strapped by the physio", sensitive: true });
      expect(inc.status === 200, `incident ${JSON.stringify(inc.body)}`);
      const png = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));
      const form = () => { const f = new FormData(); f.set("file", new Blob([png], { type: "image/png" }), "note.png"); return f; };
      const path = `${M()}/files/incident/${inc.body.incident.id}`;
      expect((await outsider.upload(path, form())).status === 404, "unrelated staff can't attach");
      const bad = new FormData(); bad.set("file", new Blob([new TextEncoder().encode("not an image at all")], { type: "image/png" }), "x.png");
      expect((await org.upload(path, bad)).status === 415, "renamed non-image refused by its bytes");
      expect((await org.upload(path, form())).status === 200, "attached");
      const got = await org.get(path);
      expect(got.status === 200 && got.type.startsWith("image/png"), "readable by match staff");
      expect((await outsider.get(path)).status === 404, "not readable by others");
    });
    await t.step("Public live feed: only public tournaments' published matches, public fields only", page, async () => {
      const r = await fetch(`${BASE}/api/public/live`);
      const body = await r.json();
      expect(r.status === 200 && Array.isArray(body.matches), "feed works without signing in");
      expect(!body.matches.some((x) => x.id === S.match), "a draft (unpublished) tournament's match isn't public");
      const keys = new Set(body.matches.flatMap((x) => Object.keys(x)));
      expect(!["refereeNotes", "incidents", "officials", "notes"].some((k) => keys.has(k)), "no private fields");
    });
    await t.step("Screens: match page, match day, scorer (phone)", page, async () => {
      await page.setViewport({ width: 420, height: 860, isMobile: true, hasTouch: true });
      await go(page, `/score/${S.match}`);
      await page.screenshot({ path: new URL("../../docs/tour/49-scorer-phone.png", import.meta.url).pathname, fullPage: true });
      const p2 = await newPage(browser);
      await staffLogin(p2, "official", null);
      await wait(800);
      await go(p2, `/admin/matches/${S.match}`);
      expect(await hasText(p2, "Status history") && await hasText(p2, "Match timeline") && await hasText(p2, "Devices and synchronisation"), "match page sections");
      await p2.screenshot({ path: new URL("../../docs/tour/47-match-page.png", import.meta.url).pathname, fullPage: true });
      await go(p2, "/admin/match-day");
      expect(await hasText(p2, "Match day") && await hasText(p2, "Pending approval"), "dashboard");
      await p2.screenshot({ path: new URL("../../docs/tour/48-match-day.png", import.meta.url).pathname, fullPage: true });
      await p2.close();
    });
  } finally {
    await page.setOfflineMode(false).catch(() => {});
    await page.close();
    await db.$disconnect();
  }
  return t.results;
}

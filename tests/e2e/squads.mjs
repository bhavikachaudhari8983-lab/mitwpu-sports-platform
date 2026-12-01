// Team & squad management over real HTTP (Part 7): a team manager builds and submits a squad under the tournament's
// rules, the organiser approves and locks it, a replacement is requested and approved; permissions, export; screens.
import { PrismaClient } from "@prisma/client";
import { BASE, STAFF, go, hasText, newPage, staffLogin, suite } from "./helpers.mjs";

const db = new PrismaClient({ datasources: { db: { url: process.env.E2E_DATABASE_URL ?? "file:./e2e.db" } } }); // test setup lookups only
const run = Date.now().toString(36);
const day = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const local = (n) => new Date(Date.now() + n * 86_400_000 + 5.5 * 3600_000).toISOString().slice(0, 16);
const MANAGER = ["manager@coep.example", "Manager@12345"];

export function client() {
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
    async upload(path, form) { const res = await fetch(`${BASE}${path}`, { method: "POST", headers: { cookie: cookie() }, body: form }); keep(res); return { status: res.status, body: await res.json().catch(() => ({})) }; },
    async get(path) { const res = await fetch(`${BASE}${path}`, { redirect: "manual", headers: { cookie: cookie() } }); keep(res); return { status: res.status, type: res.headers.get("content-type") ?? "", text: await res.text() }; },
  };
}
export const expect = (cond, msg) => { if (!cond) throw new Error(msg); };

export async function squadsSuite(browser) {
  const t = suite("squads");
  const page = await newPage(browser);
  const admin = client(), org = client(), outsider = client(), mgr = client();
  const S = {};
  const L = (id) => `/api/admin/tournaments/${id}/lifecycle`;
  const E = () => `/api/admin/tournaments/${S.T}/settings`;
  const Q = "/api/squads";
  try {
    await t.step("Setup: institution record, linked athletes and manager, tournament with squad rules", page, async () => {
      expect(await admin.signIn(...STAFF.admin) && await org.signIn(...STAFF.official) && await outsider.signIn(...STAFF.medical), "staff sign-ins");
      let inst = await db.institution.findFirst({ where: { officialName: "MIT World Peace University" } });
      if (!inst) {
        const c = await admin.post("/api/admin/institutions", { op: "create", officialName: "MIT World Peace University", type: "UNIVERSITY", city: "Pune", acknowledgeDuplicates: true });
        expect(c.status === 201 || c.status === 200, `institution ${c.status} ${JSON.stringify(c.body)}`);
        inst = { id: c.body.id };
        expect((await admin.post("/api/admin/institutions", { op: "status", id: inst.id, to: "VERIFIED", method: "OFFICIAL_WEBSITE", notes: "Host university" })).status === 200, "verified");
      }
      S.inst = inst.id;
      await admin.post("/api/admin/institutions", { op: "mapping-scan" });
      const m = await db.institutionNameMapping.findFirst({ where: { sourceText: "MIT World Peace University", status: { notIn: ["MAPPED", "CREATED"] } } });
      if (m) expect((await admin.post("/api/admin/institutions", { op: "mapping", id: m.id, action: "MAP", institutionId: S.inst })).status === 200, "typed name mapped to the record");
      const manager = await db.staffUser.findUnique({ where: { email: MANAGER[0] } });
      expect((await admin.post("/api/admin/users", { op: "institution", id: manager.id, institutionId: S.inst })).status === 200, "manager linked to the institution record");
      expect(await mgr.signIn(...MANAGER), "manager sign-in");
      const players = await db.student.findMany({ where: { institutionId: S.inst, status: "APPROVED", gender: "MALE", teamMembers: { none: {} } }, select: { id: true }, take: 4 });
      expect(players.length === 4, "four linked athletes");
      S.p = players.map((p) => p.id);
      const c = await admin.post(L("new"), { op: "wizard", step: 1, data: { name: `E2E Squad Cup ${run}`, season: "2026-27", category: "CHAMPIONSHIP" } });
      S.T = c.body.id;
      await admin.post(L(S.T), { op: "wizard", step: 2, data: { scope: "INTER_UNIVERSITY" } });
      await admin.post(L(S.T), { op: "wizard", step: 3, data: { startDate: day(30), endDate: day(32), registrationOpensAt: local(-1), registrationClosesAt: local(20), timezone: "Asia/Kolkata" } });
      const sport = await db.sport.findFirst({ where: { isTeam: true, active: true } });
      expect((await admin.post(E(), { op: "add-event", sportId: sport.id, name: `Men ${run}`, gender: "MALE" })).status === 201, "team event");
      S.ev = (await db.event.findFirst({ where: { tournamentId: S.T } })).id;
      const orgId = (await db.staffUser.findUnique({ where: { email: STAFF.official[0] } })).id;
      expect((await admin.post(L(S.T), { op: "assign-staff", staffId: orgId, role: "ORGANIZER" })).status === 201, "organiser");
      expect((await org.post(E(), { op: "section", section: "registration", data: { modes: ["TEAM"] } })).status === 200, "team registration only");
      expect((await org.post(E(), { op: "section", section: "teams", data: { minTeamSize: 2, maxTeamSize: 3, starters: 2, substitutes: 1, captainRequired: true, replacementLimit: 1 } })).status === 200, "squad rules");
      expect((await org.post(E(), { op: "publish" })).status === 200, "publish settings");
      expect((await admin.post(L(S.T), { op: "publish" })).status === 200 && (await admin.post(L(S.T), { op: "visibility", visibility: "PUBLIC", reason: "Open to the public" })).status === 200 && (await admin.post(L(S.T), { op: "open-registration" })).status === 200, "tournament open");
    });
    await t.step("Manager builds the squad; refusals explain themselves; validation blocks an incomplete squad", page, async () => {
      const r = await mgr.post("/api/registrations", { op: "register-team", eventId: S.ev, name: `Host XI ${run}`, shortName: "HOST" });
      expect(r.status === 201, `team ${r.status} ${JSON.stringify(r.body)}`);
      S.team = r.body.id;
      expect((await mgr.post(Q, { op: "add", teamId: S.team, studentId: S.p[0], squadRole: "STARTER" })).status === 200, "add starter");
      expect((await mgr.post(Q, { op: "submit", teamId: S.team })).status === 400, "incomplete squad refused");
      expect((await mgr.post(Q, { op: "add", teamId: S.team, studentId: S.p[1], squadRole: "STARTER" })).status === 200, "add second starter");
      expect((await mgr.post(Q, { op: "add", teamId: S.team, studentId: S.p[2], squadRole: "SUBSTITUTE" })).status === 200, "add substitute");
      const full = await mgr.post(Q, { op: "add", teamId: S.team, studentId: S.p[3] });
      expect(full.status === 409 && /full/.test(full.body.error ?? ""), "squad maximum enforced");
      expect((await mgr.post(Q, { op: "leader", teamId: S.team, which: "CAPTAIN", studentId: S.p[3] })).status === 400, "captain must be in the squad");
      expect((await mgr.post(Q, { op: "leader", teamId: S.team, which: "CAPTAIN", studentId: S.p[0] })).status === 200, "captain");
      expect((await db.team.findUnique({ where: { id: S.team } })).squadStatus === "READY", "ready for submission");
    });
    await t.step("Submission, organiser approval (others refused), team approval, lock", page, async () => {
      const s = await mgr.post(Q, { op: "submit", teamId: S.team });
      expect(s.status === 200, `submit ${s.status} ${JSON.stringify(s.body)}`);
      expect((await db.team.findUnique({ where: { id: S.team } })).squadStatus === "PENDING_REVIEW", "pending review");
      expect((await mgr.post(Q, { op: "add", teamId: S.team, studentId: S.p[3] })).status === 409, "no edits after submission");
      expect((await mgr.post(Q, { op: "approve", teamId: S.team })).status === 403, "manager can't approve");
      expect((await outsider.post(Q, { op: "approve", teamId: S.team })).status === 404, "other staff: not found");
      const a = await org.post(Q, { op: "approve", teamId: S.team, notes: "Squad checked" });
      expect(a.status === 200, `approve ${a.status} ${JSON.stringify(a.body)}`);
      expect((await org.post(`/api/admin/tournaments/${S.T}/registrations`, { op: "approve", kind: "team", id: S.team })).status === 200, "team registration approved");
      expect((await org.post(Q, { op: "lock", teamId: S.team })).status === 200, "locked");
      expect((await mgr.post(Q, { op: "leader", teamId: S.team, which: "CAPTAIN", studentId: S.p[1] })).status === 409, "locked squad can't be edited");
      expect((await org.post(Q, { op: "unlock", teamId: S.team, reason: "x" })).status === 400, "unlock needs a reason");
    });
    await t.step("Replacement: requested by the manager, approved by the organiser; roster and history updated", page, async () => {
      const r = await mgr.post(Q, { op: "replace", teamId: S.team, outStudentId: S.p[2], inStudentId: S.p[3], reasonCategory: "INJURY", reason: "Ankle sprain in practice" });
      expect(r.status === 201, `request ${r.status} ${JSON.stringify(r.body)}`);
      expect((await mgr.post(Q, { op: "decide-replacement", requestId: r.body.id, decision: "APPROVED" })).status === 403, "manager can't approve");
      expect((await org.post(Q, { op: "decide-replacement", requestId: r.body.id, decision: "APPROVED", note: "Medical note seen" })).status === 200, "approved");
      const members = (await db.teamMember.findMany({ where: { teamId: S.team } })).map((m) => m.studentId);
      expect(members.includes(S.p[3]) && !members.includes(S.p[2]), "live roster updated");
      expect(await db.squadEvent.findFirst({ where: { teamId: S.team, action: "PLAYER_REPLACED", studentId: S.p[2] } }), "replaced player kept in history");
      expect((await db.squadVersion.count({ where: { teamId: S.team } })) >= 3, "versions kept");
      const again = await mgr.post(Q, { op: "replace", teamId: S.team, outStudentId: S.p[3], inStudentId: S.p[2], reasonCategory: "OTHER", reason: "Swap back please" });
      expect(again.status === 409, "replacement limit enforced");
    });
    await t.step("Roster export: organiser only; no dates of birth", page, async () => {
      const c = await org.get(`/api/admin/tournaments/${S.T}/teams?export=csv`);
      expect(c.status === 200 && c.type.includes("text/csv") && c.text.includes("Squad role"), "CSV");
      const dob = (await db.student.findUnique({ where: { id: S.p[0] } })).dob;
      expect(!dob || !c.text.includes(dob), "no DOB");
      expect((await outsider.get(`/api/admin/tournaments/${S.T}/teams?export=csv`)).status === 404, "other staff refused");
    });
    await t.step("Screens: teams list, squad review, manager's squad page", page, async () => {
      await staffLogin(page, "admin", "/admin");
      await go(page, `/admin/tournaments/${S.T}/teams`);
      expect(await hasText(page, "Teams & squads") && await hasText(page, `Host XI ${run}`), "teams list");
      expect(await hasText(page, "Total teams") && await hasText(page, "Pending replacements") && await hasText(page, "By institution"), "organiser dashboard tiles");
      await go(page, `/admin/tournaments/${S.T}/teams?view=institution`);
      expect(await hasText(page, "MIT World Peace University —"), "grouped by institution");
      await go(page, `/admin/tournaments/${S.T}/teams/${S.team}`);
      expect(await hasText(page, "Validation summary") && await hasText(page, "Squad versions") && await hasText(page, "Locked"), "squad review");
      expect(await hasText(page, "Starting lineup") && await hasText(page, "Team documents") && await hasText(page, "Approval history") && await hasText(page, "Withdraw or disqualify"), "team profile sections");
      const mine = await mgr.get(`/portal/teams/${S.team}`);
      expect(mine.status === 200 && mine.text.includes("Validation summary") && mine.text.includes("Replacements"), "manager's squad page");
      const dash = await mgr.get("/manager");
      expect(dash.status === 200 && dash.text.includes("Actions required") && dash.text.includes(`Host XI ${run}`), "manager dashboard");
      expect((await mgr.get(`/portal/teams/${S.team}x`)).status === 404, "unknown / other team: not found");
    });
  } finally {
    await page.close();
    await db.$disconnect();
  }
  return t.results;
}

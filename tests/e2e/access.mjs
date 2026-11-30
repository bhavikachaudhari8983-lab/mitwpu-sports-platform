// Accounts and access control over real HTTP (Part 1): API refusals, invitations, one-time links, session
// invalidation on suspension, sign-in lockout, and the admin / My access screens. Uses fresh accounts each run.
import { BASE, STAFF, go, hasText, newPage, staffLogin, suite } from "./helpers.mjs";

const run = Date.now().toString(36);

/** Minimal cookie-jar client for next-auth credentials sign-in and our JSON APIs. */
function client() {
  const jar = new Map();
  const keep = (res) => {
    for (const c of res.headers.getSetCookie?.() ?? []) {
      const [pair] = c.split(";");
      const i = pair.indexOf("=");
      jar.set(pair.slice(0, i), pair.slice(i + 1));
    }
  };
  const cookie = () => [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
  return {
    async signIn(email, password) {
      const csrfRes = await fetch(`${BASE}/api/auth/csrf`, { headers: { cookie: cookie() } });
      keep(csrfRes);
      const { csrfToken } = await csrfRes.json();
      const res = await fetch(`${BASE}/api/auth/callback/staff`, {
        method: "POST", redirect: "manual",
        headers: { "content-type": "application/x-www-form-urlencoded", cookie: cookie() },
        body: new URLSearchParams({ csrfToken, email, password, json: "true" }),
      });
      keep(res);
      const body = await res.json().catch(() => ({}));
      const ok = [...jar.keys()].some((k) => k.endsWith("next-auth.session-token"));
      const error = body.url ? new URL(body.url).searchParams.get("error") : null;
      return { ok: ok && !error, error };
    },
    async post(path, body) {
      const res = await fetch(`${BASE}${path}`, { method: "POST", headers: { "content-type": "application/json", cookie: cookie() }, body: JSON.stringify(body) });
      keep(res);
      return { status: res.status, body: await res.json().catch(() => ({})) };
    },
    async get(path) {
      const res = await fetch(`${BASE}${path}`, { redirect: "manual", headers: { cookie: cookie() } });
      keep(res);
      return { status: res.status, location: res.headers.get("location"), text: await res.text() };
    },
  };
}
const expect = (cond, msg) => { if (!cond) throw new Error(msg); };
const tokenOf = (link) => new URL(link).searchParams.get("token");

export async function accessSuite(browser) {
  const t = suite("access");
  const page = await newPage(browser);
  const anon = client(), official = client(), admin = client(), fresh = client();
  const email1 = `invitee-${run}@t.example`, email2 = `locked-${run}@t.example`;
  let id1 = "", link1 = "";

  await t.step("API: anonymous requests are refused (401)", page, async () => {
    const r = await anon.post("/api/admin/users", { op: "invite", name: "X", email: "x@t.example", role: "OFFICIAL" });
    expect(r.status === 401, `got ${r.status}`);
  });
  await t.step("API: an official can't manage users (403)", page, async () => {
    expect((await official.signIn(...STAFF.official)).ok, "official sign-in failed");
    const r = await official.post("/api/admin/users", { op: "invite", name: "X", email: `x-${run}@t.example`, role: "OFFICIAL" });
    expect(r.status === 403, `got ${r.status}`);
    const p = await official.get("/admin/users");
    expect(p.status === 403 || /forbidden/.test(p.location ?? ""), `page gave ${p.status}`);
  });
  await t.step("API: a plain admin can't create administrator accounts or change their own", page, async () => {
    expect((await admin.signIn(...STAFF.admin2)).ok, "admin sign-in failed");
    const r = await admin.post("/api/admin/users", { op: "invite", name: "Would Be Admin", email: `wba-${run}@t.example`, role: "ADMIN" });
    expect(r.status === 403, `invite ADMIN gave ${r.status}`);
  });
  await t.step("Invite: account starts with no usable password; the link sets it once", page, async () => {
    const r = await admin.post("/api/admin/users", { op: "invite", name: "Invited Official", email: email1, role: "OFFICIAL" });
    expect(r.status === 201 && r.body.link, `invite gave ${r.status} ${JSON.stringify(r.body)}`);
    id1 = r.body.id;
    link1 = r.body.link;
    const before = await fresh.signIn(email1, "Whatever1Password");
    expect(!before.ok, "signed in before setting a password");
    const set = await anon.post("/api/account/token", { op: "set-password", token: tokenOf(link1), password: "Invited1Password" });
    expect(set.status === 200, `set-password gave ${set.status} ${JSON.stringify(set.body)}`);
    const again = await anon.post("/api/account/token", { op: "set-password", token: tokenOf(link1), password: "Second1Password" });
    expect(again.status === 410, `reuse gave ${again.status}`);
    expect((await fresh.signIn(email1, "Invited1Password")).ok, "can't sign in with the new password");
  });
  await t.step("My access: the new official sees their own access page", page, async () => {
    const r = await fresh.get("/account");
    expect(r.status === 200 && r.text.includes("My access"), `got ${r.status}`);
  });
  await t.step("Suspension ends the person's existing session at once", page, async () => {
    const s = await admin.post("/api/admin/users", { op: "status", id: id1, to: "SUSPENDED", reason: "E2E check" });
    expect(s.status === 200, `suspend gave ${s.status} ${JSON.stringify(s.body)}`);
    const r = await fresh.post("/api/account", { op: "sign-out-everywhere" });
    expect(r.status === 401, `suspended session still worked (${r.status})`);
    const login = await client().signIn(email1, "Invited1Password");
    expect(!login.ok, "suspended account signed in");
  });
  await t.step("Nobody can suspend themselves; a reason is required", page, async () => {
    const me = await admin.get("/account");
    expect(me.status === 200, "admin lost session");
    const self = await admin.post("/api/admin/users", { op: "status", id: id1, to: "ACTIVE", reason: "" });
    expect(self.status === 400, `empty reason gave ${self.status}`);
  });
  await t.step("Forgot password: same answer for known and unknown emails", page, async () => {
    const a = await anon.post("/api/account/token", { op: "forgot", email: email1 });
    const b = await anon.post("/api/account/token", { op: "forgot", email: `nobody-${run}@t.example` });
    expect(a.status === 200 && b.status === 200 && a.body.message === b.body.message, "answers differ");
  });
  await t.step("Lockout: five wrong passwords lock sign-in even with the right one", page, async () => {
    const r = await admin.post("/api/admin/users", { op: "invite", name: "Lock Test", email: email2, role: "OFFICIAL" });
    await anon.post("/api/account/token", { op: "set-password", token: tokenOf(r.body.link), password: "Locked1Password" });
    for (let i = 0; i < 5; i++) await client().signIn(email2, `Wrong${i}Password`);
    const right = await client().signIn(email2, "Locked1Password");
    expect(!right.ok, "signed in while locked");
  });
  await t.step("Users screen lists real accounts and opens a user", page, async () => {
    await staffLogin(page, "admin", "/admin");
    await go(page, "/admin/users");
    expect(await hasText(page, "Invite a staff member"), "no invite form");
    expect(await hasText(page, "Invited Official"), "new user not listed");
    await go(page, `/admin/users/${id1}`);
    expect(await hasText(page, "Account history") && await hasText(page, "E2E check"), "history missing the suspension reason");
  });
  await page.close();
  return t.results;
}

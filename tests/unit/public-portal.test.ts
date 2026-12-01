// Part 10 — public tournament portal against a real database: visibility (draft / private / internal / public,
// preview, old slugs), discovery (search, filters, sorting, paging), public status words, registration actions (open,
// closed, full, restricted, none), score visibility (live, provisional, disputed), fixtures (unpublished hidden, schedule
// changes, placeholders), standings with configured tie-breakers, teams / rosters privacy, the public match view, and
// announcements (draft, scheduled, published, unpublished, history).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../../src/lib/prisma";
import type { Actor } from "../../src/lib/audit";
import {
  PAGE_SIZE, PUBLIC_EVENT_WHERE, discoverTournaments, discoveryOptions, publicAnnouncements, publicMatchDetail, publicMatches, publicStandings, publicTeams, registrationAction,
  resolvePortal, resolveTournament, scoreVisibility, tournamentStatus,
} from "../../src/lib/public-portal";
import { createTournamentAnnouncement, editTournamentAnnouncement, setAnnouncementStatus } from "../../src/lib/announcements";

const tag = `p10${Date.now().toString(36)}`;
const ids = { t: [] as string[], sports: [] as string[], students: [] as string[], staff: [] as string[], inst: [] as string[] };
const T: Record<string, { id: string; slug: string }> = {};
const S: Record<string, string> = {};
let staff: Actor & { type: "STAFF" }, outsider: { id: string; role: string };

async function mkT(key: string, data: Record<string, unknown>) {
  const t = await prisma.tournament.create({ data: { name: `${key} ${tag}`, slug: `${key.toLowerCase()}-${tag}`, season: "2026-27", status: "REGISTRATION_OPEN", visibility: "PUBLIC", scope: "INTER_UNIVERSITY", startDate: "2027-01-10", endDate: "2027-01-12", ...data } });
  ids.t.push(t.id); T[key] = { id: t.id, slug: t.slug };
  return t;
}

before(async () => {
  const u = await prisma.staffUser.create({ data: { email: `org-${tag}@t.example`, name: `Org ${tag}`, passwordHash: "x", role: "MEDICAL" } });
  const o = await prisma.staffUser.create({ data: { email: `out-${tag}@t.example`, name: `Out ${tag}`, passwordHash: "x", role: "MEDICAL" } });
  ids.staff.push(u.id, o.id);
  staff = { type: "STAFF", id: u.id, name: u.name, role: "MEDICAL" as never };
  outsider = { id: o.id, role: "MEDICAL" };
  const sp = await prisma.sport.create({ data: { name: `Volley ${tag}`, slug: `volleyball-${tag}`, isTeam: true } });
  const sp2 = await prisma.sport.create({ data: { name: `Chess ${tag}`, slug: `chess-${tag}` } });
  ids.sports.push(sp.id, sp2.id); S.sport = sp.id; S.sport2 = sp2.id;
  const inst = await prisma.institution.create({ data: { officialName: `Portal U ${tag}`, normalizedName: `portal u ${tag}`, type: "UNIVERSITY", status: "VERIFIED" } });
  ids.inst.push(inst.id); S.inst = inst.id;
  await mkT("Public", { description: "Open games", hasRegistration: true });
  await mkT("Draft", { status: "DRAFT" });
  await mkT("Private", { visibility: "PRIVATE" });
  await mkT("Internal", { visibility: "INTERNAL", status: "TOURNAMENT_IN_PROGRESS" });
  await mkT("Done", { status: "COMPLETED", scope: "INTERNAL", startDate: "2026-01-01", endDate: "2026-01-02" });
  await prisma.roleAssignment.create({ data: { staffId: u.id, role: "ORGANIZER", scopeType: "TOURNAMENT", scopeId: T.Private.id, tournamentId: T.Private.id, assignedById: u.id } });
  await prisma.roleAssignment.create({ data: { staffId: u.id, role: "ORGANIZER", scopeType: "TOURNAMENT", scopeId: T.Public.id, tournamentId: T.Public.id, assignedById: u.id } });
  // Public tournament: a team event with two teams and a league match, a chess event.
  const ev = await prisma.event.create({ data: { sportId: sp.id, tournamentId: T.Public.id, name: "Men", gender: "MALE", format: "LEAGUE", tieBreakers: "POINTS,SCORED,DIFF" } });
  const ev2 = await prisma.event.create({ data: { sportId: sp2.id, tournamentId: T.Done.id, name: "Open", gender: "MIXED", format: "KNOCKOUT" } });
  S.ev = ev.id; S.ev2 = ev2.id;
  const teams = [];
  for (const n of ["Alpha", "Beta", "Gamma"]) {
    const t = await prisma.team.create({ data: { eventId: ev.id, tournamentId: T.Public.id, name: `${n} ${tag}`, shortName: n.slice(0, 3).toUpperCase(), status: "APPROVED", squadStatus: "APPROVED", institutionId: n === "Alpha" ? inst.id : null } });
    const s = await prisma.student.create({ data: { studentType: "OUTSIDE_INDIAN", status: "APPROVED", fullName: `${n} Player ${tag}`, dob: "2004-05-06", email: `${n.toLowerCase()}-${tag}@private.example`, mobile: `+9190000${String(ids.students.length).padStart(5, "0")}` } });
    ids.students.push(s.id);
    await prisma.teamMember.create({ data: { teamId: t.id, studentId: s.id, shirt: 7 } });
    await prisma.team.update({ where: { id: t.id }, data: { captainId: s.id } });
    teams.push(t.id);
  }
  await prisma.team.create({ data: { eventId: ev.id, tournamentId: T.Public.id, name: `Withdrawn ${tag}`, shortName: "WDN", status: "WITHDRAWN" } });
  S.A = teams[0]; S.B = teams[1]; S.C = teams[2];
  const pub = new Date(Date.now() - 3600_000);
  const mk = (h: string, a: string, extra: Record<string, unknown>) => prisma.match.create({ data: { eventId: ev.id, round: 1, roundLabel: "Matchday 1", slot: 1, homeTeamId: h, awayTeamId: a, publishedAt: pub, ...extra } });
  // A–B 1–1, A–C 2–0, B–C 3–1 → points: A 4, B 4, C 0. Tie A/B broken by SCORED first: B scored 4, A 3 → B first.
  S.m1 = (await mk(S.A, S.B, { status: "COMPLETED", opStatus: "RESULT_APPROVED", resultStatus: "CONFIRMED", homeScore: 1, awayScore: 1, winner: "DRAW", matchNumber: 1 })).id;
  S.m2 = (await mk(S.A, S.C, { status: "COMPLETED", opStatus: "RESULT_APPROVED", resultStatus: "CONFIRMED", homeScore: 2, awayScore: 0, winner: "HOME", matchNumber: 2 })).id;
  S.m3 = (await mk(S.B, S.C, { status: "COMPLETED", opStatus: "RESULT_APPROVED", resultStatus: "CONFIRMED", homeScore: 3, awayScore: 1, winner: "HOME", matchNumber: 3 })).id;
  S.pending = (await mk(S.C, S.A, { status: "COMPLETED", opStatus: "RESULT_PENDING_REVIEW", resultStatus: "PENDING_CONFIRMATION", homeScore: 5, awayScore: 0, winner: "HOME", matchNumber: 4 })).id;
  S.disputed = (await mk(S.C, S.B, { status: "COMPLETED", opStatus: "DISPUTED", resultStatus: "DISPUTED", homeScore: 2, awayScore: 2, winner: "DRAW", matchNumber: 5 })).id;
  S.live = (await mk(S.B, S.A, { status: "LIVE", opStatus: "IN_PROGRESS", resultStatus: "LIVE", homeScore: 1, awayScore: 0, matchNumber: 6, scheduledAt: new Date() })).id;
  S.draft = (await prisma.match.create({ data: { eventId: ev.id, round: 2, roundLabel: "Matchday 2", slot: 1, homeTeamId: S.A, awayTeamId: S.C, matchNumber: 7 } })).id; // not published
  S.moved = (await mk(S.C, S.B, { matchNumber: 8, scheduledAt: new Date(Date.now() + 86_400_000) })).id;
  await prisma.scheduleChange.create({ data: { matchId: S.moved, kind: "RESCHEDULED", before: "{}", after: "{}", reason: "Rain", affected: "[]", actorName: "Org" } });
  S.final = (await mk(S.A, S.B, { matchNumber: 10, round: 3, roundLabel: "Final", homeTeamId: null, awayTeamId: null })).id;
  await prisma.match.update({ where: { id: S.m3 }, data: { nextMatchId: S.final, nextSide: "HOME" } });
  // Score events on the live match: a score, a card, an incident (never public).
  for (const [i, kind] of ["SCORE", "CARD", "INCIDENT"].entries()) await prisma.scoreEvent.create({ data: { matchId: S.live, clientId: `${tag}-e${i}`, kind, side: "HOME", delta: kind === "SCORE" ? 1 : 0, note: JSON.stringify({ value: kind === "SCORE" ? 1 : null, extra: null, wicket: null, detail: kind === "INCIDENT" ? JSON.stringify({ type: "INJURY", description: "Private injury details" }) : kind === "CARD" ? "RED" : null }), byId: u.id, byName: "Scorer", at: new Date(Date.now() - (3 - i) * 1000), studentId: ids.students[1] } });
  await prisma.matchOfficial.create({ data: { matchId: S.live, staffId: u.id, duty: "REFEREE", assignedById: u.id } });
  // Private tournament's published match.
  const pe = await prisma.event.create({ data: { sportId: sp.id, tournamentId: T.Private.id, name: "Hidden", gender: "MALE", format: "LEAGUE" } });
  S.privMatch = (await prisma.match.create({ data: { eventId: pe.id, round: 1, roundLabel: "R1", slot: 1, homeTeamId: S.A, awayTeamId: S.B, publishedAt: pub } })).id;
  // AIU link on Done.
  const gb = await prisma.governingBody.create({ data: { name: `Universities Body ${tag}`, shortName: `UB${tag}`.slice(0, 20), orgType: "UNIVERSITY_AUTHORITY" } });
  S.body = gb.id;
  await prisma.tournamentGoverningBody.create({ data: { tournamentId: T.Done.id, governingBodyId: gb.id } });
});

after(async () => {
  const evs = (await prisma.event.findMany({ where: { tournamentId: { in: ids.t } }, select: { id: true } })).map((e) => e.id);
  const ms = (await prisma.match.findMany({ where: { eventId: { in: evs } }, select: { id: true } })).map((m) => m.id);
  for (const t of ["scoreEvent", "scheduleChange", "matchOfficial", "matchStatusChange"] as const) await (prisma[t] as unknown as { deleteMany: (a: unknown) => Promise<unknown> }).deleteMany({ where: { matchId: { in: ms } } });
  await prisma.match.deleteMany({ where: { id: { in: ms } } });
  await prisma.teamMember.deleteMany({ where: { team: { eventId: { in: evs } } } });
  await prisma.team.deleteMany({ where: { eventId: { in: evs } } });
  await prisma.event.deleteMany({ where: { id: { in: evs } } });
  await prisma.announcementRevision.deleteMany({ where: { announcement: { tournamentId: { in: ids.t } } } });
  await prisma.announcement.deleteMany({ where: { tournamentId: { in: ids.t } } });
  await prisma.tournamentGoverningBody.deleteMany({ where: { tournamentId: { in: ids.t } } });
  if (S.body) await prisma.governingBody.delete({ where: { id: S.body } });
  await prisma.tournamentSlug.deleteMany({ where: { tournamentId: { in: ids.t } } });
  await prisma.tournamentSettings.deleteMany({ where: { tournamentId: { in: ids.t } } });
  await prisma.roleAssignment.deleteMany({ where: { staffId: { in: ids.staff } } });
  await prisma.tournament.deleteMany({ where: { id: { in: ids.t } } }).catch(() => {});
  await prisma.student.deleteMany({ where: { id: { in: ids.students } } }).catch(() => {});
  await prisma.institution.deleteMany({ where: { id: { in: ids.inst } } }).catch(() => {});
  await prisma.sport.deleteMany({ where: { id: { in: ids.sports } } }).catch(() => {});
  await prisma.staffUser.deleteMany({ where: { id: { in: ids.staff } } }).catch(() => {});
});

test("visibility: draft and private never public; internal only for MIT-WPU viewers; preview for the tournament's staff; old slugs redirect", async () => {
  assert.ok(await resolveTournament(T.Public.slug, null).then((r) => r && "access" in r));
  assert.equal(await resolveTournament(T.Draft.slug, null), null);
  assert.equal(await resolveTournament(T.Private.slug, null), null);
  assert.equal(await resolveTournament(T.Internal.slug, null), null, "outsiders don't see internal tournaments");
  assert.ok(await resolveTournament(T.Internal.slug, { role: "STUDENT", isOurUniversity: true }).then((r) => r && "access" in r && !r.access.indexable), "MIT-WPU students do; never indexed");
  assert.equal(await resolveTournament(T.Internal.slug, { role: "STUDENT", isOurUniversity: false }), null);
  const pv = await resolveTournament(T.Private.slug, null, { preview: true, staff: { id: staff.id, role: "MEDICAL" } });
  assert.ok(pv && "access" in pv && pv.access.mode === "PREVIEW" && !pv.access.indexable);
  assert.equal(await resolveTournament(T.Private.slug, null, { preview: true, staff: outsider }), null, "other staff can't preview");
  await prisma.tournamentSlug.create({ data: { slug: `old-name-${tag}`, tournamentId: T.Public.id } });
  assert.deepEqual(await resolveTournament(`old-name-${tag}`, null), { redirect: T.Public.slug });
  assert.equal(await resolveTournament("../etc", null), null, "malformed slugs rejected");
});

test("discovery: search, filters, status buckets, scope, governing body (e.g. AIU) from the registry, institution, dates, sorting, paging; never drafts or private", async () => {
  const all = await discoverTournaments({ q: tag }, null);
  assert.deepEqual(all.items.map((i) => i.slug).sort(), [T.Done.slug, T.Public.slug].sort(), "only public tournaments");
  assert.equal((await discoverTournaments({ q: `PUBLIC ${tag}`.toLowerCase() }, null)).total, 1, "case-insensitive search");
  assert.equal((await discoverTournaments({ q: tag, sport: S.sport }, null)).items[0].slug, T.Public.slug);
  assert.equal((await discoverTournaments({ q: tag, event: "Open" }, null)).items[0]?.slug, T.Done.slug);
  assert.equal((await discoverTournaments({ q: tag, status: "completed" }, null)).items[0]?.slug, T.Done.slug);
  assert.equal((await discoverTournaments({ q: tag, status: "registration" }, null)).items[0]?.slug, T.Public.slug);
  assert.equal((await discoverTournaments({ q: tag, scope: "INTERNAL" }, null)).items[0]?.slug, T.Done.slug);
  assert.equal((await discoverTournaments({ q: tag, body: S.body }, null)).items[0]?.slug, T.Done.slug, "governing body filter");
  assert.equal((await discoverTournaments({ q: tag, scope: "AIU" }, null)).total, 2, "no hard-coded AIU scope: an unknown scope filters nothing");
  assert.ok((await discoveryOptions(null)).bodies.some((b) => b.id === S.body), "body offered because a public tournament links it");
  assert.equal((await discoverTournaments({ q: tag, institution: S.inst }, null)).items[0]?.slug, T.Public.slug);
  assert.equal((await discoverTournaments({ q: tag, from: "2027-01-01", to: "2027-12-31" }, null)).items[0]?.slug, T.Public.slug);
  assert.equal((await discoverTournaments({ q: tag, from: "2030-01-01" }, null)).total, 0, "empty result");
  assert.equal((await discoverTournaments({ q: tag }, null)).items[0].slug, T.Public.slug, "upcoming first, finished last");
  assert.equal((await discoverTournaments({ q: tag, sort: "results" }, null)).total, 2);
  assert.equal((await discoverTournaments({ q: tag }, { role: "STUDENT", isOurUniversity: true })).total, 3, "internal included for MIT-WPU viewers");
  assert.ok(PAGE_SIZE >= 6);
  assert.equal((await discoverTournaments({ q: tag, page: 2 }, null)).items.length, 0, "paging");
  const live = (await discoverTournaments({ q: `Public ${tag}` }, null)).items[0];
  assert.equal(live.live, 1); assert.equal(live.status.label, "Registration open");
});

test("status words come from the lifecycle and live matches, never from dates", () => {
  assert.equal(tournamentStatus("PUBLISHED", 0).label, "Upcoming");
  assert.equal(tournamentStatus("REGISTRATION_OPEN", 0).label, "Registration open");
  assert.equal(tournamentStatus("FIXTURES_GENERATED", 0).label, "Fixtures released");
  assert.equal(tournamentStatus("TOURNAMENT_IN_PROGRESS", 2).label, "Live");
  assert.equal(tournamentStatus("TOURNAMENT_IN_PROGRESS", 0).label, "In progress");
  assert.equal(tournamentStatus("SUSPENDED", 0).label, "Paused");
  assert.equal(tournamentStatus("POSTPONED", 0).label, "Postponed");
  assert.equal(tournamentStatus("RESULTS_VERIFIED", 0).label, "Completed");
  assert.equal(tournamentStatus("CANCELLED", 0).label, "Cancelled");
});

test("registration action follows Part 5: open, closed, full, restricted, none", async () => {
  const base = await prisma.tournament.findUniqueOrThrow({ where: { id: T.Public.id } });
  let r = await registrationAction(base);
  assert.ok(r.open && r.actions[0].href.includes(`#t-${base.id}`));
  r = await registrationAction({ ...base, registrationClosesAt: new Date(Date.now() - 60_000) });
  assert.ok(!r.open && /closed/.test(r.message));
  r = await registrationAction({ ...base, status: "TOURNAMENT_IN_PROGRESS" });
  assert.ok(!r.open && /closed/.test(r.message));
  r = await registrationAction({ ...base, hasRegistration: false });
  assert.ok(!r.open && /doesn't take registrations/.test(r.message));
  const s = await prisma.student.create({ data: { studentType: "OUTSIDE_INDIAN", status: "APPROVED", fullName: `Reg ${tag}` } });
  ids.students.push(s.id);
  await prisma.registration.create({ data: { studentId: s.id, eventId: S.ev, tournamentId: T.Public.id, status: "SUBMITTED" } });
  r = await registrationAction({ ...base, participantLimit: 1 });
  assert.ok(!r.open && /full/.test(r.message));
  await prisma.tournamentConfigRevision.create({ data: { tournamentId: T.Public.id, version: 1, kind: "PUBLISHED", snapshot: JSON.stringify({ sections: { registration: { modes: ["TEAM"] } } }), actorId: staff.id, actorName: staff.name } });
  r = await registrationAction({ ...base, teamLimit: 3 });
  assert.ok(!r.open && /full or restricted/.test(r.message), "team-only registration with the team limit reached");
  r = await registrationAction(base);
  assert.ok(r.open && r.actions.some((a) => /team/i.test(a.label)) && !r.actions.some((a) => /athlete/i.test(a.label)));
  await prisma.tournamentConfigRevision.deleteMany({ where: { tournamentId: T.Public.id } });
  await prisma.registration.deleteMany({ where: { studentId: s.id } });
});

test("score visibility: live per setting; provisional only when allowed; disputed never", () => {
  const on = { publicLiveScores: true, resultsVisibility: "APPROVED" };
  assert.deepEqual(scoreVisibility({ opStatus: "IN_PROGRESS", resultStatus: "LIVE", homeScore: 1 }, on), { show: true, provisional: false });
  assert.equal(scoreVisibility({ opStatus: "IN_PROGRESS", resultStatus: "LIVE", homeScore: 1 }, { ...on, publicLiveScores: false }).show, false);
  assert.equal(scoreVisibility({ opStatus: "RESULT_PENDING_REVIEW", resultStatus: "PENDING_CONFIRMATION", homeScore: 1 }, on).show, false);
  assert.deepEqual(scoreVisibility({ opStatus: "RESULT_PENDING_REVIEW", resultStatus: "PENDING_CONFIRMATION", homeScore: 1 }, { ...on, resultsVisibility: "PROVISIONAL" }), { show: true, provisional: true });
  assert.equal(scoreVisibility({ opStatus: "DISPUTED", resultStatus: "DISPUTED", homeScore: 1 }, { ...on, resultsVisibility: "PROVISIONAL" }).show, false);
  assert.equal(scoreVisibility({ opStatus: "RESULT_APPROVED", resultStatus: "FINALIZED", homeScore: 1 }, on).show, true);
});

test("fixtures: unpublished hidden, private tournament's events excluded, changes flagged, placeholders, scores per rules", async () => {
  const rows = await publicMatches(T.Public.id);
  const byId = new Map(rows.map((r) => [r.id, r]));
  assert.ok(!byId.has(S.draft), "unpublished fixture hidden");
  assert.equal(byId.get(S.pending)!.score, null, "pending result hidden by default");
  assert.equal(byId.get(S.disputed)!.score, null); assert.ok(byId.get(S.disputed)!.underReview);
  assert.equal(byId.get(S.m2)!.score, "2–0");
  assert.equal(byId.get(S.live)!.score, "1–0");
  assert.equal(byId.get(S.moved)!.changed?.kind, "RESCHEDULED");
  assert.equal(byId.get(S.final)!.home, "Winner of Match 3");
  assert.equal((await publicMatches(T.Public.id, { status: "changed" })).length, 1);
  await prisma.tournamentSettings.upsert({ where: { tournamentId: T.Public.id }, create: { tournamentId: T.Public.id, publicPortal: JSON.stringify({ resultsVisibility: "PROVISIONAL" }), matchOps: JSON.stringify({ publicLiveScores: false }) }, update: { publicPortal: JSON.stringify({ resultsVisibility: "PROVISIONAL" }), matchOps: JSON.stringify({ publicLiveScores: false }) } });
  const rows2 = new Map((await publicMatches(T.Public.id)).map((r) => [r.id, r]));
  assert.ok(rows2.get(S.pending)!.provisional && rows2.get(S.pending)!.score === "5–0");
  assert.equal(rows2.get(S.live)!.score, null, "live scores switched off");
  await prisma.tournamentSettings.update({ where: { tournamentId: T.Public.id }, data: { publicPortal: "{}", matchOps: "{}" } });
  assert.equal(await prisma.match.count({ where: { id: S.privMatch, event: PUBLIC_EVENT_WHERE } }), 0, "home / events pages can't see a private tournament's match");
});

test("standings use the event's own tie-breakers and only approved results", async () => {
  const st = await publicStandings(T.Public.id);
  const rows = st[0].tables[0].rows;
  assert.deepEqual(rows.map((r) => r.name.split(" ")[0]), ["Beta", "Alpha", "Gamma"], "tie on points broken by goals scored (configured)");
  assert.equal(rows.find((r) => r.name.startsWith("Gamma"))!.p, 2, "pending and disputed results don't count");
});

test("teams: approved only; rosters and captains only when public; never personal data", async () => {
  let teams = await publicTeams(T.Public.id, resolvePortal("{}"));
  assert.equal(teams.length, 3, "withdrawn team hidden");
  assert.ok(teams.every((t) => t.members === null && t.captain === null));
  teams = await publicTeams(T.Public.id, resolvePortal(JSON.stringify({ showRosters: true, showCaptains: true })));
  const alpha = teams.find((t) => t.name.startsWith("Alpha"))!;
  assert.deepEqual(alpha.members, [{ name: `Alpha Player ${tag}`, shirt: 7, position: null }]);
  assert.equal(alpha.captain, `Alpha Player ${tag}`);
  const json = JSON.stringify(teams);
  for (const leak of ["2004-05-06", "@private.example", "+9190000", "dob", "mobile"]) assert.ok(!json.includes(leak), `no ${leak}`);
  assert.deepEqual(await publicTeams(T.Public.id, resolvePortal(JSON.stringify({ showTeams: false }))), []);
});

test("public match view: published & visible only; no incidents, cards or officials by default; names only with public rosters", async () => {
  assert.equal(await publicMatchDetail(S.draft, null), null);
  assert.equal(await publicMatchDetail(S.privMatch, null), null);
  const d = (await publicMatchDetail(S.live, null))!;
  assert.ok(d.m.live && d.m.score?.home === 1);
  assert.deepEqual(d.m.timeline.map((e) => e.kind), ["SCORE"], "the card and the incident aren't public");
  assert.equal(d.m.timeline[0].player, null, "no player names while rosters are private");
  assert.deepEqual(d.m.officials, []);
  assert.ok(!JSON.stringify(d).includes("Private injury details"));
  await prisma.tournamentSettings.upsert({ where: { tournamentId: T.Public.id }, create: { tournamentId: T.Public.id, publicPortal: JSON.stringify({ showRosters: true, showOfficials: true }) }, update: { publicPortal: JSON.stringify({ showRosters: true, showOfficials: true }) } });
  const d2 = (await publicMatchDetail(S.live, null))!;
  assert.equal(d2.m.timeline[0].player, `Beta Player ${tag}`);
  assert.equal(d2.m.officials.length, 1);
  await prisma.tournamentSettings.update({ where: { tournamentId: T.Public.id }, data: { publicPortal: "{}" } });
  const pend = (await publicMatchDetail(S.pending, null))!;
  assert.equal(pend.m.score, null, "pending result hidden on the match page too");
});

test("announcements: drafts and unpublished never public; scheduled appear at their time; edits keep history", async () => {
  const draft = await createTournamentAnnouncement(T.Public.id, { title: "Draft note", body: "Not yet", category: "GENERAL", priority: "NORMAL", publish: "DRAFT" }, staff, null);
  const later = await createTournamentAnnouncement(T.Public.id, { title: "Later note", body: "Tomorrow", category: "SCHEDULE", priority: "IMPORTANT", publish: "SCHEDULE", publishAt: new Date(Date.now() + 3600_000) }, staff, null);
  const now = await createTournamentAnnouncement(T.Public.id, { title: "Venue change", body: "Court 2", category: "VENUE", priority: "URGENT", publish: "NOW" }, staff, null);
  let pub = await publicAnnouncements(T.Public.id);
  assert.deepEqual(pub.map((a) => a.title), ["Venue change"]);
  await prisma.announcement.update({ where: { id: later.id }, data: { publishAt: new Date(Date.now() - 1000) } });
  pub = await publicAnnouncements(T.Public.id);
  assert.deepEqual(pub.map((a) => a.title), ["Venue change", "Later note"], "urgent first, then the due scheduled one");
  await editTournamentAnnouncement(now.id, T.Public.id, { title: "Venue change (updated)", body: "Court 3", category: "VENUE", priority: "URGENT" }, staff, null);
  await setAnnouncementStatus(now.id, T.Public.id, "UNPUBLISHED", null, staff, null);
  pub = await publicAnnouncements(T.Public.id);
  assert.ok(!pub.some((a) => a.id === now.id));
  const revs = await prisma.announcementRevision.findMany({ where: { announcementId: now.id }, orderBy: { createdAt: "asc" } });
  assert.deepEqual(revs.map((r) => r.action), ["PUBLISHED", "EDITED", "UNPUBLISHED"]);
  assert.equal(revs[0].title, "Venue change", "the original text is kept");
  await assert.rejects(setAnnouncementStatus(draft.id, T.Private.id, "PUBLISHED", null, staff, null), "another tournament's announcement can't be touched through this one");
  await assert.rejects(createTournamentAnnouncement(T.Public.id, { title: "x", body: "y", category: "GENERAL", priority: "NORMAL", publish: "SCHEDULE", publishAt: new Date(Date.now() - 1000) }, staff, null));
});

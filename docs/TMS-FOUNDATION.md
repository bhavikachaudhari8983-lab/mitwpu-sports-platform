# Tournament Management System: status, architecture and limits

Updated 29 Nov 2026. Status reflects **tested** behaviour: ✅ done and tested · 🟡 works, with a stated gap · ⬜ not built.
Tests: `npm run test:unit` (39 database-backed tests, incl. a full tournament) and the browser suites `npm run test:e2e` (84). Run browser suites against a separate build folder (`NEXT_DIST_DIR=.next-e2e`) so they don't clash with a running dev server.

## 1. Architecture and where data lives

| Layer | What is used | Where the data is |
|---|---|---|
| App | Next.js 15 (App Router), React 19, TypeScript, Tailwind 4 | — |
| Database | Prisma 6. SQLite locally, **PostgreSQL on Supabase (Mumbai)** in production | All structured records: tournaments, lifecycle history, entries, teams, verification decisions, matches, score events, results, disputes, attendance, schedule changes, notifications + deliveries, certificates, audit log |
| Files | Private uploads folder locally; **private Supabase Storage bucket `uploads`** in production, served only through permission-checked routes | Photos, ID and eligibility documents, AIU cards |
| Offline (scoring phones) | IndexedDB (`mitwpu-scoring`) + a service worker (`public/sw.js`) | The device's outbox of score events (until the server accepts them) and cached scorer pages. Never authoritative |
| Auth | next-auth: staff email + password; students by one-time code | Sessions (JWT); roles re-checked from the database on every request |

Supabase is used as managed PostgreSQL + private storage. **Supabase Auth, Row Level Security and Realtime are not used**:
browsers never talk to Supabase directly; the app server holds the only credentials and enforces every permission
(`src/lib/permissions.ts`). RLS would become necessary only if a client were given direct database access.

**Migrations (production PostgreSQL):** `prisma/migrations/00_init` is the full current schema (46 tables) as a
PostgreSQL baseline. Production was created with `db push`, so it is marked as already applied once:
`DATABASE_URL=<production> npm run db:baseline` (after first bringing it up to date with `prisma db push`, see §6).
From then on every schema change gets a reviewed SQL file: `DATABASE_URL=<production or staging> npm run db:migration:new -- <name>`
writes `prisma/migrations/<timestamp>_<name>/migration.sql` (warns if it drops data); apply with `npm run db:migrate:deploy`.
Local development keeps SQLite with `db push` (no local PostgreSQL is installed); the migration files are only used
against PostgreSQL. Constraints used: unique registration numbers, unique tournament-staff roles, unique client event
ids, foreign keys with explicit delete rules.

## 2. Status against the brief

| Task | Status | What exists (tested) | Gap / limit |
|---|---|---|---|
| 1 Audit | ✅ | This document; nothing working was removed | — |
| 2 Lifecycle | ✅ | 12 stages + Suspended / Postponed / Cancelled; resume to the stage left; reasons; permanent history (who, when, from, to, reason, skipped); audit; **stage guards** (can't confirm participants with pending entries, generate-stage without fixtures, complete with unplayed matches, verify results with unconfirmed/disputed ones, mark certificates issued without certificates); admins may skip with a reason | Notifications on tournament-level stage changes |
| 3 Configuration | ✅ | Description, venues, timezone, rules, terms, withdrawal and disqualification policy, committee, sponsors, contacts, emergency info, required documents, entry fee, age cut-off, who can enter, host institution; per event: format, sport rule overrides, periods, squad min/max, substitutes, rest time, tie-breakers, seeding, groups/qualifiers, Swiss rounds | Logo and banner uploads per tournament |
| 3 Sport rules | ✅ | Rule sets for badminton, table tennis, volleyball, tennis (games), football, futsal, basketball, kabaddi, handball, hockey, cricket, chess, e-sports, wrestling, judo, boxing, taekwondo, karate, athletics, swimming (`src/lib/sport-rules.ts`, 14 tests) | Tennis is scored in games, not points-within-games |
| 4 Registration | ✅ | Individual wizard (identity, documents, consent); AIU Student ID, NSRS ID, AIU card; per-entry statuses (submitted, pending verification, approved, rejected, incomplete, waitlisted, withdrawn, disqualified) with history and reasons the athlete sees; unique registration numbers; automatic waitlist when full; duplicate prevention; team managers register squads (own institution only), submit, request replacements | Online payment (fees are recorded as paid by staff) |
| 5 Verification | ✅ | Per-item checklist (identity, age, institution, student status, eligibility, documents, category, payment, AIU) with who/when/notes, correction requests, overrides (permission + reason), full history; failed items block verification; unverified athletes never reach fixtures | AIU IDs can't be checked automatically (AIU has no API; see `AIU-ATHLETE-VERIFICATION.md`) |
| 6 Fixtures | ✅ | League, knockout (byes, seeding), groups → knockout (crossed), double elimination (4/8/16/32), Swiss (no rematches, fair byes), seeding random/seeded/manual, match numbers, groups, courts, times, officials, clash checks | Double elimination needs 4/8/16/32 entrants |
| 7 Schedule changes | ✅ | Postpone/cancel/reinstate/reschedule/court change; old schedule preserved (before/after, reason, who, affected); athletes notified; public "schedule updates"; tournament postpone/suspend/cancel/resume | Weather/technical interruptions are recorded as match interruptions (scorer) |
| 8 Check-in | ✅ | QR or manual check-in for athletes, officials; late / no-show / excused with notes; eligibility re-checked at check-in (QR alone is not proof); equipment flag; who and when | Team-level check-in UI (API supports it) |
| 9 Live scoring | ✅ | Sport-specific controls; every event stored individually (type, side, value, period, device, sequence, time, official); undo = reversal; interruptions; result workflow LIVE → PENDING_CONFIRMATION → CONFIRMED, DISPUTED → UNDER_REVIEW → CORRECTED; disputed results hidden publicly and not counted | — (match clock added: start/stop recorded as events, works offline, resets each period) |
| 10 Offline | ✅ | IndexedDB outbox survives refresh/crash/restart; per-device sequence; truthful status (online, offline, syncing, sync failed, pending); retries; manual sync; idempotent server; one primary scoring device; conflicts recorded, never overwritten; organiser hand-over | Venue mode (§3) covers several phones with no internet. Background Sync API not used (retries run while the page is open) |
| 11 Public display | ✅ | `/tournaments`, `/tournaments/<slug>` (info, live, upcoming, postponed, results, schedule updates, announcements), `/tournaments/<slug>/scoreboard` for big screens; no private data | — (visual brackets added for knockout, groups→knockout and double elimination) |
| 12 Results / rankings | ✅ | Confirmed results only; tie-breakers (points, head-to-head, difference, scored, wins); group tables; knockout and double-elimination progression; podium suggestion; medal tally | Player statistics |
| 13 Certificates | ✅ | Participation, gold/silver/bronze, individual awards, officials, referees, volunteers, organisers; QR + public verify; revoke; reissue (new code linked to the old); winner certificates only after results are verified | Custom templates and uploaded signatures |
| 14 Notifications | 🟡 | In-portal + email; per-channel delivery records (sent / failed / not configured / pending); schedule changes, entry decisions, results, announcements | SMS and WhatsApp providers aren't connected (recorded as NOT_CONFIGURED, never as sent) |
| 15 Roles | ✅ | Global roles + tournament roles (tournament admin, organiser, registration manager, verification officer, referee, scorer, venue coordinator) + team managers; court-limited roles; checked on the server for every action | — (tournament staff open their tournament's dashboard, stage controls and competition screens; officials see "My tournaments") |
| 16–17 Data / storage | ✅ | Normalised schema, history tables, private files | Production uses migration files from now on (§1); local development stays on SQLite |
| 18 Security | ✅ | Server-side permissions, rate limits, private documents, masked exports, formula-injection-safe CSV, audit | Signed expiring URLs for documents (currently streamed through a permission-checked route) |
| 19 Audit | ✅ | Every important action with actor, entity, old and new values, reason; searchable audit page; per-tournament audit export | — |
| 20 Dashboards | ✅ | Organiser dashboard per tournament (real counts, next-stage blocker, disputes, sync conflicts, certificates, notifications); scorer list; athlete "My entries / games" | — |
| 21 Exports | ✅ | 14 CSV reports per tournament; PDF for fixtures, results, standings, medals; permission-checked and logged | Financial report (no payments yet) |
| 22 Reliability | 🟡 | Error, empty, offline and failed-sync states; crash recovery for scoring; duplicate prevention | Backups are Supabase's (verify the plan's backup schedule) |
| 23 Tests | ✅ | 6 unit/integration suites incl. a full tournament from creation to archive | — |

## 3. Offline: one phone, and a whole venue without internet

**One phone, no signal:** every action is saved on the phone first (IndexedDB), survives refresh and restarts, and
uploads when signal returns. Only one phone scores a match; others are refused until the organiser hands over.

**Several phones, no internet at the venue (venue mode, tested end to end):**
1. Before the event, an admin downloads the **venue pack** (tournament dashboard → *Download venue pack*). It holds the
   tournament's matches, teams, athletes' names/Sports IDs/statuses (no documents, contacts or dates of birth), officials'
   logins and a 30-day upload key for that tournament only.
2. On a laptop: `DATABASE_URL=file:./venue.db npx prisma db push`, then `DATABASE_URL=file:./venue.db npm run venue:import -- venue-pack.json`,
   then `npm run build` and start it on the venue Wi-Fi:
   `DATABASE_URL=file:./venue.db NEXTAUTH_URL=http://<laptop-ip>:3000 npm run start -- -H 0.0.0.0`.
3. Officials open `http://<laptop-ip>:3000/score` on their phones and sign in as usual. All phones and the venue
   scoreboard see the same live scores (the laptop is the server).
4. When internet is back: `DATABASE_URL=file:./venue.db npm run venue:push -- venue-pack.json https://<main-server>`.
   Events (by id), results, protests and check-ins are applied; running it again changes nothing.

Limits: on plain `http://` at the venue the scoring page can't install its offline cache (browsers allow service workers
only on HTTPS), so phones must stay on the venue Wi-Fi; saving on the phone still works. Changes made on the main
server to the same matches during the event (e.g. a result typed in centrally) win over the venue's copy, and the
upload report lists any difference.

## 4. One platform for MIT-WPU and other universities

- **Today:** other universities' students and team managers take part in tournaments set to "Open to other universities" or "AIU"; a tournament can name another host institution.
- **Not built:** other universities running fully separate tournaments on the platform with their own staff, branding and data separation (multi-tenant). Decide with the Director of Sports before building it.

## 5. Integrations still to connect (need your accounts)

- **Email:** the code sends through SMTP (`SMTP_*` settings) and records real delivery. Vercel Marketplace offers **Resend**.
- **Payments:** fees are recorded as paid by staff. Vercel Marketplace offers **Stripe**. (AIU itself uses Razorpay; Stripe
  is the Marketplace option, and it can take Indian cards and UPI.)
- **SMS / WhatsApp:** not in the Vercel Marketplace. In India, SMS needs DLT registration (TRAI) with an approved sender
  ID and templates; WhatsApp needs a verified Meta Business account. Until a provider is chosen, both are recorded as
  NOT_CONFIGURED, never as sent.

## 6. To apply on production (nothing has been deployed)

1. `DATABASE_URL=<production> npx prisma db push` (additive changes only).
2. `DATABASE_URL=<production> npm run db:baseline` (marks the migration baseline as applied).
3. `DATABASE_URL=<production> npm run tms:upgrade` (maps old statuses, gives existing entries a status and number,
   marks past results confirmed).
4. Deploy. Officials reload the scoring page once.

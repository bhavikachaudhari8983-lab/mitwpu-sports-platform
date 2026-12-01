# Database, backend and real-data audit (1 Dec 2026)

## Verdict
MIT-WPU Sports & Gymkhana is a **genuinely database-backed system**. Every module reads and writes PostgreSQL / SQLite
through server-side code. There is no client-side "fake persistence", and every one of the 105 tables is used.

It still feels like a demo for three verified reasons:
1. **The live site is two weeks old.** The live Supabase database and the deployed code match commit `f603cc7`
   (25 Nov), from before Part 1. None of Parts 1–10 has been migrated or deployed.
2. **The live data is the demo seed**, and the live site deliberately runs with `DEMO_MODE=true`. In that mode the
   *external* systems (university ERP, DigiLocker, passport check, SMS/OTP delivery) are simulated.
3. The audit found **one critical security hole on the live database**, described below. The fix is written and
   tested, but **not yet applied, because it needs your approval**.

### How this was verified
- **Live Supabase database:** inspected read-only. Every query ran inside a `READ ONLY` transaction using the
  connection settings in `.env.production.local`, and no credentials were printed.
- **Exploitability:** one REST check, requesting row counts only and transferring no row data.
- **Upgrade rehearsal:** done on a local PostgreSQL (PGlite) built from the exact live schema.

**Nothing on the live database was changed.** An attempt to apply the security fix was stopped by the permission
guard, as it should be.

---

## 1. Supabase project: what is actually there (verified)

| Area | Finding |
|---|---|
| Database | PostgreSQL 17.12. The app connects as `postgres` (the table owner), pooled on port 6543 with `pgbouncer=true`, direct on 5432 |
| Tables (`public`) | **34**, all owned by `postgres`. The repository defines **105**: 71 are missing on live |
| Foreign keys / indexes | 47 foreign keys, 84 indexes (Prisma creates unique *indexes* rather than constraints) |
| Views, functions, triggers, enums | None (statuses are text columns validated in code) |
| Migration history | **None.** There is no `_prisma_migrations` table: the live schema was created with `prisma db push` and is unversioned |
| **Row Level Security** | **OFF on all 34 tables, 0 policies** |
| **API role grants** | **`anon` and `authenticated` have SELECT / INSERT / UPDATE / DELETE on all 34 tables** (Supabase defaults) |
| **Exploitability** | **Confirmed:** with only the public anon key, the REST API returned row counts for `StaffUser` (5), `Student` (52), `OtpChallenge` (5) and `Document` (70). Grants include writes |
| Supabase Auth | **Not used** (`auth.users` = 0). Sign-in is the app's own NextAuth: bcrypt passwords, lockout, session versioning, OTP for students. This is by design; there is no second auth system to remove |
| Storage | One bucket, `uploads`: **private**, 5 MB limit. `storage.objects` has RLS on and no public policies. The app uses the service-role key **on the server only** and serves files through permission-checked routes |
| Realtime | `supabase_realtime` publication with **0 tables**. Live scores use the app's own SSE + polling (Part 10) |
| Live data | 52 students (51 match the demo seed; one record doesn't and may be a real person, not opened), 5 staff (all `.example`), 2 tournaments, 51 registrations, 13 matches, 18 certificates, 84 audit records |

### Live table inventory
Every table is used by the application. "Live rows" are PostgreSQL's live-row statistics.

| Table | Purpose | Live rows | RLS / policies | Exposed to `anon` before the fix |
|---|---|---|---|---|
| StaffUser | Staff accounts (bcrypt hashes) | 5 | off / 0 | **yes** |
| Student | Athlete profiles (DOB, contact, IDs) | 52 | off / 0 | **yes** |
| OtpChallenge | Student sign-in codes (hashed) | 5 | off / 0 | **yes** |
| Document | Athlete document metadata (files in private Storage) | 70 | off / 0 | **yes** |
| Registration | Event entries | 51 | off / 0 | **yes** |
| VerificationCheck | Desk checks | 36 | off / 0 | **yes** |
| AuditLog | Audit trail | 84 | off / 0 | **yes** |
| Tournament, Event, Sport, AgeCategory, WeightCategory | Competition structure | 2 / 40 / 15 / 4 / 56 | off / 0 | **yes** |
| Team, TeamMember | Squads | 4 / 28 | off / 0 | **yes** |
| Match, MatchOfficial, ScoreEvent, Placing, Measurement, WeighIn | Matches and results | 13 / 2 / 3 / 10 / 5 / 1 | off / 0 | **yes** |
| Certificate | Certificates | 18 | off / 0 | **yes** |
| Venue, Court, Campus, School, College | Places and institutions (older model) | 1 / 5 / 1 / 8 / 2 | off / 0 | **yes** |
| Announcement, Notification, Setting | Messages and settings | 3 / 0 / 3 | off / 0 | **yes** |
| AgeConcern, DobCorrection, EventChangeRequest, DeletionRequest, ReviewLock | Review workflows | 1 / 1 / 1 / 0 / 0 | off / 0 | **yes** |

The 71 tables missing on live include role assignments, the institution registry, delegations, tournament settings,
registration documents, verification cases, draws, team sheets, results and the public portal. They exist in the
repository and in the local databases. The verified catch-up script creates them (§9).

## 2. Data model (repository, 105 tables, 121 foreign keys)
- **Relational model:** the core relationships use real foreign keys. Teams point to their tournament, event and
  institution; registrations to their student and event; matches to their event, teams and court; verification
  cases to their student and tournament; draws to their event. Institutions are registry records referenced by ID
  (Part 2), not typed names; older free-text fields are kept only for display and history.
- **References without a database foreign key:** 238 `…Id` columns have none.
  - Most are deliberate history and actor references (who did what), kept soft so that removing an account never
    breaks audit history.
  - Some are **structural**: the Part 5 registration child tables (answers, snapshots, documents, declarations,
    history), `RoleAssignment.staffId`, `TournamentSport.sportId`, `TournamentVenue.venueId`, match-sheet players and
    others.
  - The application keeps them consistent, but the database doesn't enforce it.
- **A bug this caused (found and fixed):** see §5.

## 3. Module ↔ database matrix
"RLS" refers to Supabase's API exposure. Application permissions are enforced on the server for every module
(`can()`, scoped roles). Unrelated staff get 404; a missing permission gets 403, which is audited.

| Module | Main tables | Real DB? | CRUD working? (tested) | RLS (live) | Status |
|---|---|---|---|---|---|
| 1 Foundation & roles | StaffUser, RoleAssignment, AuthToken, AuditLog | Yes (Prisma, server) | Yes: access-control unit (14) + access e2e | Off. Fix ready (§9) | Works locally; **not on live** |
| 2 Institutions & delegations | Institution*, Delegation*, TournamentInvitation | Yes | Yes: institutions unit + e2e | Off. Fix ready | Not on live |
| 3 Tournament lifecycle | Tournament, TournamentStatusChange, TournamentReview… | Yes | Yes: lifecycle unit + e2e | Off. Fix ready | Live has the old 3-status model |
| 4 Settings & rules | TournamentSettings, Rulebook, Criterion, ConfigRevision… | Yes | Yes: settings unit + e2e | Off. Fix ready | Not on live |
| 5 Registrations | Registration*, RegistrationDocument (Storage) | Yes | Yes: registrations unit + e2e (14) | Off. Fix ready | Not on live |
| 6 Verification | VerificationCase/Requirement/Review/Appeal | Yes | Yes: verification unit + e2e | Off. Fix ready | Not on live |
| 7 Teams & squads | Team, TeamMember, SquadVersion, ReplacementRequest | Yes | Yes: squads unit + e2e | Off. Fix ready | Not on live |
| 8 Draws & fixtures | Draw, Match, Heat, ScheduleChange… | Yes | Yes: fixtures unit + e2e | Off. Fix ready | Not on live |
| 9 Match operations | ScoreEvent, MatchResult, TeamSheet, Incident, SyncConflict… | Yes (plus an offline queue in the browser that syncs to the server) | Yes: live-scoring / match-ops unit + e2e | Off. Fix ready | Not on live |
| 10 Public portal | Read models over the above, Announcement, TournamentSlug | Yes | Yes: portal unit + e2e | Off. Fix ready | Not on live |

## 4. Mock data and local-only state
| Found | Where | Verdict |
|---|---|---|
| Simulated ERP, DigiLocker, Aadhaar Offline, passport check, admissions, SMS/OTP delivery, messaging | `src/services/mock/*`, behind one registry `src/services/index.ts` | **Legitimate stand-ins for external systems** that need university contracts. They answer only in demo mode: in production without `DEMO_MODE=true` they refuse with "not connected yet". The live site runs with `DEMO_MODE=true` on purpose. **Going live needs the real integrations** (§10) |
| Demo seed | `prisma/seed.ts` | Test fixture. Refuses to run unless the database is local SQLite, or `ALLOW_DEMO_SEED=1` is set for a throwaway database |
| `localStorage` | Theme, sidebar state, tournament-wizard draft | UI convenience; the server stays the source of truth |
| IndexedDB | Offline match-scoring queue (Part 9) | Intended: events sync to the server and are event-sourced there |
| Hard-coded dashboard numbers, fake scores, static arrays as data | — | **None found.** All counts come from queries. The one fake value found during this phase (scoreboard "0–0") was already fixed |
| Placeholder images | `lib/placeholder-image.ts` | Used only by the mocks and the seed, never presented as a real face |

## 5. Bugs found and fixed
1. **Data-protection deletion left personal data behind.**
   - What it missed: deleting a student (DPDP request) relied on database cascades, but the Part 5–9 tables that
     reference registrations or students by ID have none. Proven on a copy of the test database: the student's
     registration history survived the deletion. By the same mechanism, registration answers, submitted snapshots,
     uploaded registration documents (including stored files), verification decisions, attendance and match-sheet
     lines would too.
   - Fix (`src/lib/data-deletion.ts`): everything is removed in **one transaction**. Match history (scores,
     incidents, substitutions, squads, protests) is **anonymised** so results stay correct. Files are deleted only
     after the database commit.
   - New unit test: `tests/unit/data-deletion.test.ts`.
2. **The same gap in two other hard deletes**, both fixed with the same helper:
   - replacing draft registrations (`/api/register/draft`);
   - deleting a draft team (`lib/teams.ts`).
3. **Live Data API exposure:** fix written and tested (§9), not applied.

## 6. Persistence, CRUD and authorization: actual test results
| Test | Result |
|---|---|
| Unit suite on SQLite | **174 / 174** |
| **Unit suite on PostgreSQL** (local PGlite, schema built by replaying the live upgrade, demo seed) | **174 / 174** |
| Browser suites (create / edit / refresh / sign out and in, across all modules) | **147 / 147** |
| Registrations and verification browser suite | **14 / 14** |
| Audit crawler (8 roles, 255 pages, no access-denied links) | 0 findings |
| Authorization checks in the browser suites | 74 explicit 403 / 404 assertions (unrelated staff, wrong role, other institution, other team, anonymous) |
| RLS lock-down rehearsal | After migration 11: `SET ROLE anon; SELECT … FROM "Student"` → **permission denied**; owner still reads |

**Not tested:** CRUD against the **live** Supabase database. It is on the pre-Part-1 schema, and writing test records
there would mix them into live data. The PostgreSQL rehearsal covers the same engine and the exact upgrade path.

## 7. Authentication (verified in code and tests)
- **Staff:** NextAuth credentials with bcrypt hashes, lockout stored in the database, `sessionVersion` (sign out
  everywhere), and the role re-read from the database on every request (`getSessionUser`).
- **Students:** OTP challenges stored hashed.
- **Permissions:** never from the browser. Middleware is the first gate; every page and API re-checks scoped
  permissions on the server.
- Supabase Auth is not used, and adding it would create the duplicate system the brief warns against.

## 8. RLS model: decision and reasoning
- **How the app reaches the database:** only through server code, as the owner role. Per-role RLS policies would
  never be evaluated for it unless the whole data layer were rebuilt around Supabase JWTs.
- **The correct database-layer control here:** **deny everything to the API roles** (RLS on, no policies, grants
  revoked). Role-based rules stay where they are enforced and tested today, on the server.
- No `USING (true)` policy is added anywhere.

## 9. Migrations
- The repository's migrations `00_init` to `10_public_portal` are additive. New: `11_lock_down_data_api`, which comes
  with `rollback.sql`.
- New verified catch-up file: `prisma/catchup/2026-12-01-live-to-current.sql`. It goes from the live schema to
  today's: 71 new tables, new columns and indexes, no drops, renames or type changes, and every new required column
  has a default.
- **Rehearsed** on PostgreSQL from the exact live schema:
  - catch-up and migration 11 applied cleanly;
  - `prisma migrate diff` against the repository schema then came out **empty**;
  - 105 tables, all with RLS on, and no `anon` access.
- `docs/PRODUCTION-MIGRATION-PLAN.md` is updated: step 0 is the lock-down, then backup → catch-up → record history
  → deploy → backfill.

## 10. Remaining problems (prioritised)
1. ~~CRITICAL: apply migration 11 to the live database~~ **Done 1 Dec 2026**, after a verified backup. All 34 tables
   now refuse the anon key (HTTP 401), data is unchanged, and app access and live pages were verified
   (`docs/audit/migration-11-live.md`).
2. **Bring the live database and site up to date** (plan steps 1–6). This needs your backup confirmation; deploying
   is a separate decision.
3. **Real external integrations** before real users: SMS/OTP delivery (without it, students can't sign in outside
   demo mode), email (SMTP), university ERP, DigiLocker / Aadhaar. Then set `DEMO_MODE=false`.
4. **Demo data on live:** remove or keep, as a separate decision after a backup. One live athlete record may belong
   to a real person.
5. **Structural references without foreign keys** (registration child tables, `RoleAssignment.staffId`,
   `TournamentSport.sportId` and others): add foreign keys in a reviewed migration after an orphan check. The
   deletion paths are now correct in code.
6. Rate limits are kept in memory per server instance. A shared store is needed for strict limits on serverless.
7. In live-only checks, the unrecognised student record was left unopened on purpose (privacy).

## 11. Recommended next actions
1. Approve step 0 (lock-down). I apply it, then verify the REST API returns nothing and the live pages still load.
2. Take or confirm a Supabase backup; then run the catch-up, record the history, deploy, backfill.
3. Decide on the external providers (SMS first). Then switch demo mode off on a staging copy before production.

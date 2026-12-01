# Migration 11 on the live database: change record (1 Dec 2026)

**Approved by the project owner.** Only `prisma/migrations/11_lock_down_data_api/migration.sql` was applied.
- No deploy.
- No other migration.
- No data change.

## 1. Backup (before the change)
- A logical backup of every row in all 34 tables, each table's columns, and the full security state (RLS flags,
  952 grants, default privileges, policies). Taken from one consistent read-only snapshot at 2026-12-01 01:21 UTC.
- Location: `~/mitwpu-db-backups/live-20261201-065123-before-migration-11/` on the project owner's Mac.
  - The folder is readable by that account only; files are `600`.
  - It is **not** in the repository: it contains password hashes and personal data.
- Verified: 34 / 34 tables, 530 / 530 rows matching fresh exact counts on the live database, all file hashes
  matching the manifest, 0 mismatches.
- Not included: Storage files (the change doesn't touch Storage).

## 2. What was executed
- **File:** `migration.sql`, SHA-256 starting `71e8aea575f17521`.
- **Transaction:** one, over the direct connection, as `postgres`.
- **Changes:**
  - Row Level Security enabled on all 34 `public` tables, with no policies and not forced.
  - All table, sequence and function rights revoked from `anon` and `authenticated`.
  - The `postgres` role's default privileges in `public` no longer grant those two roles anything.

## 3. Verification (against the live database and site, after the change)
| Check | Before | After |
|---|---|---|
| Tables with RLS on | 0 / 34 | **34 / 34** (no policies, not forced) |
| Tables where `anon` has any right | 34 / 34 | **0 / 34** |
| `authenticated` SELECT, sequence grants | 34 / 34, granted | **0, 0** |
| Default privileges for new tables | `anon`, `authenticated` included | **only `postgres`, `service_role`** |
| REST API with the anon key: read, 34 tables | 34 × HTTP 200 | **34 × HTTP 401 `42501 permission denied`** |
| REST API with the anon key: insert attempt | — | **HTTP 401**, no row created (checked in the database) |
| Row counts, all 34 tables | 530 | **530**, every table identical to the backup |
| App role over the pooled site connection: reads | OK | **OK** (StaffUser 5, Student 52, Registration 51, Tournament 2, Match 13) |
| App role over the pooled site connection: insert / update / delete | OK | **OK** (test row, rolled back) |
| App role over the direct connection: reads and writes | OK | **OK** |
| Live pages `/`, `/events`, an event page, `/status`, `/register`, `/staff/login`, `/verify`, `/privacy` | 200, no error text | **200, no error text**. All `x-vercel-cache: MISS`, `no-store`, so rendered from the database after the change |
| Certificate verification (database lookup per request) | — | Real code: shown as valid. Made-up code: "not found" |

## 4. Not verified, and why
- **Signed-in flows on the live site** (staff dashboards, approving, scoring) were not driven. Signing in to
  production with the demo accounts' passwords is outside what the assistant may do. The database operations those
  flows use run as the same `postgres` role over the same pooled connection, and that was verified to read and write
  normally.
- **Recommended manual check (2 minutes):**
  1. Sign in at https://mitwpu-sports-platform.vercel.app/staff/login with a demo admin account and open the dashboard.
  2. Sign in as a demo student at `/status`.
- **Parts 5–10 pages** (tournament portal, fixtures, new registrations) aren't on the live site yet: it runs the
  25-Nov code. They were verified on PostgreSQL locally (174 / 174 unit tests).
- **Vercel function logs** were not read (no Vercel CLI or authorised connector in this session).

## 5. Recovery procedure (not needed; kept ready)
Run `prisma/migrations/11_lock_down_data_api/rollback.sql` in one transaction against the live database. It restores
the previous grants and turns RLS off. The exact previous security state is also in `_security-state.json` in the
backup folder.

**Not recommended:** rolling back re-opens every table to the public anon key.

## 6. Remaining security risks
1. Staff and student sign-in on live use the 25-Nov code. The new permission system (Parts 1–10) isn't deployed.
2. Demo mode is on in production. OTPs are shown on screen, which is fine for demo data and not for real users.
3. One live athlete record may belong to a real person (not opened).
4. Rate limits are in memory per server instance.
5. Structural references without foreign keys (see `docs/DATABASE-AUDIT.md` §2).
6. The `service_role` key bypasses RLS by design. It is used only on the server and must never reach the browser.
   The code reads it only in server modules.

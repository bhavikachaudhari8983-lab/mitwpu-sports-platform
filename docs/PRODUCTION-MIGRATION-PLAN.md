# Live database — findings and safe migration plan

> **Updated 1 Dec 2026** (database audit, `docs/DATABASE-AUDIT.md`). The live schema is unchanged since 30 Nov. Two
> changes to the plan: an urgent **step 0** (lock down Supabase's public Data API: RLS was off and the public `anon`
> role could read and change every table), and a new catch-up file reaching Parts 1–10:
> `prisma/catchup/2026-12-01-live-to-current.sql` (rehearsed on PostgreSQL; the 30 Nov file is superseded).

Checked 30 Nov 2026. The check was **read-only**: migration status, schema introspection and row counts. Nothing was changed.

## What the live Supabase database contains

- **34 tables:** the original registration-portal schema, from before the tournament system and Parts 1–3. It is *older* than the baseline migration `00_init`.
- **No migration history:** Prisma has never recorded a migration here. The database was created with `prisma db push`.
- **Data:**

  | Record | Count |
  |---|---|
  | Staff accounts | 5 (all `@….example` demo accounts, one per role) |
  | Athletes | 52 |
  | Entries | 51 |
  | Documents | 70 |
  | Events | 40 |
  | Tournaments | 2 (`Hoop It Up 2027 (demo)` [DRAFT], `MIT-WPU Inter-University Games 2026` [ACTIVE]) |
  | Teams | 4 |
  | Matches | 13 |
  | Certificates | 18 |
  | Audit records | 84 |

  51 of the 52 athletes match the demo seed's patterns. **One athlete record doesn't**, so it may belong to a real person. The plan below keeps every record, so it is safe either way.

## Why `prisma migrate deploy` must NOT be run as it is

`migrate deploy` would start with `00_init`, which creates `StaffUser`, `Student` and other tables that already exist. It would fail partway through. The migration history has to be brought in line with what is actually live first.

## What changes (compared exactly against today's schema)

`prisma/catchup/2026-11-30-live-to-current.sql`:
- Creates **31 tables**.
- Adds **115 columns** (every new required column has a default).
- Adds **67 indexes** and **30 foreign keys**.
- Makes one column optional: `Certificate.studentId` (loosening a rule loses nothing).
- **No drops, renames or type changes.**

Old code keeps working with the new columns, so this step is safe even before the new code is deployed.

## The plan (each step needs your go-ahead)

0. ✅ **Done 1 Dec 2026 (approved): Data API locked down.** See `docs/audit/migration-11-live.md` for the backup, SQL and
   verification. Original text of this step, for the record: **Urgent, independent of everything else: lock down the Data API.** Apply
   `prisma/migrations/11_lock_down_data_api/migration.sql` to the live database (one transaction). It enables Row Level
   Security on every table with no policies and revokes the `anon` / `authenticated` grants. No data changes; the app
   (connected as the table owner `postgres`) is unaffected; reversible with `rollback.sql`. Verify afterwards: the REST
   API returns no rows for the anon key, and the live site's pages still load.

1. **Backup.** Confirm Supabase has a recent backup (Dashboard → Database → Backups), or take one. Supabase's free plan may not keep automatic backups.

2. **Schema catch-up.** Run the catch-up SQL in one transaction:
   ```
   DATABASE_URL=<non-pooled URL> npx prisma db execute --file prisma/catchup/2026-12-01-live-to-current.sql --schema <postgres schema>
   ```

3. **Record the history.** Mark `00_init` through `10_public_portal` as applied (`prisma migrate resolve --applied <name>` for each): the catch-up file already contains everything they create. Then run `npm run db:migrate:deploy`, which applies only `11_lock_down_data_api` (already applied in step 0; it is re-runnable, so this is harmless and records it in the history). Per-part details of 4–10 are in each migration file's header.

4. **Verify.** `prisma migrate status` should say up to date, and `prisma migrate diff` (live vs schema) should be empty.

5. **Deploy the new code to Vercel.** This is a separate decision: it changes the live site. Before deploying, set `CRON_SECRET` in Vercel, and make sure `DATABASE_URL` points to the pooled Postgres URL.

6. **Backfill**, right after the deploy. Running it before would confuse the old code. It runs `npx tsx scripts/upgrade-tms.ts`:
   - Maps the old tournament status `ACTIVE` to a lifecycle stage.
   - Gives old entries a status and registration number.
   - Marks past results as confirmed.
   - Copies tournament staff roles.
   - Assigns tournament codes.
   - Collects institution names into the review list.

   Everything is additive or a status mapping, with history rows written.

7. **Afterwards:**
   - Review Admin → Institutions → Names in older records.
   - Demo accounts and data are still in the live database. Remove or keep them as a separate decision, with a backup first.

## Notes

- The checks used the non-pooled connection from `.env.production.local` (pulled from Vercel). No secrets were printed or saved in the repo.
- If more data is added to the live database before step 2, re-run the comparison and regenerate the catch-up file. It is only valid for the schema it was generated against.

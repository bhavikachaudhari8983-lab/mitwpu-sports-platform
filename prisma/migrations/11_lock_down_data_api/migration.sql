-- 11: Lock down Supabase's public Data API (PostgREST) on the application tables.
--
-- Why: the platform reads and writes its database only from the server (Prisma, connected as the table owner
-- `postgres`). It never uses Supabase's REST/Data API or supabase-js. But Supabase exposes the `public` schema through
-- that API to the `anon` and `authenticated` roles, and by default those roles were granted full rights on every table
-- with Row Level Security off, so anyone holding the (public) anon key could read and change every table.
--
-- What this does (no data is changed, nothing is dropped; fully reversible, see rollback.sql):
--   1. Turns on Row Level Security on every table in `public`, with NO policies: the API roles get no rows at all.
--      The table owner (the app's Prisma connection) is not subject to RLS, so the application is unaffected.
--   2. Revokes all table / sequence / function rights from `anon` and `authenticated` (defence in depth).
--   3. Stops `postgres` granting those rights on tables it creates later (future migrations stay locked down).
-- Re-runnable. Safe on databases without the Supabase roles (it skips them).
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', r.tablename);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated';
    EXECUTE 'REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated';
    EXECUTE 'REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM anon, authenticated';
    EXECUTE 'ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated';
    EXECUTE 'ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated';
    EXECUTE 'ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM anon, authenticated';
  END IF;
END $$;

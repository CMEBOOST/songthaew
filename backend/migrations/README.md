# Database migrations

1. Open the Supabase dashboard and go to the SQL Editor.
2. Paste the contents of `001_schema.sql` and run it.
3. From the repo root, with the service-role env vars set, run:
   `python -m backend.seed_supabase`
4. Optional but recommended: paste and run `002_retention_indexes.sql` (indexes for the scheduled
   cleanup of old GPS history and closed reports; it only creates indexes and is safe to re-run).
5. Paste and run `003_daily_visitors.sql` after 001/002 (needed for the visitors section on the admin overview page;
   counting fails quietly without it). It only adds a table and two functions and is safe to re-run.
6. Paste and run `004_admin_panel.sql` after 001-003 (needed for the admin panel: the `pending` account
   status, the suspension note, the `created_vehicle` flag and the `admin_log` table). It only alters
   `accounts` and adds a table, keeps every existing account `active`, and is safe to re-run.
7. Paste and run `005_vehicle_disable.sql` after 001-004 (needed before vehicles can be disabled: it adds
   `disabled` and `disabled_at` to `vehicles`). Run it before using the disable feature; until then the backend
   still starts and answers the public vehicle list (every vehicle counts as enabled). It only adds two columns,
   leaves existing vehicles enabled, and is safe to re-run.

**Warning:** `001_schema.sql` drops the existing tables (`routes`, `vehicles`,
`drivers`, `trips`, `vehicle_locations` and the new ones) before recreating
them. All data in them is lost; only run it on a database holding seed data.
Re-running the migration does not delete objects already in the `report-images` bucket.

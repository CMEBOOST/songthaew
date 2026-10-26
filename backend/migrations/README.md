# Database migrations

1. Open the Supabase dashboard and go to the SQL Editor.
2. Paste the contents of `001_schema.sql` and run it.
3. From the repo root, with the service-role env vars set, run:
   `python -m backend.seed_supabase`
4. Optional but recommended: paste and run `002_retention_indexes.sql` (indexes for the scheduled
   cleanup of old GPS history and closed reports; it only creates indexes and is safe to re-run).
5. Paste and run `003_daily_visitors.sql` after 001/002 (needed for the admin "ผู้เข้าชม" tab;
   counting fails quietly without it). It only adds a table and two functions and is safe to re-run.

**Warning:** `001_schema.sql` drops the existing tables (`routes`, `vehicles`,
`drivers`, `trips`, `vehicle_locations` and the new ones) before recreating
them. All data in them is lost; only run it on a database holding seed data.
Re-running the migration does not delete objects already in the `report-images` bucket.

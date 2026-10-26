-- Indexes that keep the scheduled cleanup (LOCATION_RETENTION_DAYS / REPORT_RETENTION_DAYS) from scanning whole tables.
-- Safe to run more than once; run it after 001_schema.sql. It never removes any data.

create index if not exists vehicle_locations_recorded_at_idx on vehicle_locations (recorded_at);
create index if not exists reports_closed_at_idx on reports (closed_at) where status = 'closed';

-- 001_schema.sql : songthaew tracker schema (accounts, routes, vehicles, trips, reports).
-- WARNING: this file DROPS the old tables (routes, vehicles, drivers, trips,
-- vehicle_locations) and the new ones before recreating them. The old tables
-- hold only seed data, so re-running is safe. Re-seed afterwards.

drop table if exists report_images cascade;
drop table if exists reports cascade;
drop table if exists vehicle_locations cascade;
drop table if exists trips cascade;
drop table if exists vehicles cascade;
drop table if exists route_paths cascade;
drop table if exists routes cascade;
drop table if exists drivers cascade;
drop table if exists accounts cascade;

create table accounts (
  id uuid primary key default gen_random_uuid(),
  username text not null,
  pin_hash text not null,
  role text not null default 'driver' check (role in ('driver', 'admin')),
  status text not null default 'active' check (status in ('active', 'inactive')),
  created_at timestamptz default now(),
  last_login_at timestamptz
);
create unique index accounts_username_lower_key on accounts (lower(username));

create table routes (
  id text primary key,
  name text not null,
  label text not null,
  color text not null,
  origin_name text,
  destination_name text,
  created_at timestamptz default now()
);

create table route_paths (
  route_id text not null references routes (id) on delete cascade,
  direction text not null check (direction in ('outbound', 'inbound')),
  geojson jsonb not null,
  primary key (route_id, direction)
);

create table vehicles (
  id text primary key,
  route_id text not null references routes (id),
  account_id uuid unique references accounts (id) on delete set null,
  direction text not null default 'outbound' check (direction in ('outbound', 'inbound')),
  status text not null default 'offline' check (status in ('running', 'offline')),
  current_latitude double precision,
  current_longitude double precision,
  current_accuracy double precision,
  last_seen_at timestamptz,
  status_changed_at timestamptz,
  created_at timestamptz default now(),
  constraint vehicles_position_pair check (
    (current_latitude is null and current_longitude is null)
    or (
      current_latitude is not null and current_longitude is not null
      and current_latitude between -90 and 90
      and current_longitude between -180 and 180
    )
  )
);
create unique index vehicles_id_lower_key on vehicles (lower(id));
create index vehicles_route_id_idx on vehicles (route_id);

create table trips (
  id uuid primary key default gen_random_uuid(),
  vehicle_id text not null references vehicles (id),
  account_id uuid not null references accounts (id),
  status text not null default 'running' check (status in ('running', 'stopped')),
  started_at timestamptz default now(),
  stopped_at timestamptz
);
create unique index trips_one_running_per_vehicle on trips (vehicle_id) where status = 'running';
create index trips_vehicle_id_idx on trips (vehicle_id);
create index trips_account_id_idx on trips (account_id);

create table vehicle_locations (
  id bigint generated always as identity primary key,
  vehicle_id text not null references vehicles (id),
  trip_id uuid references trips (id) on delete set null,
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  accuracy double precision,
  recorded_at timestamptz not null default now()
);
create index vehicle_locations_vehicle_recorded_idx on vehicle_locations (vehicle_id, recorded_at desc);
create index vehicle_locations_trip_id_idx on vehicle_locations (trip_id);

create table reports (
  id uuid primary key default gen_random_uuid(),
  message text not null check (char_length(message) between 1 and 2000),
  status text not null default 'new' check (status in ('new', 'closed')),
  created_at timestamptz default now(),
  closed_at timestamptz,
  route_id text references routes (id) on delete set null,
  page text,
  user_agent text
);
create index reports_route_id_idx on reports (route_id);

create table report_images (
  report_id uuid not null references reports (id) on delete cascade,
  position int not null check (position between 0 and 2),
  storage_path text not null,
  content_type text not null,
  primary key (report_id, position)
);

-- Backend uses the service-role key only; RLS on with no policies blocks anon/authenticated.
alter table accounts enable row level security;
alter table routes enable row level security;
alter table route_paths enable row level security;
alter table vehicles enable row level security;
alter table trips enable row level security;
alter table vehicle_locations enable row level security;
alter table reports enable row level security;
alter table report_images enable row level security;

insert into storage.buckets (id, name, public)
values ('report-images', 'report-images', false)
on conflict (id) do nothing;

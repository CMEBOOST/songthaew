-- Admin panel: approve and manage driver accounts. Run after 001_schema.sql (and 003).
-- Safe to run more than once; it removes no data. Existing accounts stay 'active'.

-- accounts.status also accepts 'pending' (001 named the inline check accounts_status_check).
alter table accounts drop constraint if exists accounts_status_check;
alter table accounts add constraint accounts_status_check check (status in ('pending', 'active', 'inactive'));

alter table accounts add column if not exists status_note text;
alter table accounts add column if not exists status_changed_at timestamptz;
-- true when the registration itself created the vehicle (rejecting it may then delete the vehicle).
alter table accounts add column if not exists created_vehicle boolean not null default false;

create table if not exists admin_log (
  id uuid primary key default gen_random_uuid(),
  at timestamptz not null default now(),
  admin_id text,
  action text not null,
  target text not null,
  detail jsonb
);

create index if not exists admin_log_at_idx on admin_log (at desc);

alter table admin_log enable row level security;
revoke all on admin_log from anon, authenticated;

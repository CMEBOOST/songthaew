-- Vehicle management: an admin can disable a vehicle (hidden from passengers, history kept). Run after 001-004.
-- Safe to run more than once; it removes and changes no data. Existing vehicles stay enabled.

alter table vehicles
  add column if not exists disabled boolean not null default false,
  add column if not exists disabled_at timestamptz;

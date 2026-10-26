# Database Schema Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the Supabase schema with the 8-table design (accounts split from drivers, no stops) and make Supabase mode work end to end, including reports and the admin account.

**Architecture:** A SQL migration in `backend/migrations/` is the source of truth. `Storage` keeps its current public method names and the dict shapes `main.py` already consumes (`driver`: `id/username/pin_hash/vehicle_id/role/status`; `vehicle`: `last_updated`, `location`), and does all new-schema mapping inside its Supabase branches. Tests run Supabase paths against an in-memory fake client; nothing in tests contacts Supabase.

**Tech Stack:** FastAPI, supabase-py, Postgres, pytest + TestClient, React/TypeScript (one small change).

**Spec:** `docs/superpowers/specs/2026-10-26-database-schema-redesign-design.md`

## Global Constraints

- Commit messages carry no Claude/AI attribution and no "Generated with" or "Co-authored-by" lines. Commit on a feature branch, never on `main`; never push.
- Never open `backend/.env*`. Never start, stop or restart the user's running servers.
- JSON mode behavior is unchanged: the existing 84 tests must keep passing except tests this plan explicitly rewrites (listed in the tasks).
- Tests never contact Supabase; `backend/tests/conftest.py` keeps `SUPABASE_URL`/`SUPABASE_SERVICE_ROLE_KEY` empty.
- User-facing Thai error strings stay exactly as they are today.
- Tables (exact names): `accounts`, `routes`, `route_paths`, `vehicles`, `trips`, `vehicle_locations`, `reports`, `report_images`. RLS enabled on every table, no policies.
- Storage bucket: `report-images`, private. Object path `<report id>/<index>.<ext>`.
- Report ids exposed by the API are 32-char hex (no hyphens), in both modes.

## Review Focus

1. Username that differs only by case from an existing one (`Driver` vs `driver`) → registration 409, no second account. (Task 3)
2. Registration that fails after the account insert (vehicle already claimed by someone else) → no orphan account left. (Task 3)
3. Inactive account → login 401; Supabase mode without `ADMIN_PIN` → no admin created with a default PIN. (Task 3)
4. Two location updates racing to open a trip → one running trip, second call returns the existing trip id instead of a 500. (Task 4)
5. Report submitted with empty or unknown `route_id` in Supabase mode → stored with `route_id` NULL, not a foreign-key 500; image missing from the bucket → 404 not 500. (Task 5)

---

## File Structure

- Create `backend/migrations/001_schema.sql` — drops old tables, creates the 8 tables, indexes, CHECKs, RLS, bucket.
- Create `backend/migrations/README.md` — how to run it in the Supabase SQL Editor, then the seed script.
- Create `backend/seed_supabase.py` — idempotent upsert of routes, route_paths, vehicles from `seed.json` + GeoJSON files.
- Create `backend/tests/fake_supabase.py` — in-memory fake client (query builder + storage bucket).
- Modify `backend/storage.py` — Supabase branches for the new schema; `client` injection; new methods.
- Modify `backend/geometry.py`, `backend/main.py` — geometry from storage, 409 mapping, inactive login, admin in Supabase mode, reports always supported.
- Modify `backend/data/seed.json` — add `origin_name`/`destination_name` to routes.
- Modify `frontend/src/types.ts`, `frontend/src/lib/geo.ts` — read endpoint names from the route.
- Modify docs: `docs/07-roadmap.md`, `docs/08-development-guide.md`, `docs/09-devlog.md`.
- New tests: `backend/tests/test_migration_sql.py`, `test_supabase_storage.py`, `test_supabase_accounts.py`, `test_supabase_trips.py`, `test_supabase_reports.py`, `test_seed_supabase.py`.

---

### Task 1: Migration SQL

**Files:**
- Create: `backend/migrations/001_schema.sql`, `backend/migrations/README.md`
- Test: `backend/tests/test_migration_sql.py`

**Interfaces:**
- Produces: the column names every later task relies on:
  - `accounts(id uuid pk default gen_random_uuid(), username text not null, pin_hash text not null, role text not null default 'driver' check in (driver,admin), status text not null default 'active' check in (active,inactive), created_at timestamptz default now(), last_login_at timestamptz)`; unique index on `lower(username)`.
  - `routes(id text pk, name text not null, label text not null, color text not null, origin_name text, destination_name text, created_at timestamptz default now())`.
  - `route_paths(route_id text fk routes on delete cascade, direction text check in (outbound,inbound), geojson jsonb not null, primary key (route_id, direction))`.
  - `vehicles(id text pk, route_id text not null fk routes, account_id uuid unique fk accounts on delete set null, direction text not null default 'outbound' check, status text not null default 'offline' check in (running,offline), current_latitude/current_longitude/current_accuracy double precision, last_seen_at timestamptz, status_changed_at timestamptz, created_at timestamptz default now())`; CHECK lat/lon both null or both set and within -90..90 / -180..180; unique index on `lower(id)`.
  - `trips(id uuid pk default gen_random_uuid(), vehicle_id text not null fk, account_id uuid not null fk accounts, status text not null default 'running' check in (running,stopped), started_at timestamptz default now(), stopped_at timestamptz)`; partial unique index `trips_one_running_per_vehicle` on `(vehicle_id) where status = 'running'`.
  - `vehicle_locations(id bigint generated always as identity pk, vehicle_id text not null fk, trip_id uuid fk trips on delete set null, latitude/longitude double precision not null with range CHECKs, accuracy double precision, recorded_at timestamptz not null default now())`; indexes on `(vehicle_id, recorded_at desc)` and `(trip_id)`.
  - `reports(id uuid pk default gen_random_uuid(), message text not null check (char_length(message) between 1 and 2000), status text not null default 'new' check in (new,closed), created_at timestamptz default now(), closed_at timestamptz, route_id text fk routes on delete set null, page text, user_agent text)`.
  - `report_images(report_id uuid fk reports on delete cascade, position int check (position between 0 and 2), storage_path text not null, content_type text not null, primary key (report_id, position))`.
  - FK indexes on `vehicles(route_id)`, `trips(vehicle_id)`, `trips(account_id)`, `reports(route_id)`.

- [ ] **Step 1: Write the failing test** `test_migration_sql.py`: read `001_schema.sql` as text (lowercased); `test_creates_all_eight_tables` asserts `create table` appears for each exact table name; `test_enables_rls_on_every_table` asserts `alter table <name> enable row level security` for each of the 8; `test_no_policies` asserts `create policy` is absent; `test_has_required_indexes` asserts substrings `lower(username)`, `trips_one_running_per_vehicle`, `where status = 'running'`, `(vehicle_id, recorded_at desc)`; `test_creates_private_bucket` asserts `report-images` and `false` appear in the `storage.buckets` insert.
- [ ] **Step 2: Run** `python -m pytest backend/tests/test_migration_sql.py -v` — Expected: FAIL (file missing).
- [ ] **Step 3: Write `001_schema.sql`** implementing the Interfaces block. It begins with `drop table if exists ... cascade` for the five old tables plus the new names (safe re-run; the old tables hold only seed data) and states that in a header comment. Bucket: `insert into storage.buckets (id, name, public) values ('report-images','report-images',false) on conflict (id) do nothing;`.
- [ ] **Step 4: Write `README.md`**: steps = open Supabase SQL Editor, paste and run `001_schema.sql`, then run `python -m backend.seed_supabase` with the service-role env set; warns that the file drops existing tables.
- [ ] **Step 5: Run** the test file — Expected: PASS. Run `python -m pytest backend -q` — Expected: all previous tests still pass.
- [ ] **Step 6: Commit** `feat: add Supabase schema migration`.

---

### Task 2: Fake client, Storage client injection, routes/vehicles/geometry mapping

**Files:**
- Create: `backend/tests/fake_supabase.py`
- Modify: `backend/storage.py`, `backend/geometry.py`, `backend/main.py`
- Modify tests: `backend/tests/test_auto_stop.py` (`test_set_vehicle_status_updates_one_row_in_supabase` — update expected call list for the new `status_changed_at` field)
- Test: `backend/tests/test_supabase_storage.py`

**Interfaces:**
- Produces `fake_supabase.py`:
  - `class FakeAPIError(Exception)` with attribute `code: str`; unique violations raise it with `code == "23505"`, foreign-key violations `"23503"`.
  - `class FakeSupabase` with `__init__(self, tables: dict[str, list[dict]] | None = None, unique: dict[str, list[Callable[[dict], Any]]] | None = None)`; methods `table(name)` returning a query object supporting `select(columns="*")`, `insert(rowOrRows)`, `update(dict)`, `upsert(rowOrRows, on_conflict=None)`, `delete()`, `eq(col, value)`, `ilike(col, pattern)` (case-insensitive equality, no wildcards), `is_(col, "null")`, `order(col, desc=False)`, `limit(n)`, `execute()` → object with `.data`; `storage.from_(bucket)` with `upload(path, content, file_options=None)`, `download(path)` (raises `FakeAPIError` code `"404"` if missing); attribute `tables` for assertions. Inserts fill missing `id` (uuid4 string) for tables `accounts`, `trips`, `reports` and `created_at`. `unique[table]` is a list of key functions; an insert whose key equals an existing row's key raises `FakeAPIError("23505")`. Partial uniqueness is expressed by a key function returning `None` for exempt rows (None never collides).
- Produces in `Storage`: `__init__(self, data_file, seed_file=None, uploads_dir=None, client=None)` (a passed `client` is used instead of `_create_client()`); `route_geometry(route_id: str, direction: str) -> dict | None`; `class StorageConflict(Exception)` in `storage.py`; helper `is_unique_violation(error: Exception) -> bool` (true when `getattr(error, "code", None) == "23505"`).
- Produces in `geometry.py`: `detect_direction(vehicle, route, latitude, longitude, geojson: dict | None = None)` — when `geojson` is given endpoints come from it, else from the route's file as today. New `endpoints_from_geojson(geojson: dict) -> tuple[list[float], list[float]]` containing the coordinate extraction now inside `route_endpoints`, which delegates to it.
- Supabase mapping rules in `Storage`:
  - `read()` → `routes` (from `routes` rows: `id,name,label,color,origin_name,destination_name`), `vehicles` (rows mapped: `current_*` → `location`, `last_seen_at` → `last_updated`, plus `status_changed_at`, `direction`, `status`, `route_id`), `drivers` (see Task 3).
  - `_vehicle_to_row` writes `last_seen_at` from `last_updated` and `status_changed_at` from the vehicle's `status_changed_at` key (omitted if absent).
  - `set_vehicle_status` also writes `status_changed_at = now`.
  - `route_geometry`: Supabase → `route_paths` row's `geojson`; JSON mode → file named by the route's `<direction>_file` (move the logic currently in `main.route_geometry`), `None` when absent/unreadable-as-missing; invalid JSON still raises the same 500 `HTTPException` as today.
- `main.py`: `/api/routes/{id}/geometry/{direction}` calls `storage.route_geometry` (404 when route unknown or result `None`, same messages as today); `update_location` passes `geojson=storage.route_geometry(route["id"], "outbound")` to `detect_direction`; vehicle dicts get `status_changed_at = now()` whenever `status` actually changes (in `update_location` when it was not `running`, in `update_vehicle_status` when different, and via `set_vehicle_status`).

- [ ] **Step 1: Write `fake_supabase.py`** per the Interfaces block (test helper, no separate test).
- [ ] **Step 2: Write failing tests** in `test_supabase_storage.py` (fixture builds `Storage(tmp_path/"d.json", client=FakeSupabase(...))` with seeded `routes`, `route_paths`, `vehicles` rows): `test_read_maps_vehicle_rows` (a row with `current_latitude=15.2`, `last_seen_at="2026-01-01T00:00:00+00:00"` → vehicle `location == {"latitude":15.2,"longitude":..,"accuracy":..}` and `last_updated` equal to the timestamp); `test_read_routes_include_endpoint_names`; `test_write_updates_vehicle_rows_with_last_seen_at`; `test_set_vehicle_status_sets_status_changed_at`; `test_route_geometry_from_route_paths`; `test_route_geometry_missing_direction_returns_none`; `test_json_mode_route_geometry_reads_file` (JSON `Storage` with seed → returns a dict containing coordinates for `("M","outbound")`, `None` for `("7","inbound")`). In `test_direction.py`-style: `test_detect_direction_uses_supplied_geojson` (endpoints from a two-point GeoJSON literal decide the direction).
- [ ] **Step 3: Run** `python -m pytest backend/tests/test_supabase_storage.py -v` — Expected: FAIL.
- [ ] **Step 4: Implement** the `Storage`, `geometry.py` and `main.py` changes in the Interfaces block. Update the existing `test_set_vehicle_status_updates_one_row_in_supabase` expectation to include the `status_changed_at` key (assert `update` payload has `status == "offline"` and a non-empty `status_changed_at`; the `eq("id","M-01")` and `execute` calls remain).
- [ ] **Step 5: Run** `python -m pytest backend -q` — Expected: PASS (JSON-mode geometry and direction tests unchanged).
- [ ] **Step 6: Commit** `feat: map Supabase routes, vehicles and geometry in Storage`.

---

### Task 3: Accounts, registration, login rules, admin in Supabase mode

**Files:**
- Modify: `backend/storage.py`, `backend/main.py`
- Modify tests: `backend/tests/test_roles.py` (`test_supabase_registration_payload_has_no_role_column` — delete it; replaced by the tests below)
- Test: `backend/tests/test_supabase_accounts.py`

**Interfaces:**
- Consumes: `FakeSupabase`, `StorageConflict`, `is_unique_violation` (Task 2).
- Produces in `Storage`:
  - `find_driver(username) -> dict | None` — Supabase: `accounts` row matched with `ilike`, merged with the vehicle whose `account_id` equals it → `{"id": str, "username", "pin_hash", "role", "status", "vehicle_id": str | None}`.
  - `driver_exists(username) -> bool`, `vehicle_driver_exists(vehicle_id) -> bool` (a vehicle matching case-insensitively with `account_id` not null).
  - `create_driver_account(driver: dict, vehicle: dict | None) -> dict` where `driver` has `username, pin_hash, vehicle_id`, `vehicle` is the vehicle dict to create or `None` if it already exists. Returns the driver dict (with `id`, `role` `"driver"`, `status`). Raises `StorageConflict(message_key)` with `message_key` ∈ {`"username"`, `"vehicle"`}. Supabase: insert vehicle if given (a unique violation → `StorageConflict("vehicle")`), insert account (unique violation → delete the vehicle created in this call, then `StorageConflict("username")`), then set `vehicles.account_id` where `id` matches and `account_id` is null; if no row was updated → delete the account (and the vehicle if created here), `StorageConflict("vehicle")`. JSON mode: one `_write_json` appending the vehicle (if any) and the driver (`id = f"driver-{username}"`, `role = "driver"`), `StorageConflict` for the same two cases.
  - `ensure_admin_account(pin_hash: str) -> None` — Supabase: insert `accounts(username='admin', role='admin', pin_hash)` when no admin account exists; never overwrites. JSON mode: no-op.
  - `set_account_pin_hash` works on `accounts` in Supabase mode.
  - `read()["drivers"]` rows: `{"id","username","vehicle_id","status","role"}` (no `pin_hash`).
- `main.py`:
  - `register_driver` calls `storage.create_driver_account`; `StorageConflict("username")` → 409 `ชื่อผู้ใช้นี้ถูกใช้แล้ว`; `StorageConflict("vehicle")` → 409 `รถคันนี้มีคนขับลงทะเบียนแล้ว`. The pre-checks (`driver_exists`, `vehicle_driver_exists`, route lookup) stay for the friendly path. `insert_driver`/`insert_vehicle` are removed from `Storage` if no remaining test or code references them.
  - `driver_login`: an account with `status == "inactive"` is treated as invalid credentials (same 401 and failure recording). On success in Supabase mode, set `last_login_at` via `Storage.touch_login(username)` (new method, no-op failure-tolerant: swallow exceptions and log).
  - `configure_admin_account`: Supabase mode creates the admin only when `ADMIN_PIN` is set and valid (4–6 digits), by calling `storage.ensure_admin_account` with the bcrypt hash; if `ADMIN_PIN` is missing log a warning that no admin exists and create nothing; invalid `ADMIN_PIN` logs the same error as today. If the admin already exists and a valid `ADMIN_PIN` is set, apply `set_account_pin_hash("admin", ...)` as JSON mode does.

- [ ] **Step 1: Write failing tests** in `test_supabase_accounts.py` using `FakeSupabase` (unique key functions: `accounts` → lowercased username; `vehicles` → `account_id`): `test_register_creates_account_and_links_vehicle`; `test_register_username_differs_only_by_case_conflicts` (409 via the API with `monkeypatch.setattr(main, "storage", supabase_storage)`; `accounts` has one row after); `test_register_vehicle_claimed_leaves_no_orphan_account` (pre-claimed vehicle, call `storage.create_driver_account` directly → `StorageConflict("vehicle")`, `accounts` unchanged); `test_inactive_account_cannot_log_in` (Supabase fake and JSON fixture both → 401); `test_login_returns_role_and_vehicle_for_supabase_driver`; `test_admin_login_has_no_vehicle` (`role == "admin"`, `vehicle_id is None`); `test_admin_not_created_without_admin_pin` (env unset → `accounts` has no admin, warning logged); `test_admin_created_from_admin_pin` (env `ADMIN_PIN=4321` → login `admin`/`4321` 200); `test_admin_not_overwritten_when_exists`; `test_read_drivers_exclude_pin_hash`.
- [ ] **Step 2: Run** `python -m pytest backend/tests/test_supabase_accounts.py -v` — Expected: FAIL.
- [ ] **Step 3: Implement** per the Interfaces block. Remove `test_supabase_registration_payload_has_no_role_column`.
- [ ] **Step 4: Run** `python -m pytest backend -q` — Expected: PASS, including existing `test_roles.py` JSON registration/login tests.
- [ ] **Step 5: Commit** `feat: Supabase accounts, atomic registration and admin bootstrap`.

---

### Task 4: Trips and location history

**Files:**
- Modify: `backend/storage.py`
- Modify tests: `backend/tests/test_auto_stop.py` (`test_stop_vehicle_trips_closes_running_trips_for_any_driver` — change the forbidden column from `driver_id` to `account_id`)
- Test: `backend/tests/test_supabase_trips.py`

**Interfaces:**
- Consumes: `FakeSupabase` with `unique={"trips": [lambda row: row["vehicle_id"] if row.get("status") == "running" else None]}`; `is_unique_violation`.
- Produces (signatures unchanged, `driver_id` parameter now names the account id): `start_trip(vehicle_id: str, driver_id: str) -> str | None`, `active_trip(vehicle_id, driver_id) -> str | None`, `stop_trips(vehicle_id, driver_id) -> None`, `stop_vehicle_trips(vehicle_id) -> None`, `record_location(vehicle_id, location, trip_id) -> None`. Table columns become `account_id` instead of `driver_id`. `start_trip` first looks for a running trip on the vehicle (any account); if the insert hits a unique violation it re-selects the running trip of that vehicle and returns its id. A running trip owned by a different account is returned as is (the vehicle is the contended resource).

- [ ] **Step 1: Write failing tests** `test_supabase_trips.py`: `test_start_trip_creates_running_trip`; `test_start_trip_is_idempotent` (two calls → one row, same id); `test_start_trip_race_returns_existing_trip` (wrap the fake so the first `select` returns nothing but a running row already exists, then insert raises `FakeAPIError("23505")` → returns that row's id, no exception); `test_stop_trips_closes_only_that_account_trip`; `test_stop_vehicle_trips_closes_any`; `test_record_location_stores_trip_id_and_coordinates`; `test_trip_rows_use_account_id_column`.
- [ ] **Step 2: Run** `python -m pytest backend/tests/test_supabase_trips.py -v` — Expected: FAIL.
- [ ] **Step 3: Implement** the changes in `storage.py`; update the existing `driver_id` assertion in `test_auto_stop.py`.
- [ ] **Step 4: Run** `python -m pytest backend -q` — Expected: PASS.
- [ ] **Step 5: Commit** `feat: key trips by account and survive concurrent starts`.

---

### Task 5: Reports in Supabase mode

**Files:**
- Modify: `backend/storage.py`, `backend/main.py`, `backend/reports.py`
- Modify tests: `backend/tests/test_reports.py` (`test_reports_unavailable_in_supabase_mode` — delete), `backend/tests/test_body_limit.py` only if it relied on `reports_supported`
- Test: `backend/tests/test_supabase_reports.py`

**Interfaces:**
- Consumes: `FakeSupabase` including `storage.from_(bucket)`.
- Produces: `Storage.reports_supported` removed; `main.require_reports_supported` and `REPORTS_UNSUPPORTED_MESSAGE` removed along with their call sites. The existing `add_report(report: dict, images: list[tuple[str, bytes]]) -> None`, `list_reports(status="all") -> list[dict]`, `get_report(report_id) -> dict | None`, `close_report(report_id) -> dict | None`, `report_image(report_id, index) -> tuple[str, bytes] | None` keep their signatures and return shapes (report dict keys `id` (32-hex), `created_at`, `message`, `status`, `closed_at`, `route_id`, `page`, `user_agent`, `images: [{"ext": ...}]` ordered by position). Supabase behavior:
  - `add_report`: `route_id` stored as NULL when empty or not one of the existing routes; upload each image to bucket `report-images` at `<id>/<index>.<ext>` with its content type from `IMAGE_CONTENT_TYPES`; insert `reports` row, then `report_images` rows. On any failure after uploads, remove uploaded objects and the `reports` row, then re-raise.
  - `close_report`: sets `status='closed'`, `closed_at` once; already closed → returned unchanged.
  - `report_image`: `None` for unknown report, out-of-range index, or when the bucket download fails.
  - Lookup by id accepts the 32-hex form (insert the id hyphenated is not required; the fake and Postgres both accept 32-hex for a uuid column) and always returns ids with hyphens removed.

- [ ] **Step 1: Write failing tests** `test_supabase_reports.py` (API-level with `monkeypatch.setattr(main, "storage", supabase_storage)`; multipart helpers copied in style from `test_reports.py`): `test_submit_report_without_images`; `test_submit_report_with_two_images_stores_objects_and_rows`; `test_unknown_route_id_is_stored_as_null`; `test_empty_route_id_is_stored_as_null`; `test_admin_lists_reports_newest_first_and_filters_by_status`; `test_close_report_is_idempotent`; `test_image_is_served_with_nosniff_to_admin`; `test_image_missing_from_bucket_returns_404`; `test_failed_insert_cleans_up_uploaded_objects`; `test_report_ids_are_32_hex`.
- [ ] **Step 2: Run** `python -m pytest backend/tests/test_supabase_reports.py -v` — Expected: FAIL.
- [ ] **Step 3: Implement** the Supabase branches in the five `Storage` methods (JSON branches untouched) and remove the 503 gate in `main.py`/`reports.py`; delete the 503 test.
- [ ] **Step 4: Run** `python -m pytest backend -q` — Expected: PASS.
- [ ] **Step 5: Commit** `feat: support problem reports in Supabase mode`.

---

### Task 6: Seed script

**Files:**
- Create: `backend/seed_supabase.py`
- Test: `backend/tests/test_seed_supabase.py`

**Interfaces:**
- Consumes: `FakeSupabase`; `geometry.route_geojson_path` (resolves legacy `ไฟล์เส้นทาง/...` names by basename).
- Produces: `seed_supabase(client, seed_file: Path = SEED_FILE) -> dict[str, int]` returning counts `{"routes": n, "route_paths": n, "vehicles": n}`; upserts `routes` (`id,name,label,color,origin_name,destination_name`), `route_paths` (one row per existing direction file, `on_conflict="route_id,direction"`, `geojson` parsed JSON), `vehicles` (`id,route_id,direction,status="offline"`, no location); never touches `accounts`, `trips`, `vehicle_locations`, `reports`. `main()` builds the client from `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` (exit with a clear message when unset) and prints the counts; runnable as `python -m backend.seed_supabase`.

- [ ] **Step 1: Write failing tests**: `test_seed_inserts_routes_paths_and_vehicles` (counts `{"routes":2,"route_paths":3,"vehicles":4}` for the repo `seed.json`); `test_seed_is_idempotent` (run twice, same row counts); `test_seed_does_not_touch_accounts` (pre-existing account rows unchanged); `test_vehicles_seeded_offline_without_location`; `test_missing_geometry_file_skips_that_path` (route whose file does not exist → no `route_paths` row, no exception).
- [ ] **Step 2: Run** `python -m pytest backend/tests/test_seed_supabase.py -v` — Expected: FAIL.
- [ ] **Step 3: Implement** `seed_supabase` and `main()`.
- [ ] **Step 4: Run** `python -m pytest backend -q` — Expected: PASS.
- [ ] **Step 5: Commit** `feat: add idempotent Supabase seed script`.

---

### Task 7: Endpoint names in seed data and frontend

**Files:**
- Modify: `backend/data/seed.json`, `frontend/src/types.ts`, `frontend/src/lib/geo.ts`
- Test: `backend/tests/test_storage_seed.py` (add), frontend verified by `npm run build` in `frontend/`

**Interfaces:**
- Produces: seed route `M` gets `"origin_name": "ขนส่งอุบลราชธานี"` and `"destination_name": "มหาวิทยาลัยอุบลราชธานี"`; route `7` gets both as `null`. `RouteData` in `types.ts` gains `origin_name?: string | null`, `destination_name?: string | null`, and `outbound_file`/`inbound_file` become optional (Supabase mode omits them). `routeStops` in `geo.ts` names the stops `` `ต้นทาง • ${route.origin_name ?? route.name}` `` and `` `ปลายทาง • ${route.destination_name ?? route.name}` ``, with no route-id special case; output for route `M` is identical to today.

- [ ] **Step 1: Write failing test** `test_seed_routes_have_endpoint_names` in `test_storage_seed.py`: route `M` has the two names above; route `7` has both keys present with `None`.
- [ ] **Step 2: Run** the test — Expected: FAIL.
- [ ] **Step 3: Edit** `seed.json` (preserve UTF-8 and the existing legacy `outbound_file` values), `types.ts` and `geo.ts`.
- [ ] **Step 4: Run** `python -m pytest backend -q` — Expected: PASS; run `npm run build` in `frontend/` — Expected: exits 0 with no type errors.
- [ ] **Step 5: Commit** `feat: carry route endpoint names in data instead of code`.

---

### Task 8: Documentation

**Files:**
- Modify: `docs/07-roadmap.md`, `docs/08-development-guide.md`, `docs/09-devlog.md`

- [ ] **Step 1: Update** `docs/07-roadmap.md`: remove the "รองรับโหมด Supabase" to-do list and the limitation line saying reports/admin work only in JSON mode; keep retention for `vehicle_locations`, EXIF stripping and the other known risks; add the follow-up "เวลาที่รถจะมาถึงจากตำแหน่งของฉัน" (project position onto route path, direction filter, constant ~20 km/h assumption, range display, in-browser calculation).
- [ ] **Step 2: Update** `docs/08-development-guide.md`: how to run `001_schema.sql`, then `python -m backend.seed_supabase`, set `ADMIN_PIN`, and the note that the migration drops existing tables.
- [ ] **Step 3: Add** a devlog entry in `docs/09-devlog.md` summarizing the schema change and the decisions in the spec's "การตัดสินใจของผู้ออกแบบ" section.
- [ ] **Step 4: Run** `python -m pytest backend -q` — Expected: PASS.
- [ ] **Step 5: Commit** `docs: describe the new Supabase schema and setup`.

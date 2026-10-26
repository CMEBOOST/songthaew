# Visitor Counter Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Count anonymous visits to the passenger page and show them only to admins in a new "ผู้เข้าชม" tab.

**Architecture:** The passenger page sends one anonymous `POST /api/visits` per 30-minute gap with a random browser id. The backend keeps one row per (Thai day, visitor) with a visit count (`runtime.json` in JSON mode, table `daily_visitors` plus two SQL functions in Supabase mode); an admin-only `GET /api/admin/visits` returns today / 7-day / 30-day totals and 14 daily bars. Old rows are removed by the existing retention job.

**Tech Stack:** FastAPI, Postgres/Supabase (SQL functions called with `client.rpc`), React 19 + TypeScript, vitest, pytest.

**Spec:** `docs/superpowers/specs/2026-10-26-visitor-counter-design.md`

## Global Constraints

- Work on branch `feature/visitor-counter` cut from `main`. Commit messages carry no Claude/AI attribution ("Generated with", "Co-authored-by"). Never push. Never open `backend/.env*`. Do not start or stop servers.
- Run Python with `.venv/Scripts/python.exe -m pytest backend -q` from the repo root; frontend commands (`npm test`, `npm run build`, `npm run lint`) from `frontend/`. The existing suites (236 backend, 102 frontend) must keep passing except tests this plan says to update.
- Nothing about visitor numbers is ever returned to the public: `POST /api/visits` answers `204` with no body (or an error), the passenger UI never mentions counts.
- No IP, no User-Agent, no location is stored. The day is the Thai calendar day (fixed UTC+7).
- Names (exact): table `daily_visitors(day date, visitor_id uuid, visits int not null default 1 check (visits >= 1), first_seen timestamptz not null default now(), primary key (day, visitor_id))`, index on `day`, RLS on and no policy; SQL functions `record_visit(p_day date, p_visitor uuid)` and `visit_summary(p_today date)` (returns `jsonb`); migration file `backend/migrations/003_daily_visitors.sql`; env var `VISIT_RETENTION_DAYS` (default 180, 0 = off); `localStorage` keys `songthaew.visitor` and `songthaew.visit_at`; rate limit 600 requests per 3600 seconds per IP.
- Summary shape returned by `Storage.visit_summary` and `GET /api/admin/visits`: `{"today": {"visitors": int, "visits": int}, "last7": {...}, "last30": {...}, "daily": [{"day": "YYYY-MM-DD", "visitors": int, "visits": int}, ...]}` where `daily` has exactly 14 entries, oldest first, days without data as zeros. `last7` covers today and the 6 days before; `last30` today and the 29 days before; `visitors` of a window counts distinct visitor ids over the whole window, `visits` is the sum.
- UI copy (Thai, exact): tab `ผู้เข้าชม`; cards `วันนี้`, `7 วันล่าสุด`, `30 วันล่าสุด`, each with `N คน` and `เข้าชม M ครั้ง`; chart title `ผู้เข้าชมต่อวัน (14 วันล่าสุด)`; empty state `ยังไม่มีผู้เข้าชม`; note `ตัวเลขเป็นค่าประมาณ (นับจากเบราว์เซอร์ ไม่ใช่จำนวนคนจริง)`.
- Bot User-Agents (case-insensitive substrings): `bot`, `crawl`, `spider`, `headless`, `curl`, `wget`, `python-requests`, `httpx`, `scrapy`; an empty User-Agent also counts as a bot.

## Review Focus

1. Thai midnight: a request at 16:59:59 UTC and 17:00:00 UTC land on different Thai days. (Task 1)
2. Distinct visitors over a window are not the sum of daily visitors; a visitor seen on 3 days counts once in `last7`. (Task 1)
3. Bots, malformed ids and rate-limited requests are never counted, and no response of `POST /api/visits` carries numbers; the admin endpoint needs an admin token. (Task 3)
4. The page never breaks because counting failed: `reportVisit` never throws, a double mount sends once, and a failed send does not start the 30-minute gap. (Task 4)
5. Logged-in staff and browsers without usable storage are not counted; retention removes only rows older than the limit. (Task 4, Task 3)

---

## File Structure

- Create `backend/visits.py` — pure helpers: `thai_day`, `is_bot`, `summarize`.
- Create `backend/migrations/003_daily_visitors.sql`; modify `backend/migrations/README.md`.
- Modify `backend/storage.py` — `record_visit`, `visit_summary`, `purge_old_visits` (JSON and Supabase branches).
- Modify `backend/tests/fake_supabase.py` — `rpc()` with the two functions emulated.
- Modify `backend/schemas.py`, `backend/ratelimit.py`, `backend/main.py` — request model, limiter, two endpoints, retention.
- Create `frontend/src/lib/visits.ts`, `frontend/src/lib/adminVisits.ts`, `frontend/src/components/VisitsPanel.tsx`; modify `frontend/src/pages/UserPage.tsx`, `frontend/src/pages/AdminPage.tsx`, `frontend/src/App.css`.
- New tests: `backend/tests/test_visits.py`, `test_visits_storage.py`, `test_visits_api.py`, `test_migration_sql.py` (extend), `frontend/src/lib/visits.test.ts`, `adminVisits.test.ts`.
- Docs: `docs/07-roadmap.md`, `docs/08-development-guide.md`, `docs/09-devlog.md`.

---

### Task 1: Pure helpers and JSON-mode storage

**Files:**
- Create: `backend/visits.py`, `backend/tests/test_visits.py`, `backend/tests/test_visits_storage.py`
- Modify: `backend/storage.py`

**Interfaces:**
- Produces in `backend/visits.py`:
  - `THAI_UTC_OFFSET = timedelta(hours=7)`
  - `def thai_day(moment: datetime) -> str` — ISO date (`YYYY-MM-DD`) of `moment` shifted to UTC+7; a naive datetime is treated as UTC.
  - `def is_bot(user_agent: str | None) -> bool` — per the Global Constraints list; `None`/empty → `True`.
  - `def summarize(days: dict[str, dict[str, int]], today: str) -> dict` — `days` maps `"YYYY-MM-DD"` → `{visitor_id: visits}`; returns the summary shape from the Global Constraints. Days outside the 30-day window are ignored.
- Produces in `Storage` (JSON mode now, Supabase branches in Task 2):
  - `def record_visit(self, day: str, visitor_id: str) -> None` — increments the (day, visitor) count, creating it at 1. JSON mode stores `{"visits": {day: {visitor_id: n}}}` in `runtime.json` and does the read-modify-write while holding `self._file_lock` so concurrent threads do not lose counts.
  - `def visit_summary(self, today: str) -> dict` — `summarize(data.get("visits", {}), today)` in JSON mode.
  - `def purge_old_visits(self, before_day: str) -> int` — removes every day string `< before_day`, returns the number of (day, visitor) entries removed; does not rewrite the file when nothing is removed.

- [ ] **Step 1: Write the failing tests.** `test_visits.py`: `thai_day` — `2026-10-26T16:59:59+00:00` → `"2026-10-26"`, `2026-10-26T17:00:00+00:00` → `"2026-10-27"`, a `+07:00` input at `00:00` → that same date, a naive `datetime(2026,10,26,17,0)` → `"2026-10-27"`; `is_bot` — `None`, `""`, `"Googlebot/2.1"`, `"curl/8.0"`, `"python-httpx/0.27"`, `"HeadlessChrome/120"`, `"Mozilla/5.0 (compatible; AhrefsBot/7.0)"` are bots, a Safari iPhone UA and a Chrome Android UA are not; `summarize` — build a fixture with visitor `a` on today, today-1, today-2, visitor `b` on today with 3 visits, visitor `c` 8 days ago, visitor `d` 40 days ago: assert `today == {"visitors": 2, "visits": 4}` (a:1 + b:3), `last7["visitors"] == 2` (a counted once although seen on 3 days) and `last7["visits"] == 6`, `last30["visitors"] == 3` (adds `c`; `d` ignored), `daily` has 14 entries ending with today, a day with no data is `{"day": ..., "visitors": 0, "visits": 0}`, a day 14 days ago is not in `daily` but is in `last30`; `summarize({}, "2026-10-26")` is all zeros with 14 daily entries; month and year boundaries (`today = "2026-03-02"`) produce correct day strings. `test_visits_storage.py` (JSON-mode `Storage` on a temp file containing `{"routes": [], "vehicles": [], "drivers": []}`): `record_visit` twice for the same pair → count 2; two visitors → two entries; `visit_summary` reads them; a file without a `visits` key works; `purge_old_visits("2026-10-20")` removes older days only and returns the count, and leaves the file bytes unchanged when nothing is older; 8 threads each recording 50 visits for one pair → 400.
- [ ] **Step 2: Run** `.venv/Scripts/python.exe -m pytest backend/tests/test_visits.py backend/tests/test_visits_storage.py -q` — Expected: FAIL (modules/methods missing).
- [ ] **Step 3: Implement** `backend/visits.py` and the three `Storage` methods (JSON branches; Supabase branches raise `NotImplementedError` until Task 2).
- [ ] **Step 4: Run** the same command, then the full suite — Expected: PASS.
- [ ] **Step 5: Commit** `feat: add visit counting helpers and JSON-mode storage`.

---

### Task 2: Supabase migration and storage branches

**Files:**
- Create: `backend/migrations/003_daily_visitors.sql`
- Modify: `backend/migrations/README.md`, `backend/storage.py`, `backend/tests/fake_supabase.py`, `backend/tests/test_migration_sql.py`
- Test: `backend/tests/test_visits_storage.py` (extend)

**Interfaces:**
- Consumes: `summarize` (Task 1), the `Storage` method signatures (Task 1).
- Produces: SQL per the Global Constraints. `record_visit(p_day, p_visitor)` does `insert ... on conflict (day, visitor_id) do update set visits = daily_visitors.visits + 1` (atomic). `visit_summary(p_today)` returns the summary shape as `jsonb` (same window rules; distinct visitors over each window). Both functions are `security invoker`, `language sql` or `plpgsql`, usable through `client.rpc(name, params).execute().data`. The migration is safe to re-run (`create table if not exists`, `create or replace function`), enables RLS on `daily_visitors` with no policy, and creates no data.
- `Storage` Supabase branches: `record_visit` → `client.rpc("record_visit", {"p_day": day, "p_visitor": visitor_id})`; `visit_summary` → `client.rpc("visit_summary", {"p_today": today})`, returning the jsonb as a dict (normalise if the client wraps it in a list); `purge_old_visits` → delete rows with `day < before_day` from `daily_visitors`, returning how many were deleted (use a count request or the returned rows; do not fetch rows just to count if the client offers a count).
- `FakeSupabase.rpc(name: str, params: dict)` returning an object whose `.execute()` has `.data`: `record_visit` upserts into `tables["daily_visitors"]` (increment on existing `(day, visitor_id)`), `visit_summary` builds the `days` dict from `tables["daily_visitors"]` and returns `summarize(days, p_today)`; any other name raises `FakeAPIError` with code `"404"`.

- [ ] **Step 1: Write the failing tests.** `test_migration_sql.py` (extend, text checks like the existing ones): `003_daily_visitors.sql` contains `create table if not exists daily_visitors`, `primary key (day, visitor_id)`, `enable row level security`, `create or replace function record_visit`, `create or replace function visit_summary`, `on conflict`, and no `create policy`, `drop table`, `delete from`. `test_visits_storage.py` with `Storage(tmp, client=FakeSupabase())`: `record_visit` twice → one row with `visits == 2`; `visit_summary` returns the same summary as the JSON-mode storage for the same data; `purge_old_visits` removes only older days and returns the count; an unknown rpc name in the fake raises.
- [ ] **Step 2: Run** `.venv/Scripts/python.exe -m pytest backend/tests/test_migration_sql.py backend/tests/test_visits_storage.py -q` — Expected: FAIL.
- [ ] **Step 3: Write** the migration file, the `rpc` support in the fake, and the Supabase branches. Add a step to `backend/migrations/README.md`: run `003_daily_visitors.sql` after 001/002 (needed for the admin "ผู้เข้าชม" tab; counting fails quietly without it).
- [ ] **Step 4: Run** the same command, then the full suite — Expected: PASS.
- [ ] **Step 5: Commit** `feat: store visits in Supabase through two SQL functions`.

---

### Task 3: API endpoints, rate limit and retention

**Files:**
- Modify: `backend/schemas.py`, `backend/ratelimit.py`, `backend/main.py`, `backend/tests/conftest.py`, `backend/tests/test_retention.py`
- Test: `backend/tests/test_visits_api.py`

**Interfaces:**
- Consumes: `thai_day`, `is_bot`, `Storage.record_visit/visit_summary/purge_old_visits`.
- Produces:
  - `schemas.VisitReport` with `visitor_id: str` matching the UUID pattern `^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$` (anything else is automatically `422`).
  - `ratelimit.visits_by_ip = AttemptLimiter(limit=600, window_seconds=3600)`; the autouse/`client` fixture in `conftest.py` clears its `hits` with the other limiters.
  - `POST /api/visits` → `204`, no body. Order: validate body → rate limit (`429` via `reject_if_limited`) → bot User-Agent (`204`, not counted) → `storage.record_visit(thai_day(now), visitor_id.lower())`. If storage raises, log and answer `503`.
  - `GET /api/admin/visits` (`Depends(require_admin)`) → `storage.visit_summary(thai_day(now))`.
  - `main.visit_retention_days() -> int` (`VISIT_RETENTION_DAYS`, default 180, same parsing and warning behaviour as `retention_days`); `run_retention` also calls `storage.purge_old_visits(thai_day(now - timedelta(days=days)))` in a thread when days > 0 and returns the extra key `"visits"` (rows removed, `0` when disabled or failed); a failure is logged and does not stop the other jobs.
  - Update the existing `test_retention.py` expectations so every `run_retention` result includes `"visits": 0` (their fake storages need `purge_old_visits` patched or defaulted), without weakening them.

- [ ] **Step 1: Write the failing tests** (`test_visits_api.py`, JSON-mode `client` fixture): valid id → `204`, empty body, and `storage` holds the visit for the Thai day; same id twice → count 2; uppercase id is stored lowercase; malformed ids (`"x"`, `""`, 36 chars with wrong layout, SQL-looking text) → `422` and nothing stored; `User-Agent: Googlebot` → `204` and not stored; 601st request from one IP inside an hour → `429` with `Retry-After`; the 204 response has no body and `GET /api/visits`/`POST` responses never contain digits from counts; storage raising → `503`; `GET /api/admin/visits` without token `401`, with a driver token `403`, with the admin token the summary (after posting 2 visitors it shows `today.visitors == 2`); the admin summary has exactly 14 `daily` entries. Retention tests: `visit_retention_days` default 180, `0` disables, invalid value warns and falls back; `run_retention` removes visit rows older than the limit and keeps newer ones; a failing `purge_old_visits` does not prevent location/report cleanup.
- [ ] **Step 2: Run** `.venv/Scripts/python.exe -m pytest backend/tests/test_visits_api.py backend/tests/test_retention.py -q` — Expected: FAIL.
- [ ] **Step 3: Implement** the model, limiter, endpoints and retention changes.
- [ ] **Step 4: Run** the same command, then the full suite — Expected: PASS.
- [ ] **Step 5: Commit** `feat: add the visit report and admin summary endpoints`.

---

### Task 4: Frontend — reporting and the admin tab

**Files:**
- Create: `frontend/src/lib/visits.ts`, `frontend/src/lib/adminVisits.ts`, `frontend/src/components/VisitsPanel.tsx`, `frontend/src/lib/visits.test.ts`, `frontend/src/lib/adminVisits.test.ts`
- Modify: `frontend/src/pages/UserPage.tsx`, `frontend/src/pages/AdminPage.tsx`, `frontend/src/App.css`

**Interfaces:**
- Produces in `lib/visits.ts`:
  - `export const VISIT_GAP_MS = 30 * 60 * 1000`
  - `export function shouldCountVisit(input: { hasSession: boolean; lastVisitAt: number | null; now: number }): boolean` — `false` when `hasSession`; `true` when `lastVisitAt` is `null`, or `now - lastVisitAt >= VISIT_GAP_MS`, or `lastVisitAt > now` (clock went backwards).
  - `export function getVisitorId(): string | null` — reads `songthaew.visitor`; creates and stores a UUID (`crypto.randomUUID()` when available, otherwise built from `crypto.getRandomValues`) when missing or not UUID-shaped; `null` when storage cannot be read or written.
  - `export async function reportVisit(now: number = Date.now()): Promise<void>` — never throws. Skips when `loadSession()` is non-null, when `shouldCountVisit` is false, when `getVisitorId()` is `null`, or when a send is already in flight (module flag, protects against a double mount). Sends `POST ${API}/api/visits` with JSON `{ visitor_id }`; stores `songthaew.visit_at = now` only for a 2xx answer.
- Produces in `lib/adminVisits.ts`: `export type VisitSummary` (shape from the Global Constraints), `export class VisitError extends Error { status: number }` (0 for network failure), `export async function fetchVisitSummary(token: string): Promise<VisitSummary>` (`GET ${API}/api/admin/visits` with the bearer token; non-OK → `VisitError` with the API `detail` when present, else `โหลดข้อมูลผู้เข้าชมไม่สำเร็จ`), `export function barHeights(daily: { visitors: number }[]): number[]` — percent 0–100 scaled to the largest value; `0` stays `0`; any positive value is at least `4`; all zeros → all `0`.
- `VisitsPanel({ token, onUnauthorized })` loads on mount and every 60 s, shows loading / error / empty states and the cards and bars in the exact copy from the Global Constraints; each bar has a `title` such as `26 ต.ค. · 42 คน · เข้าชม 118 ครั้ง`; a `401` calls `onUnauthorized()`. `UserPage` calls `reportVisit()` once in a mount effect. `AdminPage` gets a third tab `visits` ("ผู้เข้าชม") next to the existing ones, using `logout(EXPIRED)` for `onUnauthorized`.

- [ ] **Step 1: Write the failing tests.** `visits.test.ts` (stub `localStorage`, `fetch`, `crypto`): `shouldCountVisit` table (no session + null → true; session → false; 29 min → false; exactly 30 min → true; clock backwards → true); `getVisitorId` creates a UUID once and returns the same on the next call, replaces a corrupt stored value, returns `null` when storage throws; `reportVisit`: one POST with the right body and `visit_at` saved on `204`; no request when a session exists, when within 30 minutes, when storage is unavailable; `visit_at` NOT saved on `429`, `500` and a rejected fetch (and nothing thrown); two concurrent calls send one request. `adminVisits.test.ts`: `barHeights([])` → `[]`; `[0,0]` → `[0,0]`; `[10,5,0,1]` with max 10 → `[100, 50, 0, 10]`... use a case where a small positive value gets the 4 minimum (`[1000, 1]` → `[100, 4]`); `fetchVisitSummary` sends the bearer token and returns parsed JSON, maps `401` to `VisitError` with status 401, maps a rejected fetch to status 0.
- [ ] **Step 2: Run** `npm test` in `frontend/` — Expected: FAIL (modules missing).
- [ ] **Step 3: Implement** the two libs, the panel, the page wiring and CSS (match the existing `AdminPage` look: white cards, 0.5–1px borders, the same blue accent used elsewhere; bars are plain `div`s; works at phone width).
- [ ] **Step 4: Run** `npm test`, `npm run build`, `npm run lint` — Expected: PASS (only the already-known warnings).
- [ ] **Step 5: Commit** `feat: report visits from the passenger page and show them to admins`.

---

### Task 5: Documentation

**Files:**
- Modify: `docs/07-roadmap.md`, `docs/08-development-guide.md`, `docs/09-devlog.md`

- [ ] **Step 1:** `docs/08-development-guide.md`: describe `VISIT_RETENTION_DAYS` next to the other retention variables, the 30-minute rule, that nothing is shown on public pages, and that `003_daily_visitors.sql` must be run for the Supabase tab. `docs/07-roadmap.md`: add the limits (approximate counts, staff who are logged out are counted, behind a proxy uvicorn needs `--proxy-headers` for the per-IP limit to mean anything, check data-protection rules before public launch). `docs/09-devlog.md`: next numbered entry dated 26 ตุลาคม 2026 with the decisions from the spec.
- [ ] **Step 2: Run** `.venv/Scripts/python.exe -m pytest backend -q` and, in `frontend/`, `npm test` and `npm run build` — Expected: PASS.
- [ ] **Step 3: Commit** `docs: describe the visitor counter`.

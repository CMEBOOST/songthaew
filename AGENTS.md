# Project Blueprint & Context

## Overview

**Songthaew Ubon Live** — Real-time songthaew (shared taxi) tracking system in Ubon Ratchathani province

| User | Can do |
|---|---|
| Passenger (`/`) | View vehicles, routes, landmarks on map, ETA, report issues |
| Driver (`/driver` via `/login`) | Register, wait for approval, login, start/stop trip, share GPS |
| Admin (`/admin` via `/login`) | Overview, approve/suspend drivers, enable/disable vehicles, view reports |

## Tech Stack

| Layer | Technology |
|---|---|
| Frontend | React 19 + Vite + TypeScript, React Router 7, React-Leaflet, Leaflet |
| Backend | FastAPI (Python 3.10+), uvicorn |
| Realtime | WebSocket (`/ws`) + HTTP polling every 5 seconds |
| Auth | JWT (HS256) 12h expiry, bcrypt PIN, in-memory rate limit |
| Storage | **JSON mode** (dev): `backend/data/runtime.json` from seed.json / **Supabase mode** (prod): 10 tables + bucket |
| Map | OpenStreetMap + Leaflet, GeoJSON 3 routes (5 files: M outbound/inbound, 7 outbound, 3 outbound/inbound) |
| Test | pytest (backend: 599 pass, 3 skip), Vitest (frontend: 251 pass in 17 files) |
| Lint | oxlint (frontend), ruff/flake8 (backend) |

---

# Architecture & Decisions

## Data Flow

```
Driver mobile --(GPS POST /api/vehicles/{id}/location + JWT)--> backend/main.py
                                                                      |
                                              detect_direction() <-----+
                                              (geometry.py)           |
                                                                      |
                       Supabase or runtime.json <---- storage.py <----+
                                                                      |
WebSocket /ws ---- broadcast() ---- realtime.py <--------------------+
      |
      v
Passenger web (React + Leaflet)    + GET /api/vehicles polling every 5s (fallback)
```

## File/Folder Structure

```
try/
+- backend/
|  +- main.py            FastAPI app + all endpoints (uvicorn backend.main:app)
|  +- schemas.py         Pydantic models
|  +- auth.py            JWT, create_access_token, require_vehicle_driver
|  +- ratelimit.py       AttemptLimiter, client_ip, reject_if_limited
|  +- geometry.py        ROUTES_DIR, route_geojson_path, detect_direction
|  +- realtime.py        ConnectionManager (WebSocket)
|  +- storage.py         Storage adapter (Supabase or JSON)
|  +- admin_accounts.py  Driver account status rules for admin
|  +- landmarks.py       Read landmarks.geojson
|  +- visits.py          Visitor counter
|  +- reports.py         Problem reports
|  +- bodylimit.py       Request body size limit
|  +- seed_supabase.py   Insert seed data into Supabase
|  +- data/
|  |  +- seed.json       Seed data (committable, not changed at runtime)
|  |  +- runtime.json    Runtime data (.gitignore, delete to reset)
|  |  +- routes/         GeoJSON 3 routes, 5 files (single source, served via API)
|  |  |  +- route-mor-daeng-outbound.geojson
|  |  |  +- route-mor-daeng-inbound.geojson
|  |  |  +- route-7-outbound.geojson
|  |  |  +- route-3-outbound.geojson
|  |  |  +- route-3-inbound.geojson
|  |  +- landmarks/      landmarks.geojson (12 points of interest)
|  +- migrations/        SQL 001-005 (all run on real Supabase)
|  +- tests/             test_auth, test_cors, test_rate_limit, test_vehicle_state,
|  |                     test_geometry, test_route_path, test_storage, test_reports
|  +- requirements.txt
|  +- requirements-dev.txt
|  +- .env.example
|  +- .env               !! DO NOT COMMIT -- Supabase credentials + JWT_SECRET
|
+- frontend/
|  +- src/
|  |  +- App.tsx         Router only (~10 lines)
|  |  +- pages/          UserPage, LoginPage, DriverPage, AdminPage
|  |  +- components/     map, icons, LandmarkLayer, RouteEta, ReportDialog,
|  |  |                  WaitingApproval, admin/...
|  |  +- hooks/          useVehicles, useRoutes, useSession, useEta ...
|  |  +- lib/
|  |  |  +- api.ts       API base URL from VITE_API_URL, wsUrl()
|  |  |  +- mapIcons.ts  vehicleIcon, endpointIcon
|  |  |  +- routeStyle.ts  Line width by zoom level (2-5 px, zoom 10-15)
|  |  +- types.ts
|  +- .env.example       VITE_API_URL=http://127.0.0.1:8001
|  +- .env.lan           VITE_API_URL= (empty, same-origin proxy)
|  +- vite.config.ts     proxy /api and /ws in lan mode only
|
+- docs/
|  +- 01-project-overview.md
|  +- 02-architecture.md    All endpoints with permissions, accounts/roles, DB tables, GPS flow
|  +- 03-user-flows.md
|  +- 04-map-gps-and-simulation.md
|  +- 05-design-system.md   Palette, breakpoints, component patterns
|  +- 06-development-history.md
|  +- 07-roadmap.md         Pending work + known issues
|  +- 08-development-guide.md  Developer setup guide
|  +- 09-devlog.md           Development log (never edit old entries)
|  +- superpowers/           Old specs/plans -- do not touch
|
+- pytest.ini
+- README.md             Updated 27 Oct 2026
+- AGENTS.md             This file
```

## Key Architecture Decisions

### Single GeoJSON Source
- All GeoJSON files are in **`backend/data/routes/`** only
- Frontend fetches via `GET /api/routes/{route_id}/geometry/{direction}` always
- **NEVER put GeoJSON in `frontend/public/`** -- was duplicated before causing silent direction bugs
- `route_geojson_path()` in `geometry.py` uses `Path.name` + `is_file()` to prevent path traversal

### Backend Module Split
- `load_dotenv` MUST run before `import backend.auth` -- otherwise `JWT_SECRET` from `.env` is silently ignored
- New modules never import `main` -- no circular imports
- Still runs as `uvicorn backend.main:app`

### seed vs runtime data
- `backend/data/seed.json` -- committable, never changes at runtime
- `backend/data/runtime.json` -- `.gitignore`, auto-created from seed on first start, delete to reset
- **NEVER commit `runtime.json`** -- previously had test data (plain text PIN) leaked into git

### Auth + Role System
- Single login endpoint: `POST /api/auth/driver` -> returns `access_token`, `role`, `expires_in`
- Roles: `driver` | `admin` -- post-login redirect: driver->`/driver`, admin->`/admin`
- **All roles login at `/login` (same page)**
- Admin created from `ADMIN_PIN` env only (no admin registration page)
- JSON mode: default admin is `admin`/`9999` with warning log if still using `9999`
- Supabase mode: no admin unless `ADMIN_PIN` is set
- New drivers have `pending` status and must be approved by admin before driving

### LAN Mode for Mobile Testing
- `npm run dev:lan` -> HTTPS (self-signed cert), proxy `/api` and `/ws` -> `127.0.0.1:8001`
- `VITE_API_URL=` (empty, same-origin) via `frontend/.env.lan`
- Backend still listens on `127.0.0.1` only, no CORS changes needed
- Mobile must accept self-signed cert once (Advanced -> Proceed)
- Check `Network:` line from vite output for current IP (not static)

### Route 7 -- Outbound Only (No Inbound)
- Only `route-7-outbound.geojson` exists, `route.inbound_file` is null
- **NEVER make inbound requests for route 7** -- will get 404

### Vehicle Direction (outbound/inbound)
- Auto-detected by `detect_direction()` in `geometry.py` (300m threshold from endpoints)
- Frontend does NOT send direction

## Known Bugs Fixed -- Do Not Repeat

| Bug | Symptom | Fix Applied |
|---|---|---|
| `start_trip` called on every GPS update | Duplicate trips | Separated start/stop from location update |
| `write()` updated all vehicles on every GPS | Supabase performance | Update only relevant vehicle in `storage.py` |
| GPS denied but button stuck "Connecting GPS" | UX broken | Handle error code 1 in `DriverPage.tsx` |
| GeoJSON in two places | Silent direction errors | Unified to `backend/data/routes/` |
| `backend/data.json` was committed | Plain PIN leaked to repo | Separate seed/runtime, `runtime.json` in `.gitignore` |
| Frontend hardcoded `127.0.0.1:8001` | Cannot deploy | Moved to `VITE_API_URL` env var |
| Renamed `.env` not covered by `.gitignore` | Secrets leaked to git | Added `.env.supabase` to `.gitignore` |

---

# Coding Standards & Rules

## Agreed Rules

1. **No Claude watermarks** in any commit -- no `Co-Authored-By: Claude`, no `Generated with Claude`
2. **Never commit:** `backend/.env`, `backend/.env.supabase`, `backend/data/runtime.json`, `backend/data/uploads/`
3. **Seed must never have plain-text PIN** -- always bcrypt hash
4. **vehicle_id / username** should be ASCII without spaces (had issues with `kk 022` in URLs)
5. **No dangling references** -- grep before deleting/moving any file
6. **`load_dotenv` before `import backend.auth`** always (see comment in `main.py`)
7. **All GeoJSON at `backend/data/routes/`** -- never put elsewhere
8. Inbound routes use dashed lines (`dashArray`), outbound use solid lines
9. **Username comparison is case-insensitive** when checking duplicates (prevent `Admin`/`admin` collision)

## Coding Patterns

- Backend: FastAPI dependency injection for auth (`require_vehicle_driver`)
- Frontend: Custom hooks separated from pages (`useVehicles`, `useSession`, `useEta` ...)
- Map icons: inline SVG in `lib/mapIcons.ts`
- Line width by zoom: constants at top of `lib/routeStyle.ts` (2-5 px, zoom 10-15)
- Admin layout: side menu 160 px -> 72 px (icon only) -> bottom nav at 700 px
- Main breakpoints: 900 / 760 / 700 / 600 / 560 / 380 px

## Key Terminal Commands

```powershell
# Run Backend (JSON mode -- no .env needed)
.venv\Scripts\python.exe -m uvicorn backend.main:app --port 8001

# Run Backend (Supabase mode -- requires backend/.env)
.venv\Scripts\python.exe -m uvicorn backend.main:app --port 8001

# Run Frontend (dev)
cd frontend; npm run dev

# Run Frontend (LAN -- HTTPS for mobile testing)
cd frontend; npm run dev:lan

# Run all tests
.venv\Scripts\python.exe -m pytest -q          # backend: 599 pass, 3 skip
cd frontend; npm test                           # frontend: 251 pass in 17 files
cd frontend; npm run build                      # must pass
cd frontend; npm run lint                       # 3 existing warnings OK

# Run Real GPS Route Simulator
.venv\\Scripts\\python.exe -m backend.simulator --all
.venv\\Scripts\\python.exe -m backend.simulator --vehicle M-01 --speed 35

# Reset JSON mode data
Remove-Item backend\data\runtime.json          # then restart backend

# Check system health
Invoke-WebRequest http://127.0.0.1:8001/api/health | Select-Object -Expand Content
```

### Dev Login Credentials (JSON Mode Only)

```
Driver: username=driver  PIN=1234
Admin:  username=admin   PIN=9999  <- CHANGE THIS BEFORE DEPLOYING!
```

---

# Current Status & Next Steps (TODOS)

## Current Status (as of 27 October 2026)

- `main` branch at commit `39ede95` -- **matches `origin/main`**, nothing pending
- Backend: 599 tests pass (3 skip), Frontend: 251 tests pass, build passes, lint 4 existing warnings
- Migrations 001-005 all run on real Supabase
- GPS tested on real mobile phone (+/-10m, 10s heartbeat, token working)
- docs/01-09 and README all updated

## Completed Since Last Session

**Real-device testing on Supabase** -- DONE (28 Oct 2026)
- Tested on real mobile device with real Supabase database over LAN HTTPS
- Driver registration -> Admin approval -> Driver login & start trip -> Live GPS streaming (+/-10m, tested in Ubon city)
- Passenger problem report with real camera photo upload to Supabase Storage Bucket, metadata/EXIF stripped
- All 3 flows passed smoothly

**Remove "Login" button from homepage** -- DONE (chose option A)
- Removed the login button from the passenger homepage
- Drivers/admins access via direct URL (`/driver`, `/admin`) + Bookmark or Add to Home Screen
- Options (B) manifest+icon and (C) admin QR link are still available in roadmap if needed later

## Priority TODO List

### RED: Before Real Deployment (Critical Blockers)

1. **Change `ADMIN_PIN`** in `backend/.env` from `9999` (or test PIN) -- most urgent!
2. **Decide deployment platform** (Render, Fly.io etc.) -- if behind reverse proxy, add `--proxy-headers` to uvicorn
3. **Review privacy laws** -- storing GPS coordinates, report images, visitor counters
4. **Have at least 1 backup admin** -- no admin creation page exists yet

### YELLOW: Important Features (Pending / Next Up)

5. **PWA for drivers** -- iOS locks screen and Driver page resets (needs Service Worker or native app; temporary workarounds in docs/07-roadmap.md).

7. **Route management (add/edit GeoJSON routes)** -- postponed until complete GeoJSON is drawn:
   - Recommended: CLI command (`python -m backend.manage_routes ...`), not web UI (developer/superuser-managed).

### GREEN: Housekeeping

8. **Delete old merged branches** (`feature/data-retention`, `feature/eta-*`, `feature/supabase-schema` etc.)
   - `feature/supabase-schema` has `Co-authored-by: Copilot`, must use `git branch -D`

9. **19 old commits have `Co-authored-by: Copilot`** -- needs interactive rebase + force-push (awaiting your order)

### BLUE: Future Roadmap Ideas

- Unified icon set (`lucide-react` or custom SVG) -- admin menu still uses emoji
- "Admin" button as 44px capsule matching other buttons
- Replace the circle icon in "My Location" card with proper SVG
- Split `App.css` per page (UserPage, DriverPage, AdminPage)
- Tailwind CSS -- not now, heavy work
- TanStack Query -- future direction
- Landmark next steps: categories, clustering, admin web management
- Monitoring, logging, backup, report export

## Known Issues -- Accepted Temporarily

| Issue | Impact | Plan |
|---|---|---|
| iOS screen lock resets Driver page | iPhone drivers | Wait for PWA |
| ETA uses fixed 20 km/h | Accuracy | Test with real vehicles first |
| Rate limit in-memory only | Fails with multiple workers | Sufficient for now |
| EXIF not stripped from report images | GPS in photos may leak | Note in roadmap |
| 4 lint warnings (set-state-in-effect, refs, exhaustive-deps) | Minor re-renders | Fix later |

---

> **Key Reference Documents:**
> - [`docs/02-architecture.md`](docs/02-architecture.md) -- All endpoints with permissions
> - [`docs/07-roadmap.md`](docs/07-roadmap.md) -- Pending work and known issues
> - [`docs/08-development-guide.md`](docs/08-development-guide.md) -- Full developer setup guide

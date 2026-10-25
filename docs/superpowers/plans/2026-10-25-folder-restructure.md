# Folder Restructure Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** จัดโครงสร้างโฟลเดอร์ให้มีแหล่งข้อมูลเส้นทางแหล่งเดียว, ไม่มีไฟล์ซ้ำ/legacy, โค้ดแยกเป็นโมดูลที่มี test คุม และแยกข้อมูลตั้งต้นออกจากข้อมูลรันไทม์ โดยพฤติกรรมของระบบไม่เปลี่ยน

**Architecture:** เขียน test ครอบพฤติกรรมปัจจุบันของ backend ก่อน แล้วค่อยย้าย/แยกทีละขั้น (GeoJSON → backend โมดูล → frontend โมดูล → seed/runtime) แต่ละขั้น build + test ผ่านและ commit แยก ให้ย้อนกลับได้ทีละขั้น backend ยังรันด้วย `uvicorn backend.main:app` เหมือนเดิม

**Tech Stack:** FastAPI, PyJWT, bcrypt, supabase-py, pytest + httpx (TestClient), React 19 + Vite + TypeScript, react-leaflet

**Spec:** ไม่มีไฟล์ spec แยก ใช้ข้อเสนอโครงสร้างที่ตกลงกันในบทสนทนา 2026-10-25 (สรุปไว้ใน Architecture และ File Structure ด้านล่าง)

## Global Constraints

- commit message **ห้ามมีลายน้ำของ Claude** (ไม่มี `Co-Authored-By`, ไม่มี "Generated with") ผู้เขียนคือ git user ของผู้ใช้ commit บน `main` ตามที่ผู้ใช้ทำมาตลอด
- รัน backend จาก root ของ repo เท่านั้น: `.venv/Scripts/python.exe -m uvicorn backend.main:app --port 8001` (คำสั่งนี้ต้องใช้ได้หลังทุก task)
- Python ใช้ `.venv` ของโปรเจกต์ (3.13) frontend ใช้ `npm` ใน `frontend/`
- **ห้ามแตะข้อมูล Supabase และห้ามเปิด/แก้ `backend/.env*`** test ต้องไม่ต่อ Supabase แม้มี `.env` อยู่
- ค่า `routes.outbound_file` / `inbound_file` ที่เก็บใน Supabase และ `data.json` เป็นสตริงแบบ `ไฟล์เส้นทาง/route-mor-daeng-outbound.geojson` ต้องยังใช้ได้โดยไม่ต้องแก้ข้อมูลใน Supabase
- ห้าม commit ไฟล์ข้อมูลรันไทม์ (`backend/data/runtime.json`) หลัง task 6
- backend ของผู้ใช้อาจรันอยู่ที่พอร์ต 8001 ห้ามปิดหรือยิง POST ใส่มัน ใช้ TestClient สำหรับ test และพอร์ต 8002 สำหรับทดลองด้วยมือ
- Frontend lint ต้องไม่มีคำเตือนเพิ่มจากเดิม (เดิมมี 1: `react(set-state-in-effect)`)
- ข้อความ UI และ error ที่ผู้ใช้เห็นเป็นภาษาไทยอยู่แล้ว ห้ามเปลี่ยนถ้อยคำ

## File Structure (เป้าหมาย)

```text
backend/
  main.py            # app, CORS, endpoints (entry เดิม)
  schemas.py         # pydantic models
  auth.py            # JWT สร้าง/ตรวจ
  ratelimit.py       # AttemptLimiter + limiters + client_ip + reject_if_limited
  geometry.py        # route_geojson_path, route_endpoints, distance_km, detect_direction
  realtime.py        # ConnectionManager
  storage.py         # (เดิม) + seed/runtime
  data/seed.json     # ข้อมูลตั้งต้น commit ได้
  data/runtime.json  # สร้างจาก seed ตอนรัน (gitignore)
  data/routes/       # GeoJSON ชุดเดียว ชื่อ ASCII
  tests/             # pytest
frontend/src/
  App.tsx            # router อย่างเดียว
  types.ts  lib/{api.ts,geo.ts,demoData.ts}  hooks/{useTransitData.ts,useRouteGeometries.ts}
  components/{map.tsx,SimplePage.tsx}  pages/{UserPage.tsx,DriverPage.tsx,AdminPage.tsx}
docs/                # รวม devlog เป็น docs/09-devlog.md
```

## Review Focus

- `routes.outbound_file` ใน Supabase ยังเป็น `ไฟล์เส้นทาง/...` → resolver ต้องใช้แค่ชื่อไฟล์ ไม่ใช่ path ทั้งเส้น
- `outbound_file` หรือ `route_id` แบบ `../../.env` → ต้องได้ 404 ไม่อ่านไฟล์นอก `backend/data/routes/`
- รหัสรถมีช่องว่าง (`QA 01`) ผ่าน URL-encode → token และ `/location` ต้องทำงาน
- สาย 7 ไม่มีขากลับ → ไม่มี request หา inbound และไม่วาดเส้นขากลับปลอม (docs/04)
- รัน test บนเครื่องที่มี `backend/.env` ของ Supabase อยู่ → test ต้องใช้ JSON ชั่วคราวเท่านั้น และครั้งแรกที่ไม่มี `runtime.json` ต้องสร้างจาก seed ได้ (task 6)

---

### Task 1: ลบไฟล์ซ้ำ, legacy และไฟล์ Vite ที่ไม่ใช้

**Files:**
- Delete (root-level legacy): `app.js`, `driver.js`, `admin.js`, `index.html`, `driver.html`, `admin.html`, `styles.css`, `driver.css`, `admin.css`
- Delete (ชื่อไทยที่ซ้ำ ทั้งสองโฟลเดอร์ `ไฟล์เส้นทาง/` และ `frontend/public/ไฟล์เส้นทาง/`): `มอแดงGeoJson.geojson`, `มอแดงกลับ.geojson`, `สาย7ไปกลับ.GeoJson`
- Delete ถ้า grep ไม่พบการอ้างถึง: `frontend/src/assets/hero.png`, `react.svg`, `vite.svg`, `frontend/public/icons.svg`
- Modify: `README.md` (ตัดบรรทัดที่ชี้ `admin.html` / `driver.html`)

**Interfaces:**
- Consumes: ไม่มี
- Produces: โฟลเดอร์ `ไฟล์เส้นทาง/` และ `frontend/public/ไฟล์เส้นทาง/` เหลือเฉพาะ `route-mor-daeng-outbound.geojson`, `route-mor-daeng-inbound.geojson`, `route-7-outbound.geojson` (task 3 ย้ายต่อ)

- [ ] **Step 1: ยืนยันว่าชื่อไทยและ legacy ไม่ถูกอ้างจากโค้ดที่ใช้งาน**

Run: `grep -rn "มอแดง\|สาย7ไปกลับ\|app\.js\|driver\.js\|admin\.js\|styles\.css" backend frontend/src frontend/index.html --include=*.py --include=*.ts --include=*.tsx --include=*.html --include=*.json`
Expected: ไม่มีผลลัพธ์ (`data.json` อ้างแค่ชื่อ `route-*`)

- [ ] **Step 2: grep ไฟล์ Vite ที่จะลบ**

Run: `grep -rn "hero.png\|react.svg\|vite.svg\|icons.svg" frontend/src frontend/index.html`
Expected: ไม่พบ ถ้าพบไฟล์ใดให้เก็บไฟล์นั้นไว้และข้ามการลบ

- [ ] **Step 3: `git rm` ไฟล์ตามรายการ Files แล้วแก้ `README.md` ให้ไม่ชี้ไปหน้า HTML เก่า (เหลือคำอธิบาย React frontend อย่างเดียว)**

- [ ] **Step 4: ตรวจว่ายังใช้งานได้**

Run: `cd frontend && npm run build && npm run lint` แล้ว `.venv/Scripts/python.exe -m compileall -q backend`
Expected: build สำเร็จ, lint เตือนเดิม 1 ข้อ, compile ผ่าน

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "Remove duplicate GeoJSON, legacy pages and unused Vite assets"
```

---

### Task 2: โครง pytest และ test ครอบพฤติกรรมปัจจุบันของ backend

**Files:**
- Create: `pytest.ini` (root), `backend/requirements-dev.txt`, `backend/tests/conftest.py`, `backend/tests/test_auth.py`, `backend/tests/test_rate_limit.py`, `backend/tests/test_cors.py`, `backend/tests/test_vehicle_state.py`, `backend/tests/test_direction.py`

**Interfaces:**
- Consumes: `backend.main` ณ ตอนนี้: `app`, `storage`, `create_access_token(driver_id, vehicle_id)`, `JWT_SECRET`, `JWT_ALGORITHM`, `login_failures_by_user`, `login_failures_by_ip`, `registrations_by_ip` (แต่ละตัวมี `.hits: dict`), `route_endpoints(route)`
- Produces: fixtures `client` (TestClient ผูกกับ storage JSON ชั่วคราว), `token(vehicle_id="M-01")` คืน header `{"Authorization": "Bearer ..."}` — task 3–6 ใช้ชุด test นี้เป็นตัวกันพัง ชื่อใน `backend.main` ที่ test อ้างต้องยังมีอยู่หลัง task 4 (re-export)

- [ ] **Step 1: ตั้งค่า pytest**

`pytest.ini`: `testpaths = backend/tests`, `pythonpath = .` ; `backend/requirements-dev.txt`: `-r requirements.txt`, `pytest>=8,<9`, `httpx>=0.27,<1` ; ติดตั้ง: `.venv/Scripts/python.exe -m pip install -r backend/requirements-dev.txt`

- [ ] **Step 2: เขียน `conftest.py`**

ก่อน import `backend.main` ให้ตั้ง `os.environ["SUPABASE_URL"] = ""`, `os.environ["SUPABASE_SERVICE_ROLE_KEY"] = ""`, `os.environ["JWT_SECRET"] = "test-secret-test-secret-test-secret"` (ค่าว่างทำให้ `load_dotenv` ไม่ทับ และ `Storage` เลือกโหมด JSON) fixture `client(tmp_path, monkeypatch)`: คัดลอก `backend/data.json` ไป `tmp_path/"data.json"`, `monkeypatch.setattr(main, "storage", Storage(tmp_file))`, ล้าง `.hits` ของทั้งสาม limiter, คืน `TestClient(main.app)` fixture `token`: คืน function ที่ออก header จาก `main.create_access_token` ให้ driver ของรถนั้น (`driver-demo` ↔ `M-01`)

- [ ] **Step 3: เขียน `test_auth.py`** — ชื่อ test และสิ่งที่ assert:
  - `test_location_without_token_is_401` → POST `/api/vehicles/M-01/location` ไม่มี header = 401
  - `test_garbage_and_expired_token_is_401` → `Bearer abc.def.ghi` และ token ที่ `jwt.encode` ด้วย `main.JWT_SECRET` แต่ `exp` ในอดีต = 401 ทั้งคู่
  - `test_token_for_other_vehicle_is_403` → token ของ `M-01` ยิง `/api/vehicles/M-02/location` และ `/api/vehicles/M-02/status` = 403
  - `test_valid_token_updates_location` → 200, `connection_state == "online"`, `location.latitude` เท่าที่ส่ง
  - `test_vehicle_id_with_space` → สมัครคนขับ `qa_space` รถ `QA 01` สาย `M` (200) → login → POST `/api/vehicles/QA%2001/location` ด้วย token = 200
  - `test_get_endpoints_stay_public` → GET `/api/routes` และ `/api/vehicles` = 200 ไม่มี token

- [ ] **Step 4: เขียน `test_rate_limit.py`**
  - `test_sixth_wrong_pin_is_429_with_retry_after` → PIN ผิด 5 ครั้งได้ [401×5] ครั้งที่ 6 = 429 และ `int(headers["Retry-After"]) > 0`
  - `test_lock_ignores_username_case` → ล็อก `victim` แล้ว `VICTIM` ก็ 429
  - `test_success_resets_user_counter` → ผิด 4 ครั้ง → `driver`/`1234` สำเร็จ → ผิดอีก 4 ครั้งต้องไม่มี 429
  - `test_ip_cap_with_rotating_usernames` → 20 ครั้งที่เปลี่ยน username ได้ 401 ครั้งที่ 21 = 429
  - `test_register_limited_per_ip` → สมัคร 11 ครั้งด้วย `route_id="ZZ"`: 10 ครั้งแรก 404 ครั้งที่ 11 = 429

- [ ] **Step 5: เขียน `test_cors.py`, `test_vehicle_state.py`, `test_direction.py`**
  - CORS: preflight จาก `http://localhost:5173` ได้ header `access-control-allow-origin` เท่ากับ origin; จาก `https://evil.example` ได้ 400 และไม่มี header นั้น
  - state (`test_connection_states`): `last_updated` = ตอนนี้ + `running` → `online`; 31 วินาทีก่อน → `stale`; `status=offline` → `stopped`; ไม่มี `last_updated` → `demo` (แก้ข้อมูลใน tmp storage ผ่าน `main.write_data`)
  - direction: ดึง start/end จาก `main.route_endpoints(route M)` ส่ง GPS ที่ start → `outbound`, ที่ end → `inbound`, กลับ start → `outbound`

- [ ] **Step 6: Run และยืนยันว่าผ่านกับโค้ดปัจจุบัน**

Run: `.venv/Scripts/python.exe -m pytest -q`
Expected: ทุก test PASS (ถ้า test ใดล้ม ให้แก้ test ให้ตรงพฤติกรรมจริงที่ผู้ใช้เห็นอยู่ ไม่ใช่แก้โค้ด backend) และ `git status` ไม่มี `backend/data.json` เปลี่ยน

- [ ] **Step 7: Commit**

```bash
git add pytest.ini backend/requirements-dev.txt backend/tests
git commit -m "Add backend tests covering auth, rate limits, CORS and vehicle state"
```

---

### Task 3: GeoJSON แหล่งเดียวใน `backend/data/routes/` + geometry API

**Files:**
- Create: `backend/data/routes/` (git mv จาก `ไฟล์เส้นทาง/route-*.geojson` ทั้ง 3 ไฟล์), `backend/tests/test_geometry.py`
- Delete: โฟลเดอร์ `ไฟล์เส้นทาง/` และ `frontend/public/ไฟล์เส้นทาง/`
- Modify: `backend/main.py` (resolver, endpoint ใหม่, `route_endpoints` ใช้ resolver), `frontend/src/App.tsx` (`useRouteGeometries`, `demoRoutes`), `docs/04-map-gps-and-simulation.md`

**Interfaces:**
- Consumes: ชุด test จาก task 2 (ต้องยังผ่านหลังย้าย)
- Produces: `ROUTES_DIR: Path`; `route_geojson_path(file_name: str) -> Path | None` (ใช้ `Path(file_name).name` เท่านั้น คืน `None` ถ้าไฟล์ไม่อยู่ใน `ROUTES_DIR`); endpoint `GET /api/routes/{route_id}/geometry/{direction}` โดย `direction: Literal["outbound","inbound"]` คืน GeoJSON ตามไฟล์ — 404 `Route not found` / `Route has no {direction} geometry`; `route_endpoints(route)` เดิมอ่านผ่าน resolver

- [ ] **Step 1: เขียน test ที่ล้มก่อน** ใน `test_geometry.py`:
  - `test_outbound_geometry_is_geojson` → `/api/routes/M/geometry/outbound` 200 และมี `features[0].geometry.coordinates` หรือ `geometry.coordinates` ยาว > 10 จุด
  - `test_route_without_inbound_is_404` → `/api/routes/7/geometry/inbound` = 404
  - `test_unknown_route_and_bad_direction` → `/api/routes/ZZ/geometry/outbound` = 404, `/api/routes/M/geometry/sideways` = 422
  - `test_legacy_thai_path_value_still_resolves` → route ใน storage มี `outbound_file="ไฟล์เส้นทาง/route-mor-daeng-outbound.geojson"` ยังได้ 200
  - `test_path_traversal_value_is_404` → route ที่ `outbound_file="../../.env"` ได้ 404 (ไม่ใช่ 200/500)

- [ ] **Step 2: Run** `.venv/Scripts/python.exe -m pytest backend/tests/test_geometry.py -q` — Expected: FAIL (ไม่มี endpoint)

- [ ] **Step 3: `git mv` ไฟล์ทั้ง 3 ไป `backend/data/routes/`, `git rm -r` สองโฟลเดอร์ `ไฟล์เส้นทาง/` ที่เหลือ**

- [ ] **Step 4: เพิ่ม `ROUTES_DIR`, `route_geojson_path`, endpoint geometry ใน `main.py` และให้ `route_endpoints` เรียก `route_geojson_path(route["outbound_file"])`** (ถ้า `None` ให้ 500 `Route geometry is invalid for {id}` เหมือนเดิม)

- [ ] **Step 5: แก้ frontend** — `useRouteGeometries` โหลดขาไปจาก `${API}/api/routes/${route.id}/geometry/outbound` และโหลดขาเข้า **เฉพาะเมื่อ `route.inbound_file` มีค่า** (ตรรกะแปลงพิกัดและ fallback `[]` เดิมคงไว้) แก้ `demoRoutes` ให้ใช้ชื่อไฟล์เปล่า ๆ (`route-mor-daeng-outbound.geojson` ฯลฯ) แล้วอัปเดต `docs/04-map-gps-and-simulation.md` ส่วน "แผนที่" ให้ชี้ `backend/data/routes/`

- [ ] **Step 6: Run ทั้งชุด** — `.venv/Scripts/python.exe -m pytest -q` Expected: PASS ทั้งหมด จากนั้น `cd frontend && npm run build && npm run lint` ผ่าน

- [ ] **Step 7: ตรวจด้วย browser** — รัน backend ที่พอร์ต 8002 (โหมด JSON) เปิด frontend ชี้ API นั้น (ถ้ายังไม่มี `VITE_API_URL` ให้ทดสอบหลัง task 5 หรือรันบน 8001 หลังผู้ใช้ restart) ยืนยันว่าสาย มอ แดง เห็นเส้นขาไป+ขากลับ และสาย 7 **ไม่มี**เส้นขากลับ (ไม่มี request `/geometry/inbound` ของสาย 7 ใน network)

- [ ] **Step 8: Commit**

```bash
git add -A
git commit -m "Serve route GeoJSON from backend/data/routes through an API endpoint"
```

---

### Task 4: แยก `backend/main.py` เป็นโมดูล

**Files:**
- Create: `backend/schemas.py`, `backend/auth.py`, `backend/ratelimit.py`, `backend/geometry.py`, `backend/realtime.py`
- Modify: `backend/main.py`

**Interfaces:**
- Consumes: โค้ดเดิมใน `main.py` และชุด test task 2–3
- Produces (ย้ายโดยไม่เปลี่ยนลายเซ็น):
  - `schemas.py`: `LocationUpdate`, `DriverLogin`, `DriverRegistration`, `VehicleStatusUpdate`
  - `ratelimit.py`: `AttemptLimiter`, `login_failures_by_user`, `login_failures_by_ip`, `registrations_by_ip`, `client_ip(request: Request) -> str`, `reject_if_limited(retry_after: int) -> None`
  - `auth.py`: `JWT_SECRET`, `JWT_ALGORITHM`, `TOKEN_TTL`, `create_access_token(driver_id: str, vehicle_id: str) -> str`, `require_vehicle_driver(vehicle_id: str, credentials) -> str`
  - `geometry.py`: `ROUTES_DIR`, `route_geojson_path`, `route_endpoints`, `distance_km`, `detect_direction`
  - `realtime.py`: `ConnectionManager`
  - `main.py` ต้อง import ชื่อทั้งหมดข้างต้นเข้า namespace ของตัวเอง (test อ้างผ่าน `backend.main`) และยังเป็น entry `backend.main:app`

- [ ] **Step 1: ย้ายทีละโมดูลตามลำดับ schemas → ratelimit → geometry → realtime → auth** หลังย้ายแต่ละโมดูลให้รัน `.venv/Scripts/python.exe -m pytest -q` ต้องผ่านก่อนไปโมดูลถัดไป (ย้ายโดยตัดวางตรง ๆ ไม่เปลี่ยน logic)

- [ ] **Step 2: ยืนยัน entry point** — `.venv/Scripts/python.exe -m uvicorn backend.main:app --port 8002` แล้ว `curl http://127.0.0.1:8002/api/health` ตอบ `"status":"ok"` จากนั้นปิด

- [ ] **Step 3: ตรวจขนาด** — `wc -l backend/*.py` Expected: `main.py` เหลือไม่เกิน ~200 บรรทัดและไม่มี class/ฟังก์ชันที่ย้ายไปแล้วหลงเหลือ

- [ ] **Step 4: Commit**

```bash
git add -A
git commit -m "Split backend main.py into schemas, auth, ratelimit, geometry and realtime modules"
```

---

### Task 5: แยก `frontend/src/App.tsx` + ย้าย API URL ไป env

**Files:**
- Create: `frontend/src/types.ts`, `lib/api.ts`, `lib/geo.ts`, `lib/demoData.ts`, `hooks/useTransitData.ts`, `hooks/useRouteGeometries.ts`, `components/map.tsx`, `components/SimplePage.tsx`, `pages/UserPage.tsx`, `pages/DriverPage.tsx`, `pages/AdminPage.tsx`, `frontend/.env.example`
- Modify: `frontend/src/App.tsx` (เหลือ `BrowserRouter` + `Routes` 3 เส้นทาง)

**Interfaces:**
- Consumes: โค้ดเดิมใน `App.tsx` (หลัง task 3)
- Produces:
  - `types.ts`: `Point`, `RouteData`, `Vehicle`, `Stop`
  - `lib/api.ts`: `API: string` = `import.meta.env.VITE_API_URL ?? 'http://127.0.0.1:8001'`, `getJson<T>(path: string): Promise<T>`, `wsUrl(): string` (แทน `API.replace('http','ws') + '/ws'`)
  - `lib/geo.ts`: `interpolate(points: Point[], progress: number): Point | null`, `routeStops(route: RouteData, geometry: Point[]): Stop[]`
  - hooks: `useTransitData()` → `{ routes, vehicles, error }`, `useRouteGeometries(routes)` → `Record<string, {outbound: Point[]; inbound: Point[]}>`
  - pages ส่งออกเป็น default: `UserPage`, `DriverPage`, `AdminPage`
  - `frontend/.env.example`: `VITE_API_URL=http://127.0.0.1:8001`

- [ ] **Step 1: ย้ายแบบตัดวางโดยไม่เปลี่ยนพฤติกรรม ตามลำดับ** types → lib → hooks → components → pages → `App.tsx` หลังแต่ละกลุ่มรัน `cd frontend && npm run build` ต้องผ่าน

- [ ] **Step 2: ปรับ `API`/WebSocket ให้ใช้ `lib/api.ts` ทุกจุด** (`grep -n "127.0.0.1:8001" frontend/src` ต้องเจอเฉพาะใน `lib/api.ts`)

- [ ] **Step 3: lint** — `npm run lint` Expected: คำเตือนไม่เกินเดิม 1 ข้อ

- [ ] **Step 4: ตรวจด้วย browser (Chrome ของผู้ใช้หรือ browser pane)** ชี้ `VITE_API_URL=http://127.0.0.1:8002` กับ backend 8002 (โหมด JSON): หน้า `/` เห็นแผนที่ รถ และ "Realtime"; `/admin` เห็น 4 คัน; `/driver` login `driver`/`1234` ได้ แล้วกดเริ่ม ส่ง GPS ได้ 200 และกดหยุดได้ จากนั้น `git checkout` ข้อมูลรันไทม์คืน

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "Split frontend App.tsx into pages, hooks and components; read API URL from env"
```

---

### Task 6: แยก seed ออกจาก runtime data

**Files:**
- Create: `backend/data/seed.json`, `backend/tests/test_storage_seed.py`
- Delete (git rm): `backend/data.json`
- Modify: `backend/storage.py` (constructor + `_read_json`), `backend/main.py` (path constants), `.gitignore`, `backend/tests/conftest.py`, `README.md`, `docs/02-architecture.md`, `docs/08-development-guide.md`

**Interfaces:**
- Consumes: `Storage(data_file: Path)` เดิม
- Produces: `Storage(data_file: Path, seed_file: Path | None = None)` — ถ้า `data_file` ไม่มีและมี `seed_file` ให้คัดลอก seed ไปเป็น `data_file` ก่อนอ่าน การเขียนไปที่ `data_file` เสมอ ไม่แตะ seed; `main.py` ใช้ `backend/data/runtime.json` เป็น data และ `backend/data/seed.json` เป็น seed

- [ ] **Step 1: เขียน test ที่ล้มก่อน** (`test_storage_seed.py`):
  - `test_first_read_copies_seed_to_runtime` → มีเฉพาะ seed ใน tmp_path, `Storage(runtime, seed).read()` คืนข้อมูลเท่า seed และ `runtime` ถูกสร้างขึ้น
  - `test_write_never_changes_seed` → เขียนข้อมูลใหม่แล้ว seed ยังตรงไบต์เดิม
  - `test_invalid_runtime_file_is_500` → runtime เป็น JSON พัง → `HTTPException` 500 `Backend data file is invalid` (พฤติกรรมเดิม)

- [ ] **Step 2: Run** `.venv/Scripts/python.exe -m pytest backend/tests/test_storage_seed.py -q` — Expected: FAIL

- [ ] **Step 3: สร้าง `backend/data/seed.json`** จาก `data.json` ที่ HEAD โดย: ตัดรถ `kk 022` และคนขับ `driver001` ออก, ตั้งรถทุกคัน `status` = `running`, `location` = `null`, `last_updated` = `null` (เหมือนรถจำลอง), คนขับ `driver` ใช้ `pin_hash` แทน `pin` (สร้างด้วย `bcrypt.hashpw(b"1234", bcrypt.gensalt()).decode()`) เพื่อไม่ให้มี PIN plain text ใน repo และ `driver`/`1234` ยัง login ได้

- [ ] **Step 4: implement `Storage.__init__(data_file, seed_file=None)` และคัดลอก seed ใน `_read_json` เมื่อ runtime ไม่มี** (สร้างโฟลเดอร์แม่ถ้ายังไม่มี) แก้ `main.py` ตามค่าใน Interfaces, `git rm backend/data.json`, เพิ่ม `backend/data/runtime.json` ใน `.gitignore` และแก้ `conftest.py` ให้ fixture คัดลอก `seed.json` แทน `data.json`

- [ ] **Step 5: Run ทั้งชุด** — `.venv/Scripts/python.exe -m pytest -q` Expected: PASS ทั้งหมด จากนั้นรัน backend พอร์ต 8002 จากโฟลเดอร์ที่ไม่มี runtime.json: `curl /api/vehicles` ได้ 4 คัน และไฟล์ `backend/data/runtime.json` ถูกสร้าง, `git status` ไม่เห็นไฟล์นั้น

- [ ] **Step 6: อัปเดตเอกสาร** ที่อ้าง `data.json` (README, docs/02, docs/08) ให้พูดถึง seed/runtime

- [ ] **Step 7: Commit**

```bash
git add -A
git commit -m "Separate seed data from runtime data"
```

---

### Task 7: เอกสารให้ตรงกับโครงสร้างใหม่

**Files:**
- Move: `devlog.md` → `docs/09-devlog.md` (`git mv`)
- Modify: `docs/09-devlog.md` (แก้ลิงก์สัมพัทธ์ที่ชี้ `./admin.js`, `./docs/...`, `./backend/...` ให้ถูกที่), `docs/README.md` (ดัชนีเพิ่มรายการ 09), `README.md` (แผนผังโฟลเดอร์ + คำสั่งรัน/เทส), `docs/02-architecture.md` (ส่วน Frontend/Backend ตามโมดูลใหม่), `docs/06-development-history.md` (เพิ่มบรรทัดสรุปการจัดโครงสร้าง)

**Interfaces:**
- Consumes: โครงสร้างหลัง task 1–6
- Produces: เอกสารที่ไม่มีลิงก์เสีย

- [ ] **Step 1: `git mv devlog.md docs/09-devlog.md` แล้วแก้ลิงก์** (ลิงก์ไป `admin.js` ที่ลบแล้วให้เปลี่ยนเป็นข้อความธรรมดา ไม่ใช่ลิงก์)

- [ ] **Step 2: ตรวจลิงก์เสีย** — Run: `grep -rno "](\./[^)]*)\|](\.\./[^)]*)" README.md docs | head -50` แล้วตรวจแต่ละเป้าหมายด้วย `ls` Expected: ทุกเป้าหมายมีอยู่จริง

- [ ] **Step 3: ใส่แผนผังโฟลเดอร์ใหม่และคำสั่ง `pytest` ใน `README.md`** (คำสั่งรัน backend ต้องเป็น `uvicorn backend.main:app` เหมือนเดิม)

- [ ] **Step 4: Run ตรวจสุดท้าย** — `.venv/Scripts/python.exe -m pytest -q`, `cd frontend && npm run build && npm run lint` Expected: test ผ่านทั้งหมด build ผ่าน lint เตือนเดิม 1 ข้อ

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "Update docs for the new folder layout and move devlog into docs"
```

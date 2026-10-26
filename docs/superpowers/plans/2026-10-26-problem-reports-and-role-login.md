# Problem Reports + Role Login Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** ผู้โดยสารส่งเรื่องแจ้งปัญหา (ข้อความบังคับ รูปไม่บังคับ) จาก topbar ไปรอที่หน้า admin และมีล็อกอินหน้าเดียวที่แยก role `driver` / `admin` แล้ว redirect ตาม role

**Architecture:** เพิ่ม `role` ให้บัญชีเดิมในตาราง/ลิสต์ `drivers` (admin มาจาก seed) ใส่ `role` ใน JWT แล้วเพิ่ม dependency `require_admin` ฝั่ง backend เรื่องที่แจ้งเก็บใน `runtime.json` กับไฟล์รูปใน `backend/data/uploads/` (โหมด JSON เท่านั้นรอบนี้) ฝั่ง frontend เพิ่ม session ใน `localStorage`, หน้า `/login` หน้าเดียว, ตัวกั้นตาม role และหน้า admin แบบแท็บ

**Tech Stack:** FastAPI + PyJWT + bcrypt + python-multipart, pytest/TestClient, React 19 + TypeScript + React Router 7 + Vite

**Spec:** `docs/superpowers/specs/2026-10-26-problem-reports-and-role-login-design.md` (ผู้อ่านต้องอ่านคู่กับแผนนี้; รายละเอียดหน้าตาอยู่ในหัวข้อ "เป้าหมาย" ข้อ 4)

## Global Constraints

- ระบบเดิม: pytest 45 ตัวต้องยังผ่าน, `npm run lint` เหลือคำเตือนเดิมข้อเดียว (`react(set-state-in-effect)` ใน `UserPage.tsx`) ห้ามเพิ่ม, `npm run build` ผ่าน
- รัน backend ด้วย `uvicorn backend.main:app` จาก root ได้เหมือนเดิม รอบนี้ทำ **โหมด JSON เท่านั้น**; โหมด Supabase: ล็อกอิน/สมัคร/ส่ง GPS ต้องไม่พัง, `/api/reports...` ตอบ `503` พร้อมข้อความ "ฟีเจอร์แจ้งปัญหายังไม่รองรับในโหมดฐานข้อมูล Supabase"
- admin เริ่มต้นใน seed: username `admin`, PIN `9999` เก็บเป็น bcrypt hash เท่านั้น; ห้ามมี plain PIN หรือ secret ใน seed; `backend/data/uploads/` และ `runtime.json` ห้าม commit
- PIN ยังเป็นตัวเลข 4–6 หลัก; rate limit ของ login ใช้กับ admin ด้วย; ชื่อผู้ใช้ไม่สนตัวพิมพ์เล็กใหญ่
- ข้อความ UI และ error ที่ผู้ใช้เห็นเป็นภาษาไทย หน้าตาตาม `docs/05-design-system.md` (สี `#3366ed`, `#17233f`, `#7d899f`, พื้น `#f4f7fb`, ขอบ `#e5eaf2`, ป้าย pill, แท็บ `.tabs/.tab`) และต้องใช้ได้บนมือถือ (ปุ่มกดสูงอย่างน้อย 44px)
- เรื่องที่แจ้ง: ข้อความบังคับ 1–2000 ตัวอักษรหลัง trim; รูปไม่เกิน 3 รูป รูปละไม่เกิน 5 MB; รับเฉพาะ JPEG/PNG/WebP ตรวจจากเนื้อไฟล์; ข้อความของผู้ใช้ต้องแสดงเป็นข้อความธรรมดา ห้ามใช้ `dangerouslySetInnerHTML`
- ข้อความขอบคุณหลังส่งสำเร็จ: "ขอบคุณที่ช่วยเราพัฒนา เราจะรีบแก้ปัญหาที่ท่านส่งมาให้เร็วที่สุด"
- ห้ามเปิด/แก้ `backend/.env*`; ห้ามปิดหรือยิง POST ใส่ backend ที่พอร์ต 8001 ของผู้ใช้ — test ใช้ TestClient, ทดลองด้วยมือใช้พอร์ต 8002 (backend) กับ frontend ที่ตั้ง `VITE_API_URL=http://127.0.0.1:8002` ใน `frontend/.env.local` (ไฟล์ถูก ignore; ลบเมื่อเสร็จ)
- commit message ห้ามมีลายน้ำของ Claude (ไม่มี `Co-Authored-By`, ไม่มี "Generated with") stage ไฟล์ตามชื่อ ไม่ใช้ `git add -A`

## Review Focus

1. `runtime.json` ที่สร้างไว้ก่อนฟีเจอร์นี้ (เช่นของผู้ใช้ตอนนี้) ไม่มีบัญชี admin → ต้องได้ admin จาก seed ตอนเริ่มระบบ ไม่ใช่ต้องลบไฟล์ — test ใน Task 1
2. token เก่าที่ไม่มี claim `role` ยังใช้เป็น driver ได้; token admin สั่งรถไม่ได้ (403); token driver เปิดเรื่องแจ้งไม่ได้ (403) — Task 1 และ 2
3. ข้อความว่าง/มีแต่ช่องว่าง/ยาวเกิน, ไฟล์ที่นามสกุลเป็นรูปแต่เนื้อเป็นข้อความ, รูปที่ 4, รูปเกิน 5 MB — Task 2
4. ข้อความที่มี HTML เช่น `<b>x</b>` ต้องแสดงตัวอักษรตรง ๆ บนหน้า admin — ตรวจใน browser Task 5
5. โทเค็นหมดอายุ/401 ระหว่างใช้งาน → ล้าง session แล้วไป `/login` พร้อมข้อความ และรีเฟรชหน้าแล้ว session ยังอยู่ — ตรวจใน browser Task 3

## File Structure

```text
backend/auth.py                    แก้: role ใน token, require_admin, require_vehicle_driver เช็ค role
backend/reports.py                 ใหม่: ค่าคงที่, sniff_image_extension, device_label
backend/ratelimit.py               แก้: reports_by_ip
backend/storage.py                 แก้: ensure_seed_admin, set_account_pin_hash, reports + รูป (โหมด JSON)
backend/main.py                    แก้: login คืน role, configure_admin_account, endpoints /api/reports
backend/data/seed.json             แก้: เพิ่มบัญชี admin
backend/tests/test_roles.py, test_reports.py   ใหม่
frontend/src/lib/session.ts        ใหม่: session ใน localStorage
frontend/src/lib/reports.ts        ใหม่: เรียก API เรื่องที่แจ้ง
frontend/src/hooks/useLogout.ts    ใหม่
frontend/src/components/RequireRole.tsx, ReportDialog.tsx, ReportsPanel.tsx   ใหม่
frontend/src/pages/LoginPage.tsx   ใหม่ (ย้ายส่วน login/สมัครออกจาก DriverPage)
แก้: App.tsx, DriverPage.tsx, AdminPage.tsx, UserPage.tsx, SimplePage.tsx, App.css
```

---

### Task 1: Roles in accounts and tokens (backend)

**Files:**
- Modify: `backend/auth.py`, `backend/storage.py`, `backend/main.py`, `backend/data/seed.json`, `backend/.env.example`
- Test: `backend/tests/test_roles.py` (ใหม่)

**Interfaces:**
- Produces:
  - `create_access_token(driver_id: str, vehicle_id: str | None = None, role: str = "driver") -> str` — claims `sub`, `role`, `iat`, `exp` และ `vid` เฉพาะเมื่อมี `vehicle_id` (ลายเซ็นเดิมใช้ต่อได้: test เดิมเรียกแบบ 2 อาร์กิวเมนต์)
  - `require_vehicle_driver(...)` เดิม: claim `role` ที่ไม่มีถือเป็น `driver`; role อื่นที่ไม่ใช่ `driver` → 403 `This token cannot control that vehicle`
  - `require_admin(credentials: HTTPAuthorizationCredentials | None = Depends(bearer)) -> str` คืน `sub`; ไม่มี token/ผิด/หมดอายุ → 401 (รูปแบบเดียวกับของเดิม); role ไม่ใช่ `admin` → 403 `Admin access required`
  - `Storage.ensure_seed_admin() -> None`, `Storage.set_account_pin_hash(username: str, pin_hash: str) -> None`; `Storage(data_file, seed_file=None, uploads_dir=None)` (พารามิเตอร์ที่ 3 ใช้ใน Task 2)
  - `main.configure_admin_account() -> None`; ใน `lifespan` เรียกก่อนสร้าง sweeper
  - `POST /api/auth/driver` คืน `{access_token, token_type, driver_id, vehicle_id (str|null), role, expires_in}` โดย `expires_in` = `int(TOKEN_TTL.total_seconds())`

- [ ] **Step 1: Write the failing tests** ใน `test_roles.py`:
  - `test_seed_admin_has_hash_and_no_plain_pin`: อ่าน `backend/data/seed.json` → มีบัญชี `username == "admin"`, `role == "admin"`, `pin_hash.startswith("$2")`, ไม่มีคีย์ `pin`, `vehicle_id` เป็น `None`/ไม่มี และไม่มีบัญชีไหนมีคีย์ `pin`
  - `test_admin_login_returns_role_and_no_vehicle`: login `admin`/`9999` → 200, `role == "admin"`, `vehicle_id is None`, `expires_in == 43200`; token ถอดรหัสด้วย `main.JWT_SECRET` ได้ `role == "admin"` และไม่มี `vid`
  - `test_driver_login_returns_driver_role`: `driver`/`1234` → `role == "driver"`, `vehicle_id == "M-01"`
  - `test_register_cannot_create_admin_and_creates_driver_role`: สมัคร `Admin` → 409; สมัคร `new_driver` (รถ `Z-01` สาย `M`) → 200 แล้วบัญชีใน `main.read_data()["drivers"]` มี `role == "driver"` และสมัครได้แม้ในข้อมูลมี admin ที่ไม่มี `vehicle_id` (กันบั๊ก `None.lower()` ใน `vehicle_driver_exists`)
  - `test_admin_token_cannot_control_vehicles`: token admin → `POST /api/vehicles/M-01/location` และ `/status` ได้ 403
  - `test_token_without_role_claim_still_works_as_driver`: `jwt.encode({"sub": "driver-demo", "vid": "M-01", "exp": อนาคต}, main.JWT_SECRET, algorithm="HS256")` → `/location` 200
  - `test_require_admin`: เรียก `auth.require_admin` ตรง ๆ: `None` → HTTPException 401; token driver → 403; token admin → คืน `sub`; token หมดอายุ → 401
  - `test_admin_login_is_rate_limited_like_drivers`: PIN ผิด 5 ครั้งแล้วครั้งที่ 6 = 429
  - `test_ensure_seed_admin_adds_missing_admin_once`: `Storage(runtime, seed)` ที่ runtime ไม่มีบัญชี admin → `ensure_seed_admin()` เพิ่ม admin ตามที่อยู่ใน seed; เรียกซ้ำไม่เพิ่มซ้ำ; ถ้าใน runtime มี `admin` อยู่แล้ว (hash ต่างจาก seed) ไม่ถูกเขียนทับ
  - `test_admin_pin_env_replaces_hash_and_default_pin_warns`: (ก) ไม่ตั้ง `ADMIN_PIN` → `configure_admin_account()` แล้ว `caplog` มีคำเตือนที่มี `9999`; (ข) `monkeypatch.setenv("ADMIN_PIN", "246810")` → หลังเรียก login `admin`/`246810` ได้ 200 และ `admin`/`9999` ได้ 401 และไม่มีคำเตือน

- [ ] **Step 2: Run to verify they fail** — `.venv/Scripts/python.exe -m pytest backend/tests/test_roles.py -q` Expected: FAIL (ไม่มี `role`, `require_admin`, `ensure_seed_admin`)

- [ ] **Step 3: Implement.** สร้าง hash ด้วย `.venv/Scripts/python.exe -c "import bcrypt; print(bcrypt.hashpw(b'9999', bcrypt.gensalt()).decode())"` แล้วเพิ่มบัญชี `{"id": "admin-default", "username": "admin", "role": "admin", "vehicle_id": null, "pin_hash": <hash>, "status": "active"}` ใน `seed.json` (UTF-8, ไม่เปลี่ยนส่วนอื่น); แก้ `vehicle_driver_exists` ให้รองรับ `vehicle_id` เป็น `None`; login ใช้ `driver.get("role", "driver")`, คืน `vehicle_id` เป็น `driver.get("vehicle_id")`; สมัครต้องไม่รับ `role` จาก client (กำหนด `"role": "driver"` ฝั่งเซิร์ฟเวอร์); `ensure_seed_admin` ทำงานเฉพาะโหมด JSON และเมื่อมีไฟล์ seed (คัดลอกบัญชีที่ `role == "admin"` ที่ username ยังไม่มีใน runtime, เทียบแบบไม่สนตัวพิมพ์); `configure_admin_account()` เรียก `ensure_seed_admin()` แล้วถ้ามีตัวแปร `ADMIN_PIN` (ต้องเป็นตัวเลข 4–6 หลัก ไม่งั้น log error และข้าม) ตั้ง hash ใหม่ให้ `admin` มิฉะนั้นถ้า hash ของ `admin` ตรงกับ `9999` ให้ `logger.warning` ที่มีคำว่า `9999` และบอกให้ตั้ง `ADMIN_PIN`; ไม่ทำอะไรในโหมด Supabase; เพิ่ม `# ADMIN_PIN=` พร้อมคำอธิบายใน `backend/.env.example`

- [ ] **Step 4: Run to verify they pass** — `.venv/Scripts/python.exe -m pytest -q` Expected: ทั้งชุดผ่าน (45 เดิม + ใหม่) ไม่มี warning

- [ ] **Step 5: Commit** — `git add backend/auth.py backend/storage.py backend/main.py backend/data/seed.json backend/.env.example backend/tests/test_roles.py` แล้ว `git commit -m "Add account roles, admin seed account and admin token checks"`

---

### Task 2: Reports API (backend, JSON mode)

**Files:**
- Create: `backend/reports.py`, `backend/tests/test_reports.py`
- Modify: `backend/ratelimit.py`, `backend/storage.py`, `backend/main.py`, `backend/requirements.txt`, `.gitignore`, `backend/tests/conftest.py` (ล้าง `reports_by_ip.hits` ใน fixture `client`)

**Interfaces:**
- Consumes: `require_admin`, `Storage(data_file, seed_file=None, uploads_dir=None)` จาก Task 1; `Storage` ใน test สร้างจาก `tmp_path/"data.json"` ดังนั้นค่าเริ่มต้นของ `uploads_dir` ต้องเป็น `data_file.parent / "uploads"`
- Produces:
  - `reports.py`: `MAX_MESSAGE_CHARS = 2000`, `MAX_IMAGES = 3`, `MAX_IMAGE_BYTES = 5 * 1024 * 1024`, `IMAGE_CONTENT_TYPES = {"jpg": "image/jpeg", "png": "image/png", "webp": "image/webp"}`, `sniff_image_extension(data: bytes) -> str | None`, `device_label(user_agent: str) -> str` (`"iPhone"`, `"Android"`, `"คอมพิวเตอร์"`, `"ไม่ทราบ"`)
  - `ratelimit.reports_by_ip = AttemptLimiter(limit=5, window_seconds=600)` (import เข้า `main` ด้วยชื่อเดียวกัน)
  - `Storage.reports_supported` (property, จริงเมื่อไม่ใช่ Supabase), `add_report(report: dict, images: list[tuple[str, bytes]]) -> None`, `list_reports(status: str) -> list[dict]` (ใหม่ก่อน), `get_report(report_id: str) -> dict | None`, `close_report(report_id: str) -> dict | None`, `report_image(report_id: str, index: int) -> tuple[str, bytes] | None` คืน (extension, ไบต์)
  - `POST /api/reports` (multipart: `message` บังคับ, `route_id`, `page`, `images` 0–3) → 201 `{"id": str}`; 422 `กรุณากรอกรายละเอียดปัญหา` / `ข้อความยาวเกิน 2000 ตัวอักษร` / `แนบรูปได้ไม่เกิน 3 รูป` / `ไฟล์ที่แนบต้องเป็นรูป JPEG, PNG หรือ WebP`; 413 `รูปแต่ละรูปต้องไม่เกิน 5 MB`; 429 จาก `reports_by_ip` (บันทึกทุกครั้งที่มีการส่ง หลังตรวจ rate limit ก่อน); 503 ข้อความในหัวข้อ Global Constraints เมื่อ `storage.using_supabase`
  - admin เท่านั้น (`Depends(require_admin)`): `GET /api/reports?status=new|closed|all` (ค่าเริ่มต้น `all`) คืนลิสต์ของ `{id, created_at, message, status ("new"|"closed"), closed_at, route_id, page, device, images: [{"index": int}]}` ใหม่ก่อน; `POST /api/reports/{id}/close` → 200 คืนเรื่องที่ปิดแล้ว (ปิดซ้ำไม่เปลี่ยน `closed_at`), 404 `Report not found`; `GET /api/reports/{id}/images/{index}` คืนไบต์พร้อม `Content-Type` ที่ตรงกับชนิด, 404 ถ้าไม่มี

- [ ] **Step 1: Write the failing tests** ใน `test_reports.py` (ช่วย: `admin = {"Authorization": "Bearer " + main.create_access_token("admin-default", None, role="admin")}`, ไบต์รูปตัวอย่างขึ้นต้นด้วยซิกเนเจอร์จริง เช่น `b"\x89PNG\r\n\x1a\n" + b"0" * 32`):
  - `test_sniff_image_extension`: PNG/JPEG(`FF D8 FF`)/WebP(`RIFF....WEBP`) → `"png"/"jpg"/"webp"`; `b"hello"`, GIF (`GIF89a`), ไบต์ว่าง → `None`
  - `test_device_label`: UA Android → `"Android"`, UA iPhone → `"iPhone"`, UA Windows/Macintosh → `"คอมพิวเตอร์"`, ค่าว่าง → `"ไม่ทราบ"`
  - `test_public_can_submit_text_only`: ไม่มี token POST `data={"message": "รถ M-01 ไม่ขยับ"}` → 201 มี `id`; admin GET → 1 เรื่อง `status == "new"`, `message` ตรง, `images == []`
  - `test_submit_with_image_and_admin_downloads_it`: ส่ง PNG → admin GET รายการมี `images == [{"index": 0}]`; GET รูป → 200, `content-type == "image/png"`, ไบต์เท่าที่ส่ง
  - `test_context_fields_are_stored`: ส่ง `route_id="M"`, `page="/"`, header `User-Agent` Android → รายการมี `route_id == "M"`, `page == "/"`, `device == "Android"`
  - `test_blank_or_too_long_message_is_422`: `"   "` → 422 detail `กรุณากรอกรายละเอียดปัญหา`; `"ก" * 2001` → 422 `ข้อความยาวเกิน 2000 ตัวอักษร`; `"ก" * 2000` → 201
  - `test_image_limits`: 4 รูป → 422 `แนบรูปได้ไม่เกิน 3 รูป`; ไฟล์ข้อความชื่อ `a.png` ที่ประกาศ `image/png` → 422 `ไฟล์ที่แนบต้องเป็นรูป JPEG, PNG หรือ WebP`; PNG ขนาด `MAX_IMAGE_BYTES + 1` → 413; ไม่มีเรื่องใดถูกบันทึกจากการส่งที่ล้มเหลว (รายการว่าง)
  - `test_html_message_is_stored_verbatim`: `<script>alert(1)</script>` ถูกคืนเหมือนเดิมทุกตัวอักษร
  - `test_admin_endpoints_require_admin_role`: GET รายการ / POST close / GET รูป: ไม่มี token → 401, token driver (`main.create_access_token("driver-demo", "M-01")`) → 403, token admin → 200 (หรือ 404 ตามข้อมูล)
  - `test_close_report`: ปิดแล้ว `status == "closed"` มี `closed_at`; ปิดซ้ำ `closed_at` เท่าเดิม; `?status=new` ไม่มีแล้ว `?status=closed` มี; id ที่ไม่มี → 404; ดัชนีรูปที่ไม่มี → 404
  - `test_submit_is_rate_limited_per_ip`: ส่งสำเร็จ 5 ครั้ง ครั้งที่ 6 = 429 พร้อม `Retry-After`
  - `test_reports_unavailable_in_supabase_mode`: `monkeypatch.setattr(main.storage, "client", object())` → POST และ GET ได้ 503 พร้อมข้อความไทยตาม Global Constraints (GET ใช้ token admin)
  - `test_cors_preflight_allows_multipart_with_authorization`: OPTIONS `/api/reports` จาก `http://localhost:5173` ขอ `content-type,authorization` → 200

- [ ] **Step 2: Run to verify they fail** — `.venv/Scripts/python.exe -m pytest backend/tests/test_reports.py -q` Expected: FAIL (ไม่มี endpoint/โมดูล)

- [ ] **Step 3: Implement.** `pip install python-multipart` ใน `.venv` แล้วเพิ่ม `python-multipart>=0.0.9,<1` ใน `backend/requirements.txt`; เพิ่ม `backend/data/uploads/` ใน `.gitignore`; เก็บเรื่องใน `runtime.json["reports"]` (สร้างคีย์เมื่อยังไม่มี) ไฟล์รูปที่ `<uploads_dir>/<report_id>/<index>.<ext>` ชื่อสร้างฝั่งเซิร์ฟเวอร์ทั้งหมด id สร้างด้วย `uuid.uuid4().hex`; อ่านรูปด้วย `await file.read(MAX_IMAGE_BYTES + 1)` เพื่อไม่โหลดไฟล์ใหญ่เกินจำเป็น; `user_agent` ตัดที่ 200 ตัวอักษร; ฟิลด์ `images` ในรายการมาจากไฟล์ที่เก็บไว้ ไม่ส่งชื่อไฟล์ออกไป

- [ ] **Step 4: Run to verify they pass** — `.venv/Scripts/python.exe -m pytest -q` Expected: ทั้งชุดผ่าน ไม่มี warning

- [ ] **Step 5: Commit** — `git add backend/reports.py backend/ratelimit.py backend/storage.py backend/main.py backend/requirements.txt .gitignore backend/tests/conftest.py backend/tests/test_reports.py` แล้ว `git commit -m "Add problem report API with image uploads for admins"`

---

### Task 3: Session, `/login` page, role guards and redirects (frontend)

**Files:**
- Create: `frontend/src/lib/session.ts`, `frontend/src/hooks/useLogout.ts`, `frontend/src/components/RequireRole.tsx`, `frontend/src/pages/LoginPage.tsx`
- Modify: `frontend/src/App.tsx`, `frontend/src/pages/DriverPage.tsx`, `frontend/src/components/SimplePage.tsx`, `frontend/src/pages/UserPage.tsx` (topbar nav), `frontend/src/App.css` (เฉพาะที่จำเป็น)

**Interfaces:**
- Produces:
  - `session.ts`: `type Role = 'driver' | 'admin'`; `type Session = { token: string; role: Role; driverId: string; vehicleId: string | null; expiresAt: number }` (`expiresAt` = เวลา ms จาก `Date.now() + expires_in * 1000`); `loadSession(): Session | null` (ไม่มี/พัง/หมดอายุ → ล้างแล้วคืน `null`); `saveSession(session: Session): void`; `clearSession(): void`; `homePath(role: Role): '/driver' | '/admin'`; คีย์ `localStorage`: `songthaew.session`; ทุก `localStorage` ครอบ try/catch
  - `useLogout(): (notice?: string) => void` ล้าง session แล้ว `navigate('/login', { replace: true, state: { notice } })`
  - `RequireRole({ role, children })`: ไม่มี session หรือ role ไม่ตรง → `<Navigate to="/login" replace />`
  - routes: `/` สาธารณะ, `/login`, `/driver` (RequireRole driver), `/admin` (RequireRole admin)

- [ ] **Step 1: Implement.** `LoginPage` ย้าย UI แท็บ "เข้าสู่ระบบ" / "ลงทะเบียนครั้งแรก" และโค้ดส่งฟอร์มจาก `DriverPage` ทั้งหมด (ข้อความไทยและการจัดการ 429 คงเดิม) โดย: ช่อง username/PIN **ว่างเริ่มต้น** (ไม่เติม `driver`/`1234` ให้แล้ว); หลังล็อกอินสำเร็จ `saveSession` แล้ว `navigate(homePath(role), { replace: true })`; ถ้ามี session อยู่แล้วตอนเปิด `/login` ให้ `<Navigate>` ไปหน้าของ role; แสดง `location.state.notice` ถ้ามี (ข้อความ "เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่" เป็นสีข้อผิดพลาดเดิม); หัวข้อหน้า "เข้าสู่ระบบ" และหน้าห่อด้วย `SimplePage` `DriverPage` เหลือเฉพาะแผงควบคุมเดินรถ: token/vehicleId อ่านจาก `loadSession()`, ดึงสายรถของรถด้วย `getJson('/api/vehicles')` เหมือนเดิม, 401 (`endSession` เดิม) → `useLogout()('เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่')` และปุ่ม "ออกจากระบบ" เรียก `stopTrip()` แล้ว `useLogout()()`; `SimplePage` nav: "ผู้โดยสาร" + (มี session: ลิงก์ไป `homePath(role)` ชื่อ "คนขับ"/"หลังบ้าน" และปุ่ม "ออกจากระบบ" ที่มีสไตล์เดียวกับลิงก์ nav; ไม่มี: ลิงก์ "เข้าสู่ระบบ"); topbar ของ `UserPage` เปลี่ยนลิงก์ "คนขับ" กับ "หลังบ้าน" เป็นลิงก์เดียวตามกติกาเดียวกัน

- [ ] **Step 2: Verify build and lint** — `cd frontend && npm run build && npm run lint` Expected: build ผ่าน, lint มีคำเตือนเดิมข้อเดียว

- [ ] **Step 3: Verify in a browser** (backend 8002 โหมด JSON + frontend ชี้ 8002; ตรวจใน Chrome ของผู้ใช้หรือ browser pane): (ก) เปิด `/admin` ตอนยังไม่ล็อกอิน → ไป `/login`; (ข) ล็อกอิน `admin`/`9999` → ไป `/admin`; รีเฟรชแล้วยังอยู่; (ค) ออกจากระบบ → `/login`; ล็อกอิน `driver`/`1234` → ไป `/driver` และใช้งานเดิมได้ (กดเริ่ม/หยุด); driver เปิด `/admin` ตรง ๆ → ไป `/login`; (ง) แก้ `expiresAt` ใน `localStorage` ให้เป็นอดีตแล้วรีเฟรช → ไป `/login`; ทำให้ token เสียแล้วกดเริ่มงานบนหน้าคนขับ → ไป `/login` พร้อมข้อความหมดอายุ

- [ ] **Step 4: Commit** — `git add frontend/src` แล้ว `git commit -m "Add shared login page, session storage and role-based redirects"`

---

### Task 4: Passenger "แจ้งปัญหา" button and dialog (frontend)

**Files:**
- Create: `frontend/src/lib/reports.ts`, `frontend/src/components/ReportDialog.tsx`
- Modify: `frontend/src/pages/UserPage.tsx`, `frontend/src/App.css`

**Interfaces:**
- Consumes: `POST /api/reports` ของ Task 2
- Produces: `lib/reports.ts`: `class ReportError extends Error { status: number }` (`status` = HTTP status หรือ `0` เมื่อไม่มีเครือข่าย), `submitReport(input: { message: string; images: File[]; routeId: string | null; page: string }): Promise<void>` (ส่ง multipart, ข้อความ error ไทยจาก `detail` ของเซิร์ฟเวอร์, ไม่มีเครือข่าย → "ส่งเรื่องไม่สำเร็จ กรุณาลองใหม่"); `ReportDialog({ open, onClose, routeId }: { open: boolean; onClose: () => void; routeId: string | null })`

- [ ] **Step 1: Implement.** ปุ่มบน topbar ของ `UserPage` (ระหว่าง `connection` กับปุ่มตำแหน่ง) เป็นปุ่มมีข้อความ `⚑ แจ้งปัญหา` ทรง pill สีตาม design system (โทนแดงอ่อน `#ffe7e7`/`#b33a3a` ตามแบบที่ผู้ใช้เลือก) บนจอ ≤760px เหลือไอคอน `⚑` (ซ่อนข้อความ) ขนาดกดอย่างน้อย 42px พร้อม `aria-label="แจ้งปัญหา"`; กดแล้วเปิด `ReportDialog` (หน้าต่างซ้อนกลางจอ มือถือชิดล่างเต็มความกว้าง) โดยส่ง `routeId={selected}`; ฟอร์ม: textarea "รายละเอียดปัญหา" (บังคับ, `maxLength` 2000, ตัวนับ), ช่องเลือกรูป (`accept="image/jpeg,image/png,image/webp"`, `multiple`, ตรวจฝั่ง client ไม่เกิน 3 รูป/5 MB ต่อรูป พร้อมข้อความไทย, แสดงรูปย่อและปุ่มลบรูป), ปุ่ม "ส่งเรื่อง" ปิดใช้งานขณะส่งหรือเมื่อข้อความว่าง (กันส่งซ้ำ), `page` = `location.pathname`; สำเร็จ → เปลี่ยนเนื้อหาเป็นข้อความขอบคุณตาม Global Constraints พร้อมปุ่ม "ปิด"; ล้มเหลว → แสดง error ใต้ฟอร์มและเก็บข้อมูลที่กรอกไว้; `Esc` และปุ่ม "ยกเลิก" ปิดหน้าต่าง (ไม่ปิดระหว่างกำลังส่ง) โฟกัสไปที่ textarea ตอนเปิด; ถ้าเปิดแล้วปิดใหม่ฟอร์มรีเซ็ต

- [ ] **Step 2: Verify build and lint** — `cd frontend && npm run build && npm run lint` Expected: ผ่าน คำเตือนเดิมข้อเดียว

- [ ] **Step 3: Verify in a browser** (ไม่ล็อกอิน): ส่งข้อความล้วน → เห็นข้อความขอบคุณ; ส่งพร้อมรูป PNG → สำเร็จ; ข้อความว่างปุ่มกดไม่ได้; เลือกไฟล์ `.txt` หรือรูปที่ 4 → เห็นข้อความเตือน; ปิด backend 8002 แล้วส่ง → เห็น error และข้อมูลยังอยู่; หน้าจอแคบ (≤760px) ปุ่มเหลือไอคอนและฟอร์มใช้งานได้; ตรวจผ่าน API ว่าเรื่องที่ส่งมี `route_id` ตรงกับสายที่เลือกอยู่

- [ ] **Step 4: Commit** — `git add frontend/src` แล้ว `git commit -m "Add problem report button and dialog to the passenger page"`

---

### Task 5: Admin page with tabs and report list (frontend)

**Files:**
- Create: `frontend/src/components/ReportsPanel.tsx`
- Modify: `frontend/src/lib/reports.ts`, `frontend/src/pages/AdminPage.tsx`, `frontend/src/App.css`

**Interfaces:**
- Consumes: `loadSession`, `useLogout` (Task 3); `GET /api/reports`, `POST /api/reports/{id}/close`, `GET /api/reports/{id}/images/{index}` (Task 2)
- Produces: ใน `lib/reports.ts`: `type Report = { id: string; created_at: string; message: string; status: 'new' | 'closed'; closed_at: string | null; route_id: string | null; page: string | null; device: string; images: { index: number }[] }`; `fetchReports(token: string, status?: 'new' | 'closed' | 'all'): Promise<Report[]>`; `closeReport(token: string, id: string): Promise<Report>`; `fetchReportImage(token: string, id: string, index: number): Promise<string>` (คืน object URL); ทุกฟังก์ชันโยน `ReportError` (จาก Task 4) เมื่อ HTTP ไม่ใช่ 2xx; `ReportsPanel({ reports, routes, onClose }: ...)`

- [ ] **Step 1: Implement ตามแบบ A ที่ผู้ใช้เลือก**: `AdminPage` เพิ่มการ์ดสถิติใบที่ 3 "เรื่องใหม่รอตรวจ" (ตัวเลขสี `#b33a3a` พื้นอ่อน เมื่อมากกว่า 0), แผงเดียวมีแท็บ `สถานะรถ` (เนื้อหาเดิมทุกอย่าง) กับ `เรื่องที่ผู้ใช้แจ้ง` พร้อมป้ายตัวเลขสีแดงเมื่อมีเรื่องใหม่; ตัวกรอง pill `ใหม่ N` / `ปิดแล้ว N` / `ทั้งหมด N` (เริ่มที่ "ใหม่"); การ์ดต่อเรื่อง: ป้ายสถานะ (`ใหม่` ใช้คลาสสีแดงเดียวกับ `status-stopped`, `ปิดแล้ว` ใช้ `status-online`), เวลา (รูปแบบ `25 ต.ค. 23:41` ภาษาไทย), สายพร้อมจุดสีของสาย (หาจาก `routes`; ไม่มีสายแสดง "ไม่ระบุสาย"), อุปกรณ์ (`device`), ข้อความ (แสดงด้วย React text + `white-space: pre-wrap`; ห้ามใช้ HTML ดิบ), รูปย่อ 64px ที่โหลดด้วย `fetchReportImage` (ไม่มีรูปไม่แสดงช่อง), ปุ่ม "ดูรูปเต็ม" (เปิด object URL ในแท็บใหม่) และปุ่ม "ปิดเรื่อง" (เฉพาะเรื่องใหม่; กดแล้วอัปเดตรายการทันที); ดึงรายการเมื่อเปิดหน้าและทุก 30 วินาทีขณะหน้าเปิด; คืน object URL ด้วย `URL.revokeObjectURL` ตอน unmount; 401 → `useLogout()('เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่')`, 403/503 → แสดงข้อความในแผง (503: ข้อความ Supabase จากเซิร์ฟเวอร์); ไม่มีเรื่อง → ข้อความสถานะว่าง "ยังไม่มีเรื่องที่ผู้ใช้แจ้ง"; จอแคบ ≤600px การ์ดเรียงเต็มกว้าง

- [ ] **Step 2: Verify build and lint** — `cd frontend && npm run build && npm run lint` Expected: ผ่าน คำเตือนเดิมข้อเดียว

- [ ] **Step 3: Verify in a browser**: ส่งเรื่อง 3 เรื่องจากหน้าผู้โดยสาร (ข้อความธรรมดา, ข้อความ `<b>x</b><script>alert(1)</script>` ต้องเห็นเป็นตัวอักษรตรง ๆ ไม่ถูกตีความ, ข้อความพร้อมรูป PNG) → ล็อกอิน `admin`/`9999` → การ์ดสถิติและป้ายแท็บขึ้น 3; เห็นรูปย่อและ "ดูรูปเต็ม" เปิดรูปได้; ปิดเรื่อง 1 เรื่อง → ตัวเลขลดเป็น 2 และไปอยู่ในตัวกรอง "ปิดแล้ว"; แท็บ "สถานะรถ" ทำงานเหมือนเดิม; หน้าจอแคบดูได้ไม่ล้น

- [ ] **Step 4: Commit** — `git add frontend/src` แล้ว `git commit -m "Redesign the admin page with tabs and a list of user problem reports"`

---

### Task 6: Docs, final verification and Supabase follow-up notes

**Files:**
- Modify: `docs/02-architecture.md`, `docs/03-user-flows.md`, `docs/05-design-system.md`, `docs/07-roadmap.md`, `docs/08-development-guide.md`, `README.md`, `backend/.env.example`

**Interfaces:** Consumes: ทุก task ก่อนหน้า

- [ ] **Step 1: Update docs** (ภาษาไทย รูปแบบเดิม): `docs/02` เพิ่ม endpoint ใหม่ใน ตาราง (`/api/reports...`, role ใน `/api/auth/driver`) และโมดูล `reports.py` กับ session ฝั่ง frontend; `docs/03` เพิ่ม flow แจ้งปัญหาและ flow ล็อกอินตาม role; `docs/05` เพิ่มปุ่มแจ้งปัญหา ฟอร์ม และ admin แบบแท็บ; `docs/07` ใส่รายการงาน Supabase ที่เหลือ (ตาราง `reports`, คอลัมน์ `role` และให้ `drivers.vehicle_id` เป็นค่าว่างได้, bucket รูปแบบ private, สร้าง admin จาก `ADMIN_PIN`, SQL พร้อมวิธีรัน) กับความเสี่ยงที่รับรู้ (ไม่ตัด EXIF, ไม่มีนโยบายลบ, ไม่มีเพดานจำนวนเรื่อง, ยกเลิก token ฝั่งเซิร์ฟเวอร์ไม่ได้, admin ใช้ PIN 4–6 หลัก); `docs/08` เพิ่มบัญชี dev `admin`/`9999` (เฉพาะพัฒนา), `ADMIN_PIN`, และคำแนะนำ uvicorn `--proxy-headers --forwarded-allow-ips` เมื่ออยู่หลัง reverse proxy; `README.md` เพิ่ม endpoint ที่เพิ่มและวิธีเข้าสู่ระบบ

- [ ] **Step 2: Run the whole verification** — `.venv/Scripts/python.exe -m pytest -q` (ทั้งหมดผ่าน), `cd frontend && npm run build && npm run lint` (ผ่าน คำเตือนเดิมข้อเดียว), และตรวจลิงก์ในเอกสารที่แก้ว่าเป้าหมายมีอยู่; `git status` ไม่มี `backend/data/uploads/` หรือ `runtime.json` หรือ `frontend/.env.local` ค้างในรายการที่จะ commit

- [ ] **Step 3: Verify the Supabase-mode guard** โดย test อัตโนมัติ (`test_reports_unavailable_in_supabase_mode` ใน Task 2) ต้องอยู่ในชุดที่ผ่าน และบันทึกในเอกสารว่าไม่ได้ทดสอบกับ Supabase จริง

- [ ] **Step 4: Commit** — `git add docs README.md backend/.env.example` แล้ว `git commit -m "Document problem reports, role login and the remaining Supabase work"`

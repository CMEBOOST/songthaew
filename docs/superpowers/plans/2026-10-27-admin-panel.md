# Admin Panel (เฟส 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** คนสมัครคนขับใหม่ต้องรอ admin อนุมัติก่อนขับได้ และ admin มี admin panel (เมนูซ้าย, ภาพรวมใหม่, หน้าคนขับ) ที่ใช้ได้ทุกขนาดจอ

**Architecture:** เพิ่มสถานะบัญชี `pending` ใน `accounts` (Supabase) และอ็อบเจกต์คนขับ (JSON) พร้อมเมธอดจัดการบัญชีใน `Storage` ทั้งสองโหมด, endpoint ใต้ `/api/admin/` ใน `backend/main.py`, ตาราง/คีย์ `admin_log` สำหรับบันทึกการกระทำ ฝั่งหน้าเว็บแทนแท็บใน `AdminPage` ด้วยเมนูซ้ายและหน้าย่อย ตรรกะแจ้งเตือนและการเทียบสัปดาห์เป็นฟังก์ชันล้วนในเบราว์เซอร์

**Tech Stack:** FastAPI + pytest (backend, `.venv/Scripts/python.exe`), React 19 + TypeScript + Vite + Leaflet + vitest + oxlint, Supabase (service role) หรือไฟล์ JSON

**Spec:** `docs/superpowers/specs/2026-10-27-admin-panel-design.md` (ข้อ 1–19 ผูกมัดทุก task; ข้อความไทยและพฤติกรรมอ้างตามนั้น)

## Global Constraints

- คอมมิตไม่มีลายน้ำ: ห้าม `Co-authored-by`, ห้าม "Generated with", ห้ามเอ่ยถึง Claude/AI ข้อความคอมมิตภาษาอังกฤษแบบ `feat:`/`fix:`/`docs:`/`test:`
- ห้ามเปิดไฟล์ `backend/.env*`; ห้ามเริ่ม/หยุดเซิร์ฟเวอร์พอร์ต 8001/5173 ของผู้ใช้; ไม่แตะ `logo-songthaew.html`
- ไม่เพิ่ม dependency (ไม่ใช้ axios/TanStack Query; ใช้ `fetch` แบบ `lib/adminVisits.ts`); lint ยอมมีเฉพาะ 4 คำเตือนเดิม; ไม่ใช้ constructor parameter properties (`erasableSyntaxOnly`)
- รัน Python ด้วย `.venv/Scripts/python.exe -m pytest backend -q`; frontend `npm test`, `npm run build`, `npm run lint` ในโฟลเดอร์ `frontend/`
- รักษาแนวปลายบรรทัดของไฟล์เดิม (CRLF/LF); ใน bash heredoc ห้ามใช้ `\\x00`
- ทั้งสองโหมดจัดเก็บ (JSON และ Supabase ผ่าน `tests/fake_supabase.py`) ต้องให้ผลเหมือนกัน
- ข้อความไทย: ประโยคสั้น ไม่ใช้ "กรุณา" ไม่ใช้ "สำเร็จ"; ไม่มีตัวเลขที่ระบบวัดไม่ได้
- สถานะบัญชีที่ใช้เก็บ: `pending`, `active`, `inactive` ("ระงับ" ในหน้าเว็บ = `inactive`)
- ทุก endpoint ใหม่ใต้ `/api/admin/` ใช้ `Depends(require_admin)`; ห้ามส่ง `pin_hash` ออก API
- Migration ใหม่ (`004_admin_panel.sql`) ห้ามรันกับฐานข้อมูลจริงโดย subagent
- Responsive ตามหัวข้อ "Responsive" ในสเปกทุกหน้าของ admin

## Review Focus

1. บัญชีที่ถูกระงับ/เปลี่ยนรถ โทเคนเดิมต้องใช้ไม่ได้ทันที (ล้างแคช 30 วินาทีรายบัญชี) — ทดสอบใน Task 3
2. PIN ผิดกับบัญชี `pending`/`inactive` ต้องได้ 401 เหมือนบัญชีที่ไม่มีอยู่ (ไม่เผยว่าชื่อมีอยู่) และ 403 หลัง PIN ถูกต้องไม่นับเป็นความล้มเหลว rate limit — Task 2
3. อนุมัติ/ระงับซ้ำหรือผิดลำดับต้องได้ 409 โดยสถานะไม่เปลี่ยนและไม่เขียน `admin_log` ซ้ำ — Task 3
4. ปฏิเสธต้องคืนรถให้สมัครใหม่ได้; รถที่มีประวัติหรือไม่ได้สร้างตอนสมัครต้องไม่ถูกลบ — Task 1/3
5. admin ใช้เมนูกับบัญชี admin ไม่ได้ (ระงับตัวเองไม่ได้) — Task 3
6. จอ 320px: ไม่มีเลื่อนแนวนอน ปุ่ม/แถวกดได้สูง ≥40px — Task 6/7/8 และตรวจด้วยเบราว์เซอร์ตอนท้าย

---

### Task 1: Migration 004 และเมธอดจัดการบัญชีใน Storage

**Files:**
- Create: `backend/migrations/004_admin_panel.sql`
- Modify: `backend/migrations/README.md` (ขั้นที่ 6), `backend/storage.py`, `backend/tests/fake_supabase.py` (ถ้าต้องรองรับตัวกรอง/คอลัมน์ใหม่)
- Test: `backend/tests/test_account_management.py`

**Interfaces:**
- Produces (เมธอดของ `Storage` ทั้งสองโหมด; `account_id` เป็นสตริง):
  - `list_driver_accounts(self, status: str | None = None) -> list[dict]` เฉพาะ `role=driver` เรียงใหม่สุดก่อน; แต่ละรายการ `{"id","username","status","status_note","vehicle_id","route_id","created_at","last_login_at"}` (JSON: `created_at`/`last_login_at` เป็น `None`)
  - `get_account(self, account_id: str) -> dict | None` → `{"id","username","role","status","status_note","vehicle_id","created_vehicle"}`
  - `set_account_status(self, account_id: str, status: str, note: str | None = None) -> None` (ตั้ง `status_changed_at`; `note` ล้างเมื่อสถานะไม่ใช่ `inactive`)
  - `reject_pending_account(self, account_id: str) -> dict` ลบบัญชี `pending` และปล่อยรถ → `{"username","vehicle_id","vehicle_deleted": bool}`; ลบรถเฉพาะเมื่อ `created_vehicle` จริงและไม่มี trip/พิกัด; ถ้าบัญชีไม่ใช่ `pending` ยก `StorageConflict("status")`
  - `assign_vehicle(self, account_id: str, vehicle_id: str) -> str` คืนรหัสรถตามตัวสะกดจริง; ยก `LookupError` ถ้าไม่มีรถ, `StorageConflict("vehicle")` ถ้ามีเจ้าของอื่น; ย้ายแล้วรถเดิมของบัญชีว่างลง
  - `append_admin_log(self, admin_id: str, action: str, target: str, detail: dict | None = None) -> None`
  - `list_admin_log(self, limit: int) -> list[dict]` ใหม่สุดก่อน `{"at","admin","action","target","detail"}` (`admin` = ชื่อผู้ใช้ ถ้าหาไม่เจอใช้ id)
  - `purge_old_admin_log(self, before_iso: str) -> int`
- `create_driver_account` รับ `driver["status"]` และ `driver["created_vehicle"]` (bool) และบันทึกลงฐานข้อมูล/JSON โดยตรง (Supabase ห้ามพึ่งค่าเริ่มต้นของคอลัมน์ `status`)

- [ ] **Step 1: เขียนเทสต์ที่ล้มเหลว** ใน `test_account_management.py` ใช้ fixture สองโหมด (JSON `Storage(tmp_path/...)` และ `Storage(..., client=FakeSupabase(...))` แบบเดียวกับ `test_supabase_storage.py`): `test_list_driver_accounts_filters_by_status_and_hides_admins`, `test_set_account_status_records_note_and_clears_it_on_reactivate`, `test_reject_pending_deletes_account_and_created_vehicle`, `test_reject_keeps_vehicle_with_history_or_not_created_by_registration`, `test_reject_refuses_non_pending` (`StorageConflict("status")`), `test_assign_vehicle_moves_ownership_and_frees_old_vehicle`, `test_assign_vehicle_conflicts_and_missing`, `test_admin_log_round_trip_newest_first_and_purge`, `test_create_driver_account_stores_pending_and_created_vehicle_flag`
- [ ] **Step 2: รันให้เห็นว่าล้มเหลว** `.venv/Scripts/python.exe -m pytest backend/tests/test_account_management.py -q` → FAIL (เมธอดไม่มี)
- [ ] **Step 3: เขียน `004_admin_panel.sql`** ทำซ้ำได้ (`drop constraint if exists` ตามชื่อจริงใน `001_schema.sql`, แล้วสร้าง check ใหม่ให้ยอม 3 สถานะ; `alter table accounts add column if not exists status_note text, status_changed_at timestamptz, created_vehicle boolean not null default false`; `create table if not exists admin_log(id uuid primary key default gen_random_uuid(), at timestamptz not null default now(), admin_id text, action text not null, target text not null, detail jsonb)`; index `admin_log(at desc)`; RLS เปิดไม่มี policy; `revoke all ... from anon, authenticated`) เพิ่มขั้นที่ 6 ใน README
- [ ] **Step 4: เขียนเมธอดใน `storage.py`** ตามสัญญาข้างบน JSON เก็บฟิลด์ในอ็อบเจกต์คนขับและคีย์ `admin_log` ใน runtime.json (ใช้ `_file_lock` อ่าน-แก้-เขียนเดียวกับเมธอดเดิม; ตัดรายการเกิน 1000 รายการ) Supabase ใช้ตาราง `admin_log`, `accounts`, `vehicles` ปรับ `fake_supabase.py` ให้รองรับสิ่งที่ใช้
- [ ] **Step 5: รันเทสต์ทั้งชุด** `.venv/Scripts/python.exe -m pytest backend -q` → ผ่านทั้งหมด (313 เดิม + ใหม่)
- [ ] **Step 6: Commit** `feat: add account management methods and the admin log table`

### Task 2: สมัครเป็น pending, เข้าสู่ระบบ 403, ล้างแคชรายบัญชี

**Files:**
- Modify: `backend/main.py` (register_driver, driver_login), `backend/auth.py`, `backend/tests/` ที่ขัดกับพฤติกรรมใหม่
- Test: `backend/tests/test_driver_approval_flow.py`

**Interfaces:**
- Consumes: `create_driver_account` (Task 1), `Storage.find_driver`
- Produces: `auth.invalidate_account(account_id: str) -> None` (ลบเฉพาะบัญชีนั้นออกจาก `_account_cache`); `POST /api/auth/driver/register` ตอบ `{"driver_id","vehicle_id","route_id","status":"pending"}`; `POST /api/auth/driver` ตอบ 403 เป็น JSON `{"detail": ..., "code": ...}` หลัง PIN ถูกต้อง: `pending` → detail `"บัญชีรอการอนุมัติจากผู้ดูแล"`, code `account_pending`; `inactive` → detail `"บัญชีถูกระงับ: <เหตุผล>"` (หรือ `"บัญชีถูกระงับ"` ถ้าไม่มีเหตุผล), code `account_suspended` (ส่งด้วย `JSONResponse` ไม่ใช่ `HTTPException` เพราะต้องมีคีย์ `code`)

- [ ] **Step 1: เขียนเทสต์ที่ล้มเหลว** (ทั้งโหมด JSON ผ่าน fixture `client` และ Supabase-fake): `test_register_creates_pending_account_and_claims_vehicle`, `test_pending_login_with_right_pin_is_403_with_message_and_code`, `test_pending_login_with_wrong_pin_is_401_like_unknown_user`, `test_suspended_login_shows_reason_and_code`, `test_403_for_pending_does_not_count_as_a_failed_login` (ล็อกอินซ้ำเกิน 5 ครั้งด้วย PIN ถูกต้องไม่โดน 429), `test_pending_account_token_is_refused` (สร้างโทเคนแล้วตั้ง `pending` → 401 จาก `/api/vehicles/.../status`), `test_invalidate_account_drops_only_that_entry`; ปรับเทสต์เดิมที่คาดว่าสมัครแล้ว `active`/`inactive` login เป็น 401
- [ ] **Step 2: รันให้ล้มเหลว** `.venv/Scripts/python.exe -m pytest backend/tests/test_driver_approval_flow.py -q`
- [ ] **Step 3: แก้ `register_driver`** ตั้ง `"status": "pending"` และ `"created_vehicle": new_vehicle is not None`; ตอบ `status` เพิ่ม
- [ ] **Step 4: แก้ `driver_login`** ตรวจ PIN โดยไม่สนสถานะก่อน (PIN ผิด/ไม่พบ → 401 และนับ limiter เหมือนเดิม) แล้วค่อยตอบ 403 ตามสถานะ โดยไม่บันทึกความล้มเหลวและเรียก `reset` ตามเดิมเมื่อ PIN ถูก
- [ ] **Step 5: เพิ่ม `invalidate_account`** ใน `backend/auth.py`
- [ ] **Step 6: รันชุดเต็ม** → ผ่าน
- [ ] **Step 7: Commit** `feat: new driver registrations wait for admin approval`

### Task 3: Endpoint จัดการคนขับของ admin

**Files:**
- Modify: `backend/main.py`, `backend/schemas.py`
- Create: `backend/admin_accounts.py` (ตารางลำดับสถานะและรายการเหตุผล — ฟังก์ชันล้วน)
- Test: `backend/tests/test_admin_drivers_api.py`

**Interfaces:**
- Consumes: เมธอด Storage (Task 1), `auth.invalidate_account` (Task 2), ตัวกวาดแบบ `sweep_expired_vehicles` สำหรับ `set_vehicle_status`/`stop_vehicle_trips`/`manager.broadcast`
- Produces (ทุกอันต้อง admin; 401/403 ตามปกติ; ไม่พบหรือไม่ใช่ role driver → 404 `"ไม่พบบัญชีคนขับ"`):
  - `GET /api/admin/drivers?status=pending|active|inactive` → `list[dict]` รูปทรงเดียวกับ `list_driver_accounts`
  - `POST /api/admin/drivers/{id}/approve` (จาก `pending`), `/reactivate` (จาก `inactive`), `/suspend` body `SuspendRequest{reason: str(1..200)}` (จาก `active`), `/vehicle` body `VehicleAssign{vehicle_id}`, `/pin` body `PinReset{pin: ^[0-9]{4,6}$}` → คืนอ็อบเจกต์คนขับล่าสุด
  - `POST /api/admin/drivers/{id}/reject` (จาก `pending`) → `{"username","vehicle_id","vehicle_deleted"}`
  - ผิดลำดับสถานะ → 409 detail `"บัญชีนี้อยู่ในสถานะ <สถานะ> ทำรายการนี้ไม่ได้"`; รถมีเจ้าของ → 409; ไม่พบรถ → 404 `"ไม่พบรถ"`
  - `admin_accounts.TRANSITIONS: dict[str, tuple[str, str]]` เช่น `{"approve": ("pending", "active"), "suspend": ("active", "inactive"), "reactivate": ("inactive", "active")}`; `admin_accounts.SUSPEND_REASONS` (ข้อ 15 ของสเปก)
  - log action strings: `driver.approve`, `driver.reject`, `driver.suspend`, `driver.reactivate`, `driver.vehicle`, `driver.pin`

- [ ] **Step 1: เขียนเทสต์ที่ล้มเหลว** (JSON และ Supabase-fake): สิทธิ์ (ไม่มี token 401, driver token 403) ทุก endpoint; `test_approve_pending_activates_and_logs`; `test_actions_out_of_order_return_409_without_log` (approve ซ้ำ, suspend คน pending, reactivate คน active); `test_suspend_takes_effect_immediately` (โทเคนที่แคชไว้แล้วถูก 401 ทันที); `test_suspend_stops_running_trip_sets_vehicle_offline_and_broadcasts`; `test_reject_frees_vehicle_for_new_registration`; `test_admin_cannot_target_admin_account` (404); `test_change_vehicle_conflict_missing_and_old_token_rejected` (โทเคนเก่า 403); `test_reset_pin_validates_and_allows_new_pin_login`; `test_response_never_contains_pin_hash`; `test_every_action_writes_one_log_row_with_target_username`
- [ ] **Step 2: รันให้ล้มเหลว**
- [ ] **Step 3: เขียน `admin_accounts.py` และ schemas** แล้วเพิ่ม endpoint ใน `main.py` (เรียก `invalidate_account` ทุกครั้งที่เปลี่ยนสถานะ/รถ; เขียนบันทึกด้วย `append_admin_log` ใน try/except ที่ล็อกคำเตือนเมื่อล้มเหลว; ทำงานหนักผ่าน `asyncio.to_thread` แบบ `admin_visits`)
- [ ] **Step 4: รันชุดเต็ม** → ผ่าน
- [ ] **Step 5: Commit** `feat: add admin endpoints to approve, suspend and manage drivers`

### Task 4: API กิจกรรมล่าสุดและ retention ของ admin_log

**Files:** Modify: `backend/main.py` · Test: `backend/tests/test_admin_log_api.py` และ `backend/tests/test_retention.py`

**Interfaces:**
- Consumes: `list_admin_log`, `purge_old_admin_log` (Task 1)
- Produces: `GET /api/admin/log?limit=20` (1–50, ค่าอื่นแก้เป็นขอบ) → `list[{"at","admin","action","target","detail"}]`; `admin_log_retention_days() -> int` (`ADMIN_LOG_RETENTION_DAYS` ค่าเริ่มต้น 365, 0 ปิด); `run_retention` คืนคีย์เพิ่ม `"admin_log"`

- [ ] **Step 1: เทสต์ที่ล้มเหลว**: สิทธิ์ 401/403; `test_log_lists_newest_first_and_clamps_limit`; `test_run_retention_purges_old_admin_log`; ปรับ `test_retention.py` เดิมให้คาดคีย์ใหม่ (ค่าเริ่มต้นไม่ลบของใหม่)
- [ ] **Step 2: ล้มเหลว → Step 3: ทำ endpoint และ retention (แบบเดียวกับ `visit_retention_days`) → Step 4: ชุดเต็มผ่าน**
- [ ] **Step 5: Commit** `feat: show the admin activity log and clean it up`

### Task 5: ไลบรารีฝั่งหน้าเว็บ (API client และตรรกะล้วน)

**Files:** Create: `frontend/src/lib/adminDrivers.ts`, `frontend/src/lib/adminOverview.ts` · Test: `adminDrivers.test.ts`, `adminOverview.test.ts` (vitest, stub `fetch` ด้วย `vi.stubGlobal` ตามแบบ `adminVisits.test.ts`)

**Interfaces:**
- Produces ใน `adminDrivers.ts`: `type DriverStatus = 'pending' | 'active' | 'inactive'`; `type DriverAccount = { id: string; username: string; status: DriverStatus; status_note: string | null; vehicle_id: string | null; route_id: string | null; created_at: string | null; last_login_at: string | null }`; `class AdminError extends Error { status: number }` (0 = เครือข่ายล้ม); `fetchDrivers(token, status?)`, `approveDriver(token, id)`, `rejectDriver(token, id)`, `suspendDriver(token, id, reason)`, `reactivateDriver(token, id)`, `changeDriverVehicle(token, id, vehicleId)`, `resetDriverPin(token, id, pin)`, `fetchAdminLog(token, limit)`; `type ActivityEntry = { at: string; admin: string; action: string; target: string; detail: Record<string, unknown> | null }`; `describeActivity(entry): string` (เช่น `admin อนุมัติ driver_m02`, `admin ระงับ x`, `admin ปฏิเสธคำขอของ x`, `admin เปลี่ยนรถของ x เป็น M-02`, `admin ตั้ง PIN ใหม่ให้ x`, `admin เปิดใช้งาน x อีกครั้ง`; action ไม่รู้จักใช้ `admin ทำรายการ <action>`); `SUSPEND_REASONS: string[]` (ตรงสเปกข้อ 15)
- Produces ใน `adminOverview.ts`: `type AdminPageKey = 'home' | 'live' | 'drivers' | 'vehicles' | 'routes' | 'reports'`; `type Alert = { id: string; severity: 'high' | 'medium' | 'low'; title: string; detail: string; action: { label: string; page: AdminPageKey; vehicleId?: string } }`; `buildAlerts(input: { vehicles: Vehicle[]; pendingCount: number; newReportCount: number; now?: number }): Alert[]` (รถ `status==='running'` และ `connection_state==='stale'` → high "รถ X ไม่ส่งพิกัดมา N วินาที/นาที" ปุ่ม "ดูบนแผนที่"; pending>0 → medium "คนขับรออนุมัติ N คน" ปุ่ม "ตรวจสอบ" → drivers; เรื่องใหม่>0 → medium "เรื่องที่ผู้ใช้แจ้งใหม่ N เรื่อง" ปุ่ม "เริ่มตรวจ" → reports; เรียง high ก่อน); `visitTrend(daily: VisitDay[]): { last7: number; previous7: number; percent: number | null }` (ผลรวม `visitors` รายวัน; `percent` เป็น null เมื่อ previous7 = 0)

- [ ] **Step 1: เทสต์ที่ล้มเหลว**: ต่อ endpoint ตรวจ URL, method, header `Authorization`, body JSON, แปลง 401/409/เครือข่ายล้มเป็น `AdminError` ที่ status ถูก; `describeActivity` ทุก action + unknown; `buildAlerts` (ว่าง, เรียงลำดับ, ข้อความวินาที/นาที, ไม่ใช้รถ offline/online); `visitTrend` (ข้อมูล 14 วัน, น้อยกว่า 14 วัน, previous7=0)
- [ ] **Step 2: ล้มเหลว → Step 3: เขียนโค้ด → Step 4: `npm test` ผ่าน, `npm run lint` เหลือ 4 คำเตือนเดิม**
- [ ] **Step 5: Commit** `feat: add admin client and overview helpers`

### Task 6: โครง admin panel, เมนูซ้าย และ responsive

**Files:**
- Create: `frontend/src/components/admin/AdminShell.tsx`, `frontend/src/components/admin/ReadOnlyLists.tsx`
- Modify: `frontend/src/pages/AdminPage.tsx`, `frontend/src/App.css`
- `VisitsPanel.tsx` ยังไม่ลบ (ไม่ถูกใช้ชั่วคราวจนกว่า Task 8 จะแทนที่และลบ)
- Test: ฟังก์ชันล้วนที่แยกออกมาเทสต์ใน `adminOverview.test.ts`; การจัดวางตรวจด้วยเบราว์เซอร์ตอนท้ายแผน

**Interfaces:**
- Consumes: `AdminPageKey` (Task 5), `useLogout`, `useTransitData`, `ReportsPanel`, `loadSession`
- Produces: `<AdminShell page={AdminPageKey} onNavigate={(p: AdminPageKey) => void} badges={{ drivers: number; reports: number }} onLogout={() => void}>{children}</AdminShell>` (เมนู: ภาพรวม, สถานะรถ, คนขับ, รถ, สาย, เรื่องที่แจ้ง, ออกจากระบบ; `aria-current="page"` ที่หน้าปัจจุบัน; ป้ายตัวเลขเมื่อ >0); `AdminPage` ถือ state `page`, ดึง `fetchDrivers(token,'pending')` นับ pending ทุก 30 วินาที (401 → `logout(EXPIRED)` แบบเดิม), เรนเดอร์หน้าย่อย: `live` = รายการสถานะรถเดิม, `reports` = `ReportsPanel` เดิม, `vehicles`/`routes` = `ReadOnlyLists` อ่านอย่างเดียว (รหัสรถ/สาย/ทิศ/คนขับ; สาย/สี/ต้นทาง→ปลายทาง/จำนวนรถ), `drivers`/`home` = placeholder ที่ Task 7/8 แทน
- CSS (ต่อท้าย `App.css` คำนำหน้า `ad-`): >900px เมนูซ้าย 160px; 561–900px เมนูแคบ (ไอคอน+ข้อความย่อ); ≤560px แถบบนเลื่อนแนวนอน; ไม่มีเลื่อนหน้าแนวนอนที่ 320px; แถวและปุ่มกดได้สูง ≥40px

- [ ] **Step 1: เขียนเทสต์ล้วนสำหรับสิ่งที่ทดสอบได้** (เช่นฟังก์ชันสรุปป้าย ถ้าแยกออกมา) และ **Step 2:** สร้าง `AdminShell`/`ReadOnlyLists`/แก้ `AdminPage` พฤติกรรม 401 และการโหลดเรื่องที่แจ้งต้องคงเดิม
- [ ] **Step 3: `npm test`, `npm run build`, `npm run lint` ผ่าน**
- [ ] **Step 4: Commit** `feat: add the admin panel shell with a side menu`

### Task 7: หน้าคนขับ

**Files:** Create: `frontend/src/components/admin/DriversPanel.tsx` · Modify: `AdminPage.tsx` (ต่อหน้า), `App.css`

**Interfaces:**
- Consumes: ฟังก์ชันใน `adminDrivers.ts`, `Vehicle[]`/`Route[]` จาก `useTransitData`
- Produces: `<DriversPanel token={string} vehicles={Vehicle[]} routes={Route[]} onUnauthorized={() => void} onChanged={() => void} />` — ตัวกรอง "ทั้งหมด/รออนุมัติ/ใช้งานอยู่/ระงับ" พร้อมจำนวน; รายการ (ชื่อ, บรรทัดรอง, ป้ายสถานะ, รถ) ซ้าย + การ์ดรายละเอียดขวา; ปุ่มตามสถานะ (ข้อ 9 สเปก): pending = อนุมัติ / ปฏิเสธ / เปลี่ยนรถ; active = เปลี่ยนรถ / ตั้ง PIN ใหม่ / ระงับ; inactive = เปิดใช้อีกครั้ง; ระงับมีขั้นยืนยันในหน้า (เลือกเหตุผลจาก `SUSPEND_REASONS` + ข้อความอื่นๆ ≤200 ตัวอักษร), เปลี่ยนรถเลือกจากรถที่ว่าง, ตั้ง PIN ใหม่ใช้ช่องกรอก 4–6 หลัก, toast ข้อความตามสเปก, 409 แสดงข้อความและโหลดรายการใหม่, 401 → `onUnauthorized`; ≤700px การ์ดรายละเอียดขึ้นใต้รายการและเลื่อนหน้าไปหาเมื่อเลือกแถว; ปุ่มเต็มความกว้างบนจอแคบ

- [ ] **Step 1: ตรรกะที่ทดสอบได้ (การเลือกปุ่มตามสถานะ, การนับตัวกรอง, การรวมเหตุผลระงับ) แยกเป็นฟังก์ชันใน `adminDrivers.ts` พร้อมเทสต์ vitest** แล้ว **Step 2:** สร้าง component ใช้ฟังก์ชันนั้น; ไม่มี `position: fixed` สำหรับขั้นยืนยัน
- [ ] **Step 3: `npm test`, `npm run build`, `npm run lint` ผ่าน**
- [ ] **Step 4: Commit** `feat: add the driver management page`

### Task 8: หน้าภาพรวม

**Files:** Create: `frontend/src/components/admin/OverviewPanel.tsx`, `frontend/src/components/admin/MiniMap.tsx`, `frontend/src/components/admin/OverviewVisits.tsx` · Modify: `AdminPage.tsx`, `App.css` · Delete: `frontend/src/components/VisitsPanel.tsx` และกฎ `.vp-*` ใน `App.css` (ถ้าไม่มีที่อื่นใช้)

**Interfaces:**
- Consumes: `buildAlerts`, `visitTrend` (Task 5), `fetchVisitSummary`/`barHeights` (`adminVisits.ts`), `fetchAdminLog`/`describeActivity`, `useRouteGeometries`/`map.tsx` ที่มี
- Produces: `<OverviewPanel token vehicles routes pendingCount newReportCount onNavigate={(page: AdminPageKey, vehicleId?: string) => void} onUnauthorized />` ประกอบ: หัว + ป้ายระบบ ("ระบบปกติ" เหลืองเมื่อมี alert high); ตัวเลขหลัก 4 ช่อง; "ต้องทำตอนนี้" (ปุ่มพาไปหน้าที่เกี่ยวข้อง; ว่าง = "ไม่มีงานค้าง ทุกอย่างเรียบร้อย"); แผนที่สดย่อ Leaflet สูง 220px บนมือถือ (เลือกรถดูรายละเอียดใต้แผนที่, ถูกเลือกจาก alert ได้, ใช้สองนิ้วเลื่อน); รายสาย; ผู้เข้าชม (วันนี้, สลับ 7/14 วัน, กราฟ 14 แท่งไม่ล้นที่ 320px พร้อมข้อความสรุปสำหรับโปรแกรมอ่านหน้าจอ, % เทียบสัปดาห์ก่อนจาก `visitTrend` กำกับว่าเป็นผลรวมรายวัน, ข้อความ "ตัวเลขเป็นค่าประมาณ" เดิม); กิจกรรมล่าสุด 10 รายการ; โหลดซ้ำทุก 60 วินาที; ความล้มเหลวของส่วนใดไม่ทำให้ส่วนอื่นพัง; 401 → `onUnauthorized`

- [ ] **Step 1: เทสต์ฟังก์ชันล้วนที่เพิ่ม (เช่นสรุปรายสาย `routeSummary(routes, vehicles)`) ใน `adminOverview.test.ts`** → ล้มเหลว → **Step 2:** สร้าง component
- [ ] **Step 3: `npm test`, `npm run build`, `npm run lint` ผ่าน**
- [ ] **Step 4: Commit** `feat: redesign the admin overview with alerts, a live map and visitors`

### Task 9: หน้ารออนุมัติของคนขับและข้อความ login

**Files:**
- Create: `frontend/src/lib/loginOutcome.ts`, `frontend/src/components/WaitingApproval.tsx`
- Modify: `frontend/src/pages/LoginPage.tsx`, `frontend/src/App.css`
- Test: `frontend/src/lib/loginOutcome.test.ts`

**Interfaces:**
- Produces ใน `loginOutcome.ts`: `type LoginOutcome = { kind: 'ok'; result: LoginResult } | { kind: 'pending' } | { kind: 'suspended'; message: string } | { kind: 'invalid' } | { kind: 'limited'; message: string } | { kind: 'error' }`; `LoginResult = { access_token: string; driver_id: string; vehicle_id: string | null; role: string; expires_in: number }`; `attemptLogin(username: string, pin: string): Promise<LoginOutcome>` (ใช้ `fetch` ไป `/api/auth/driver`; 200 → ok; 403 + `code==='account_pending'` → pending; 403 + `code==='account_suspended'` → suspended พร้อม `detail`; 401 → invalid; 429 → limited พร้อม `detail`; เครือข่ายล้ม/อื่นๆ → error); `nextAfterPoll(outcome: LoginOutcome): 'stay' | 'enter' | 'leave'` (`pending`/`limited`/`error` → stay, `ok` → enter, `invalid`/`suspended` → leave)
- `WaitingApproval` props: `{ username: string; vehicleLabel: string; routeLabel: string; pin: string; onApproved: (result: LoginResult) => void; onLeave: (message: string) => void; onBack: () => void }`; ใช้ `attemptLogin` ทุก 30 วินาที (หยุดเมื่อ `document.hidden` และเมื่อ unmount; ตรวจทันทีเมื่อแท็บกลับมาแสดงหรือกดปุ่ม; กันเรียกซ้อน) ข้อความตามหัวข้อ "หน้ารออนุมัติ" ในสเปก; `onLeave` รับข้อความ: invalid → `"ไม่พบบัญชีนี้ อาจถูกปฏิเสธ ติดต่อผู้ดูแล"`, suspended → `message`
- `LoginPage`: หลังสมัครสำเร็จ (ตอบ 201/200 พร้อม `status: 'pending'`) แสดง `WaitingApproval` ทันที โดยเก็บ username/PIN ใน state ของหน้าเท่านั้น; login ที่ได้ `pending` แสดง `WaitingApproval` เช่นกัน; `suspended`/`invalid`/`limited` แสดงเป็นข้อความแดงใต้ช่องเหมือนเดิม; ล้างค่า PIN จาก state เมื่อออกจากหน้ารอ

- [ ] **Step 1: เทสต์ที่ล้มเหลว** (`vi.stubGlobal('fetch', ...)`): `attemptLogin` ทุกสาขา (200, 403 pending, 403 suspended พร้อม/ไม่มีเหตุผลใน detail, 401, 429, fetch ล้ม, 403 ที่ไม่มี code → error); `nextAfterPoll` ทุก kind
- [ ] **Step 2: ล้มเหลว → Step 3:** เขียน `loginOutcome.ts`, `WaitingApproval.tsx`, แก้ `LoginPage` (ดึงโค้ดล็อกอิน/สมัครเดิมให้ใช้ `attemptLogin`; ข้อความ login ผิดเดิม `Login ไม่สำเร็จ กรุณาตรวจสอบ Username และ PIN` คงไว้สำหรับ invalid/error)
- [ ] **Step 4: ตรวจ** `npm test`, `npm run build`, `npm run lint` ผ่าน
- [ ] **Step 5: Commit** `feat: show a waiting screen to drivers pending approval`

### Task 10: เอกสาร

**Files:** Modify: `docs/07-roadmap.md`, `docs/08-development-guide.md`, `docs/09-devlog.md` (รายการถัดไป ลงวันที่ 27 ตุลาคม 2026)

- [ ] **Step 1: เขียนเอกสาร:** devlog (การตัดสินใจของสเปกข้อ 1–19, หน้าเดียวสำหรับคนขับที่รออนุมัติ และเหตุผลที่ไม่ทำหน้าอื่น, สิ่งที่ได้เรียนรู้), dev guide (สถานะบัญชี, `ADMIN_LOG_RETENTION_DAYS`, ต้องรัน `004_admin_panel.sql` ใน Supabase ก่อนใช้, หน้า admin ใหม่, คนขับรอที่หน้ารออนุมัติและการตรวจซ้ำทุก 30 วินาที), roadmap (ข้อจำกัด: ไม่มีแจ้งเตือน admin, คนค้าง pending ถือรหัสรถ, สมัครรัวยึดรหัสรถได้ทางทฤษฎี, แคช 30 วินาทีเมื่อรันหลายโปรเซส, PIN ใหม่ไม่เพิกถอนโทเคนเก่า, หน้ารอเก็บ PIN ในหน่วยความจำของแท็บ, ควรมี admin สำรอง; เฟส 2 = CRUD รถ/สาย)
- [ ] **Step 2: ชุดเต็ม** `.venv/Scripts/python.exe -m pytest backend -q`; ใน `frontend/`: `npm test`, `npm run build`, `npm run lint` → ผ่าน
- [ ] **Step 3: Commit** `docs: describe the admin panel and driver approval`

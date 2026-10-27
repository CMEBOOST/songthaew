# ปิดใช้และเปิดใช้รถ (Admin panel เฟส 2) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** admin ปิดใช้และเปิดใช้รถได้ รถที่ปิดใช้หายจากผู้โดยสาร คนขับของรถนั้นล็อกอินได้แต่ส่งพิกัดไม่ได้และเห็นข้อความ ประวัติ GPS/เที่ยวเก็บไว้ครบ

**Architecture:** เพิ่มฟิลด์ `disabled` / `disabled_at` ให้รถ (คอลัมน์ใน Supabase, ฟิลด์ในอ็อบเจกต์รถของโหมด JSON) กรองรถที่ปิดใช้ที่ฝั่งเซิร์ฟเวอร์ใน `GET /api/vehicles` และตัวกวาด ปฏิเสธพิกัด/สถานะของรถที่ปิดใช้ด้วย 409 `vehicle_disabled` เพิ่ม endpoint `/api/admin/vehicles` ฝั่ง admin และ `GET /api/vehicles/{id}/self` ฝั่งคนขับ หน้าเว็บเปลี่ยนหน้า "รถ" เป็นหน้าจัดการและทำให้หน้าคนขับรู้จักสถานะปิดใช้

**Tech Stack:** FastAPI + pytest (`.venv/Scripts/python.exe`), React 19 + TypeScript + Vite + vitest + oxlint, Supabase (service role) หรือไฟล์ JSON

**Spec:** `docs/superpowers/specs/2026-10-27-vehicle-management-design.md` (การตัดสินใจข้อ 1–22 ผูกมัดทุก task)

## Global Constraints

- คอมมิตไม่มีลายน้ำ: ห้าม `Co-authored-by`, "Generated with", การเอ่ยถึง Claude/AI ข้อความคอมมิตภาษาอังกฤษแบบ `feat:`/`fix:`/`docs:`/`test:`
- ห้ามเปิด `backend/.env*`; ห้ามเริ่ม/หยุดเซิร์ฟเวอร์พอร์ต 8001/5173 ของผู้ใช้; ห้ามรัน migration กับฐานข้อมูลจริง (เจ้าของโครงการรัน `005_vehicle_disable.sql` เอง)
- ไม่เพิ่ม dependency; lint ต้องเหลือ 4 คำเตือนเดิม; ไม่ใช้ constructor parameter properties (`erasableSyntaxOnly`)
- Python: `.venv/Scripts/python.exe -m pytest backend -q`; frontend ใน `frontend/`: `npm test`, `npm run build`, `npm run lint`
- รักษาแนวปลายบรรทัดของไฟล์เดิม (หลายไฟล์เป็น CRLF); ห้ามใช้ `\\x00` ใน bash heredoc
- ทั้งสองโหมดจัดเก็บ (JSON และ Supabase ผ่าน `tests/fake_supabase.py`) ต้องให้ผลเหมือนกัน
- รถที่ปิดใช้: `disabled` เป็น bool, รถเดิมและรถในโหมด JSON ที่ไม่มีฟิลด์นี้ถือว่าเปิดใช้ (`v.get("disabled", False)`)
- ฝั่งอ่านต้องใช้ `select("*")` และกรองใน Python ห้าม `.eq("disabled", ...)` ตอนอ่าน เพื่อให้ backend ยังตอบถ้ายังไม่รัน 005
- ห้ามให้ `disabled` / `disabled_at` ออกไปใน `GET /api/vehicles` หรือข้อความ WebSocket
- ข้อความไทย: ประโยคสั้น ไม่ใช้ "กรุณา" และ "สำเร็จ"
- Responsive ตามสเปกเฟส 1 (เมนูล่างบนจอ ≤700px, ไม่เลื่อนแนวนอนที่ 320px, ปุ่ม/แถว ≥40px)
- ทุก endpoint ใหม่ใต้ `/api/admin/` ใช้ `Depends(require_admin)`

## Review Focus

1. รถที่ปิดใช้ต้องไม่ถูกลบโดยการปฏิเสธบัญชีหรือเปลี่ยนรถ และการสมัครด้วยรหัสรถที่ปิดใช้ต้องได้ 409 (ไม่สร้างรถซ้ำ) — Task 1/2
2. `/location` ของคนขับรถที่ปิดใช้ต้องได้ 409 โดยไม่เขียนอะไร และจำนวน query ไม่เพิ่ม — Task 2
3. พิกัดที่กำลังส่งอยู่ไม่เขียน `disabled` ทับ และเปิดใช้อีกครั้งต้องเริ่มที่ offline ไม่มีเที่ยวค้าง — Task 1/3
4. ปิดใช้สองคำขอพร้อมกันต้องได้ 200 หนึ่งและ 409 หนึ่ง และ log หนึ่งแถว — Task 3
5. หน้าคนขับของรถที่ปิดใช้ต้องหยุดอ่าน GPS ซ่อนปุ่มเริ่มวิ่ง และกลับมาใช้ได้เองเมื่อเปิดใช้ ไม่ต้องล็อกอินใหม่ — Task 6
6. ฟอร์มยืนยันที่เปิดค้างต้องไม่ไปปิดใช้รถอีกคันเมื่อการเลือกเปลี่ยน (บทเรียนเฟส 1) — Task 5

---

### Task 1: ฟิลด์ปิดใช้ใน Storage และ migration 005

**Files:**
- Create: `backend/migrations/005_vehicle_disable.sql`
- Modify: `backend/migrations/README.md` (ขั้นที่ 7), `backend/storage.py`
- Test: `backend/tests/test_vehicle_disable_storage.py`

**Interfaces:**
- Produces (เมธอดของ `Storage` ทั้งสองโหมด):
  - `list_vehicles(self, include_disabled: bool = True) -> list[dict]` ค่าเริ่มต้นยัง **รวม** รถที่ปิดใช้ (เพื่อไม่ให้ผู้เรียกเดิมเปลี่ยนพฤติกรรมเงียบๆ); `False` กรองรถที่ปิดใช้ออก
  - `_vehicle_from_row` และอ็อบเจกต์รถทุกแบบมี `"disabled": bool` และ `"disabled_at": str | None`
  - `set_vehicle_disabled(self, vehicle_id: str, disabled: bool, *, expected: bool) -> bool` เขียนเฉพาะเมื่อค่าปัจจุบันเท่ากับ `expected` (Supabase: update แบบมีเงื่อนไข `disabled=expected` แล้วเช็คแถวที่เปลี่ยน; JSON: ตรวจ+เขียนใต้ `_file_lock` เดียว) คืน `False` เมื่อสถานะไม่ตรงหรือไม่พบรถ ตั้ง `disabled_at` เป็นเวลาปัจจุบันเมื่อปิดใช้ และ `None` เมื่อเปิดใช้; โหมด Supabase ที่ยังไม่มีคอลัมน์ให้ยกข้อผิดพลาดที่อ่านออก (ไม่ใช่ 500 เงียบ)
  - `list_vehicles_with_drivers(self) -> list[dict]` (สำหรับ admin) แต่ละคัน = อ็อบเจกต์รถ + `"driver": {"id","username","status"} | None` จากบัญชีที่ผูกกับรถในสถานะใดก็ได้ (JSON เทียบรหัสรถไม่สนตัวพิมพ์)
  - `StorageConflict("disabled")` จาก `assign_vehicle` เมื่อรถปลายทางปิดใช้ (JSON: ตรวจในล็อกเดียวกับการเขียน)
- เงื่อนไขลบรถเดิมใน `reject_pending_account`, `_delete_abandoned_vehicle` และการเก็บกวาดรถที่ถูกทิ้งใน `assign_vehicle` เพิ่ม "ต้องไม่ปิดใช้" (ข้อ 11)
- `_vehicle_to_row` ต้องไม่เขียน `disabled`/`disabled_at`; `update_vehicle` โหมด JSON ต้องรักษาค่า `disabled`/`disabled_at` ที่เก็บไว้ (ข้อ 16)

- [ ] **Step 1: เขียนเทสต์ที่ล้มเหลว** (สองโหมดผ่านแบบ `test_account_management.py`): `test_vehicle_without_the_field_counts_as_enabled`, `test_list_vehicles_can_hide_disabled`, `test_set_vehicle_disabled_is_guarded_by_expected_state` (ครั้งแรก True, ซ้ำ False, `disabled_at` ตั้ง/ล้าง), `test_update_vehicle_never_overwrites_disabled` (ปิดใช้แล้วเรียก `update_vehicle` ด้วยอ็อบเจกต์เก่าที่ `disabled=False` → ยังปิดอยู่), `test_list_vehicles_with_drivers_matches_any_account_status_and_case`, `test_assign_vehicle_to_a_disabled_vehicle_conflicts`, `test_reject_keeps_a_disabled_created_vehicle`, `test_abandoned_disabled_vehicle_is_not_deleted_on_reassign`, `test_reads_work_when_the_column_is_missing` (fake Supabase ที่แถวรถไม่มี `disabled`) และเทสต์ข้อความของ `005` ใน `test_migration_sql.py` (ทำซ้ำได้: `add column if not exists`, ไม่มี drop/truncate, รถเดิมไม่ถูกแก้)
- [ ] **Step 2: รันให้เห็นว่าล้มเหลว** `.venv/Scripts/python.exe -m pytest backend/tests/test_vehicle_disable_storage.py backend/tests/test_migration_sql.py -q`
- [ ] **Step 3: เขียน `005_vehicle_disable.sql`** (`alter table vehicles add column if not exists disabled boolean not null default false, add column if not exists disabled_at timestamptz;` และไม่แตะข้อมูลเดิม) เพิ่มขั้นที่ 7 ใน README บอกว่าต้องรันก่อนใช้การปิดใช้รถ และ backend ยังเปิดและตอบรถสาธารณะได้ถ้ายังไม่รัน
- [ ] **Step 4: เขียนเมธอดใน `storage.py`** ตามสัญญาข้างบน (`select("*")` + `row.get("disabled")` ฝั่งอ่าน; ปรับ fake_supabase ถ้าต้องรองรับ update แบบมีเงื่อนไข)
- [ ] **Step 5: รันชุดเต็ม** `.venv/Scripts/python.exe -m pytest backend -q` → ผ่านทั้งหมด
- [ ] **Step 6: Commit** `feat: store a disabled flag on vehicles`

### Task 2: ฝั่งผู้โดยสารและคนขับของ backend

**Files:**
- Modify: `backend/main.py`, `backend/tests/test_query_counts.py` (เฉพาะเพิ่มเคส ห้ามเปลี่ยนตัวเลขเดิม)
- Test: `backend/tests/test_vehicle_disabled_api.py`

**Interfaces:**
- Consumes: `Storage.list_vehicles(include_disabled=...)`, `get_vehicle` (มี `disabled` แล้ว), `StorageConflict("disabled")`
- Produces:
  - `GET /api/vehicles` ไม่คืนรถที่ปิดใช้ และไม่มี `disabled`/`disabled_at` ในผลหรือข้อความ WebSocket (`public_vehicle` ตัดสองฟิลด์ออก)
  - `sweep_expired_vehicles` ข้ามรถที่ปิดใช้ (ใช้รายการที่กรองแล้ว)
  - `POST /api/auth/driver/register` ใช้รายการเต็ม (รวมที่ปิดใช้); รหัสรถที่ปิดใช้ → 409 `"รหัสรถนี้ถูกปิดใช้"`
  - `POST /api/vehicles/{id}/location` และ `/status`: หลัง `_check_account` และ `get_vehicle` (ที่อ่านอยู่แล้ว ไม่เพิ่ม query) ถ้า `disabled` → ตอบ 409 ด้วย `JSONResponse` `{"detail": "รถคันนี้ถูกปิดใช้ ติดต่อผู้ดูแล", "code": "vehicle_disabled"}` ก่อนหาสายและก่อนคำนวณทิศ โดยไม่เขียนอะไร (รวม `/status` แบบ offline)
  - `GET /api/vehicles/{vehicle_id}/self` ใช้ `require_vehicle_driver` คืน `{"id","route_id","direction","status","disabled"}` จาก `get_vehicle` หนึ่งครั้ง
  - `change_vehicle` (ปุ่มเปลี่ยนรถของ admin) แปลง `StorageConflict("disabled")` เป็น 409 `"รถคันนี้ถูกปิดใช้"`

- [ ] **Step 1: เทสต์ที่ล้มเหลว** (JSON + Supabase-fake): `test_public_list_hides_disabled_and_never_leaks_the_flag`, `test_websocket_messages_do_not_carry_the_flag` (ตรวจ `public_vehicle`), `test_sweeper_skips_a_disabled_running_vehicle`, `test_register_with_a_disabled_vehicle_id_is_409_and_creates_nothing`, `test_location_of_a_disabled_vehicle_is_409_with_code_and_writes_nothing`, `test_status_offline_of_a_disabled_vehicle_is_409`, `test_other_vehicles_are_unaffected`, `test_location_query_count_is_unchanged_for_a_disabled_vehicle` (≤ จำนวน select เดิมของ `/location`), `test_self_endpoint_returns_disabled_for_the_driver_only` (token คนอื่น 403), `test_change_vehicle_to_a_disabled_vehicle_is_409`
- [ ] **Step 2: ล้มเหลว → Step 3: ทำตามสัญญา** (ตัดฟิลด์ใน `public_vehicle`; ตัวกวาดและ `/api/vehicles` ใช้ `include_disabled=False`; การสมัครใช้รายการเต็ม)
- [ ] **Step 4: ชุดเต็มผ่าน**
- [ ] **Step 5: Commit** `feat: hide disabled vehicles from passengers and refuse their GPS`

### Task 3: Endpoint ปิดใช้/เปิดใช้ของ admin

**Files:** Modify: `backend/main.py`, `backend/schemas.py` (ถ้าต้อง) · Test: `backend/tests/test_admin_vehicles_api.py`

**Interfaces:**
- Consumes: `set_vehicle_disabled`, `list_vehicles_with_drivers`, `stop_running_vehicle`, `announce_offline`, `append_admin_log` และรูปแบบ endpoint ของ `/api/admin/drivers/*` ใน `main.py`
- Produces (ทุกอันต้อง admin; ไม่มี token 401, driver 403):
  - `GET /api/admin/vehicles?state=all|active|disabled` (`Literal`, ค่าอื่น 422) → `list[{id, route_id, direction, status, connection_state, last_updated, disabled, disabled_at, driver: {id, username, status} | None}]`
  - `POST /api/admin/vehicles/{vehicle_id}/disable` และ `/enable` → รถรูปทรงเดียวกับข้างบน; ไม่พบรถ 404 `"ไม่พบรถ"`; ผิดสถานะหรือแพ้การแข่ง 409 `"รถนี้อยู่ในสถานะ <ใช้งานอยู่|ปิดใช้> ทำรายการนี้ไม่ได้"` ไม่เขียน log
  - disable: เขียนแบบมีเงื่อนไข แล้ว (ถ้ารถวิ่งอยู่) ตั้ง offline + `stop_vehicle_trips` + broadcast `vehicle.status_updated` ก่อนสร้างผลตอบกลับ; `admin_log` action `vehicle.disable`, target = รหัสรถ, detail `{"driver": <ชื่อหรือ null>, "was_running": bool}`
  - enable: ตั้ง `disabled=false` แล้วบังคับ `offline` และปิดเที่ยวที่ค้างเสมอ; action `vehicle.enable`
  - การเขียน log ล้มเหลวต้องไม่ทำให้การกระทำล้ม (เตือนใน log) งานหนักผ่าน `asyncio.to_thread`

- [ ] **Step 1: เทสต์ที่ล้มเหลว** (สองโหมด): สิทธิ์ทุก endpoint; `test_list_shows_disabled_and_drivers_in_any_status`; `test_state_filter_and_invalid_state_is_422`; `test_disable_hides_the_vehicle_publicly_and_keeps_history`; `test_disable_a_running_vehicle_stops_the_trip_sets_offline_and_broadcasts`; `test_disable_twice_is_409_without_a_second_log_row`; `test_concurrent_disable_gives_one_200_and_one_409` (แบบเทสต์ race ของ `test_admin_drivers_api.py`); `test_enable_forces_offline_and_closes_stray_trips`; `test_enable_of_an_enabled_vehicle_is_409`; `test_unknown_vehicle_is_404_including_nul_and_thai_ids`; `test_log_row_has_driver_and_was_running_detail`; `test_log_failure_does_not_fail_the_action`; `test_missing_column_gives_a_clear_error_for_disable` (Supabase-fake ไม่มีคอลัมน์)
- [ ] **Step 2: ล้มเหลว → Step 3: เขียน endpoint → Step 4: ชุดเต็มผ่าน**
- [ ] **Step 5: Commit** `feat: add admin endpoints to disable and enable vehicles`

### Task 4: ไลบรารีฝั่งหน้าเว็บ

**Files:** Create: `frontend/src/lib/adminVehicles.ts`, `frontend/src/lib/driverVehicle.ts` · Modify: `frontend/src/lib/adminDrivers.ts` (`describeActivity`) · Test: `adminVehicles.test.ts`, `driverVehicle.test.ts`, `adminDrivers.test.ts`

**Interfaces:**
- Produces ใน `adminVehicles.ts`: `type VehicleFilter = 'all' | 'active' | 'disabled'`; `type AdminVehicle = { id: string; route_id: string; direction: 'outbound' | 'inbound'; status: string; connection_state?: string; last_updated: string | null; disabled: boolean; disabled_at: string | null; driver: { id: string; username: string; status: string } | null }`; `fetchAdminVehicles(token, state?)`, `disableVehicle(token, id)`, `enableVehicle(token, id)` (ใช้ `AdminError` เดิมจาก `adminDrivers.ts`, URL `/api/admin/vehicles...`); `filterVehicles(vehicles, filter)`, `countVehicles(vehicles): Record<VehicleFilter, number>`; `vehicleBadge(v): { label: 'วิ่ง' | 'ออฟไลน์' | 'ปิดใช้'; tone: 'success' | 'muted' | 'warning' }` (ปิดใช้ชนะเสมอ); `disableConfirmText(v: AdminVehicle): { title: string; lines: string[] }` (title `ปิดใช้รถ <รหัส>?`; บรรทัดบอก "รถกำลังวิ่งอยู่" เมื่อ `status==='running'` และ `คนขับ <ชื่อ> จะส่งพิกัดไม่ได้` เมื่อมี driver); `vehicleStillValid(formVehicleId: string | null, selectedId: string | null): boolean` (null ฝั่งใดฝั่งหนึ่ง = ไม่ valid); toast: `disabledNotice(id)` = `ปิดใช้รถ <id> แล้ว`, `enabledNotice(id)` = `เปิดใช้รถ <id> อีกครั้ง`
- `describeActivity` เพิ่ม `vehicle.disable` → `admin ปิดใช้รถ <target>`, `vehicle.enable` → `admin เปิดใช้รถ <target> อีกครั้ง`
- Produces ใน `driverVehicle.ts`: `type SelfVehicle = { id: string; route_id: string; direction: string; status: string; disabled: boolean }`; `fetchSelfVehicle(token, vehicleId): Promise<SelfVehicle>` (401 → `AdminError`-style error ที่ตรวจ `status===401` ได้; แยกชนิดข้อผิดพลาดของตัวเอง ไม่ใช้ import ข้ามฝั่ง admin ถ้าไม่จำเป็น); `isVehicleDisabledResponse(status: number, body: unknown): boolean` (409 + `code==='vehicle_disabled'`); `nextDisabledPollDelay(disabled: boolean, hidden: boolean): number | null` (ไม่ปิดใช้ → null; ปิดใช้ + แท็บซ่อน → null; ปิดใช้ + มองเห็น → 30000)

- [ ] **Step 1: เทสต์ vitest ที่ล้มเหลว** (stub `fetch` แบบ `adminDrivers.test.ts`): URL/method/header/body ของทุกฟังก์ชัน, การแปลง 401/404/409/เครือข่ายล้ม (status 0, ข้อความ `เชื่อมต่อไม่สำเร็จ`), `filterVehicles`/`countVehicles` (ว่าง, ทุกสถานะ), `vehicleBadge` (ปิดใช้ชนะวิ่ง), `disableConfirmText` (วิ่ง/ไม่วิ่ง, มี/ไม่มีคนขับ), `vehicleStillValid` ทุกกรณี, `describeActivity` ทั้งสอง action, `isVehicleDisabledResponse` (409 ที่ไม่มี code → false, 409 อื่น → false), `nextDisabledPollDelay` ทั้งตาราง
- [ ] **Step 2: ล้มเหลว → Step 3: เขียนโค้ด → Step 4: `npm test`, `npm run build`, `npm run lint` ผ่าน (lint 4 คำเตือนเดิม)**
- [ ] **Step 5: Commit** `feat: add vehicle admin and driver-side helpers`

### Task 5: หน้า admin "รถ"

**Files:** Create: `frontend/src/components/admin/VehiclesPanel.tsx` · Modify: `frontend/src/pages/AdminPage.tsx`, `frontend/src/components/admin/ReadOnlyLists.tsx` (ลบ `VehiclesList` ที่ไม่ใช้แล้ว ถ้าไม่มีที่อื่นเรียก), `frontend/src/App.css`

**Interfaces:**
- Consumes: ฟังก์ชันใน `adminVehicles.ts` (Task 4), รูปแบบ `DriversPanel.tsx` (ฟอร์มผูกกับ id, `busyRef`, `seq` กันคำตอบล้าสมัย, `mounted`, โหลดทุก 30 วินาทีและข้ามเมื่อ `document.hidden`)
- Produces: `<VehiclesPanel token={string} routes={RouteData[]} onUnauthorized={() => void} onChanged={() => void} />` ตัวกรอง "ทั้งหมด / ใช้งานอยู่ / ปิดใช้" พร้อมจำนวน, แถวละหนึ่งคัน (รหัส, ชื่อสาย, ทิศ ขาไป/ขากลับ, ป้ายจาก `vehicleBadge`, คนขับ), ปุ่ม "ปิดใช้" (ขั้นยืนยันในหน้าไม่ใช่หน้าต่างลอย ใช้ข้อความจาก `disableConfirmText`, ปุ่ม "ยืนยันปิดใช้"/"ยกเลิก", โฟกัสไปที่ "ยกเลิก" ไม่ใช่ปุ่มทำลาย) และ "เปิดใช้อีกครั้ง"; หลังทำแสดงข้อความ `disabledNotice`/`enabledNotice`; 409/404 → แสดงข้อความ + โหลดใหม่ + `onChanged()`; status 0 → `เชื่อมต่อไม่สำเร็จ ลองใหม่อีกครั้ง`; 401 → `onUnauthorized()` ครั้งเดียว; ปุ่มกันกดซ้ำระหว่างรอ; ฟอร์มที่เปิดค้างปิดเมื่อ `vehicleStillValid` เป็นเท็จ (เปลี่ยนการเลือก/ตัวกรอง/รถหายจากรายการ) และต้องตรวจก่อนส่งด้วย; หน้าจอแคบเรียงแถวแนวตั้ง ปุ่มเต็มความกว้าง ≥40px ไม่มีเลื่อนแนวนอนที่ 320px
- `AdminPage`: หน้า `vehicles` เรนเดอร์ `VehiclesPanel` แทนรายการอ่านอย่างเดียว; หลังปิดใช้/เปิดใช้ ให้รายการรถสาธารณะที่ `useTransitData` ถือ (ตัวเลขหน้าภาพรวม) ตามทันเองจากการดึงทุก 5 วินาทีของมัน ไม่ต้องทำอะไรเพิ่ม

- [ ] **Step 1:** ตรรกะที่ทดสอบได้อยู่ใน `adminVehicles.ts` แล้ว (Task 4); เขียนเทสต์เพิ่มที่นี่เฉพาะสิ่งที่แยกเป็นฟังก์ชันล้วนใหม่ (เช่นการเลือกรถที่เป็น active ตามตัวกรองเมื่อรายการที่เลือกหาย) ก่อน แล้ว **Step 2:** สร้าง component และต่อหน้า
- [ ] **Step 3: `npm test`, `npm run build`, `npm run lint` ผ่าน**
- [ ] **Step 4: Commit** `feat: add the vehicle management page`

### Task 6: หน้าคนขับรู้จักรถที่ปิดใช้

**Files:** Modify: `frontend/src/pages/DriverPage.tsx`, `frontend/src/App.css` · Test: เพิ่มใน `driverVehicle.test.ts` ถ้ามีตรรกะล้วนใหม่

**Interfaces:**
- Consumes: `fetchSelfVehicle`, `isVehicleDisabledResponse`, `nextDisabledPollDelay` (Task 4), `GET /api/vehicles/{id}/self` และ 409 `vehicle_disabled` (Task 2)
- Produces พฤติกรรมของ `DriverPage`:
  - แทนการหาสายจาก `GET /api/vehicles` ด้วย `fetchSelfVehicle` ตอนโหลด (ได้ `route_id` และ `disabled`) 401 ยังออกจากระบบแบบเดิม
  - เมื่อ `disabled` (ตอนโหลดหรือตอนได้ 409 `vehicle_disabled` จาก `/location` หรือ `/status`): หยุดอ่าน GPS (`clearWatch`), ยกเลิกตัวส่ง (`locationSender.cancel()`), ล้าง `activeTrip` ที่จำไว้, ซ่อนปุ่ม "เริ่มวิ่งวันนี้และแชร์ GPS" และปุ่มหยุด, แสดง "รถคันนี้ถูกปิดใช้ ติดต่อผู้ดูแล", บันทึกใน `driverLog`; 409 จาก `/status` offline ถือว่าหยุดอยู่แล้ว ไม่แสดง error
  - ตรวจ `fetchSelfVehicle` ซ้ำตาม `nextDisabledPollDelay` (หยุดเมื่อแท็บซ่อน ตรวจทันทีเมื่อแท็บกลับมา กันเรียกซ้อน เคลียร์ timer ตอน unmount) เมื่อรถเปิดใช้อีกครั้งให้กลับสู่สถานะ "ยังไม่ได้เริ่มงาน" พร้อมปุ่มเริ่มวิ่งเหมือนเดิม โดยไม่ต้องล็อกอินใหม่
  - ความล้มเหลวของการตรวจ (เครือข่าย) ไม่เปลี่ยนสถานะที่แสดงอยู่

- [ ] **Step 1:** ถ้ามีตรรกะตัดสินใหม่ที่ยังไม่อยู่ใน `driverVehicle.ts` (เช่น "จากผลตอบกลับเลือกการกระทำ") ให้แยกเป็นฟังก์ชันล้วนพร้อมเทสต์ vitest ที่ล้มเหลวก่อน
- [ ] **Step 2:** แก้ `DriverPage` ตามพฤติกรรมข้างบน โดยไม่แตะตรรกะเดิมของการเริ่ม/หยุด/ทำต่ออัตโนมัติ/อ่าน GPS ใหม่เมื่อกลับมา
- [ ] **Step 3: `npm test`, `npm run build`, `npm run lint` ผ่าน**
- [ ] **Step 4: Commit** `feat: tell drivers when their vehicle is disabled`

### Task 7: เอกสาร

**Files:** Modify: `docs/07-roadmap.md`, `docs/08-development-guide.md`, `docs/09-devlog.md` (รายการถัดไป ลงวันที่ 27 ตุลาคม 2026)

- [ ] **Step 1: เขียนเอกสารภาษาไทย** ตรวจกับโค้ดจริงก่อนเขียน: devlog (เจตนา, การตัดสินใจของเจ้าของ, การตัดสินใจ 1–22 ที่ควรจำ, สิ่งที่ได้เรียนรู้จากการตรวจสเปก, ผลทดสอบจริง), dev guide (ปิดใช้/เปิดใช้รถทำอะไร, ผลต่อผู้โดยสาร/คนขับ, ต้องรัน `005_vehicle_disable.sql` ก่อนใช้การปิดใช้ และ backend ยังเปิดได้ถ้ายังไม่รัน, endpoint ใหม่ทั้งหมด, รหัส `vehicle_disabled`, action ใน log), roadmap (ข้อจำกัดตามสเปก: ผู้โดยสารเห็นรถหายไม่มีคำอธิบาย, รหัสรถที่ปิดใช้ยังถือรหัสอยู่ไม่มีลบถาวร, คนขับที่ผูกกับรถที่ปิดต้องรอ admin เปิดหรือย้าย, ช่องแคบ Supabase ที่พิกัดที่กำลังส่งอาจตั้ง running ทับ แก้ด้วยการเปิดใช้บังคับ offline) และปรับหัวข้อเฟส 2 เป็น "เสร็จ (เฉพาะรถ) เรื่องสายเลื่อนไว้"
- [ ] **Step 2: ชุดเต็ม** `.venv/Scripts/python.exe -m pytest backend -q`; ใน `frontend/`: `npm test`, `npm run build`, `npm run lint` → ผ่าน (รายงานตัวเลขจริง)
- [ ] **Step 3: Commit** `docs: describe disabling and enabling vehicles`

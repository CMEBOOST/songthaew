# ออกแบบฐานข้อมูลใหม่ (Supabase) — แยกบัญชีออกจากคนขับ

สถานะ: อนุมัติแล้ว (ผู้ใช้อนุมัติเมื่อ 2026-10-26)

## เหตุผล

Schema ปัจจุบันใน Supabase (5 ตาราง) มีปัญหา:

- `drivers` ทำหน้าที่เป็นทั้งบัญชีและคนขับ และบังคับ `vehicle_id NOT NULL UNIQUE` จึงสร้างบัญชี admin (ไม่มีรถ) ไม่ได้ และไม่มีคอลัมน์ `role`
- ไม่มีตาราง `reports` / `report_images` ฟีเจอร์แจ้งปัญหาจึงใช้ได้เฉพาะโหมด JSON
- ไม่มี constraint กันข้อมูลซ้อน: รถหนึ่งคันมี trip `running` ได้หลายอัน, username ซ้ำต่างตัวพิมพ์ได้
- `vehicles.last_updated` ถูกใช้ทั้งเป็น "ส่ง GPS ล่าสุด" และ "เปลี่ยนสถานะล่าสุด"
- ไม่มี index นอกจาก PK/UNIQUE และไม่มี CHECK ช่วงพิกัด
- ไม่มีไฟล์ migration ใน repo (DDL อยู่นอก repo)

ข้อมูลใน Supabase ตอนนี้เป็นเพียง seed (routes 2, vehicles 4, drivers 0, trips 0, vehicle_locations 0) จึงสร้างใหม่ทั้งหมดได้โดยไม่ต้อง migrate ข้อมูลจริง

## บริบทการใช้งาน (สำคัญ)

รถสองแถวอุบลราชธานีเป็นแบบ **โบกและจอด** ไม่มีป้ายประจำ (มีน้อยมาก) ผู้โดยสารรอข้างทางที่ใดก็ได้ จึง **ไม่มีตาราง `stops`**

## เป้าหมาย

1. Schema ใน Supabase รองรับ: คนขับ, admin, รถ, สาย, trip, ประวัติ GPS, เรื่องแจ้งปัญหาพร้อมรูป
2. มีไฟล์ migration SQL ใน repo เป็นแหล่งความจริงเดียว พร้อมไฟล์ seed
3. โหมด Supabase ทำงานเท่าโหมด JSON: รวมแจ้งปัญหา, role login, บัญชี admin จาก `ADMIN_PIN`
4. Constraint ในฐานข้อมูลกันข้อมูลผิดเอง ไม่พึ่งโค้ดอย่างเดียว

## ไม่ใช่เป้าหมาย

- ไม่ย้ายข้อมูลเก่า (ไม่มีข้อมูลจริง)
- ไม่ทำ CRUD ของ admin, ไม่ทำ retention ของ `vehicle_locations` (บันทึกเป็นงานต่อไป)
- ไม่เปลี่ยนโหมด JSON ยกเว้นเท่าที่จำเป็นให้พฤติกรรมตรงกัน
- ไม่ทำฟีเจอร์ "รถจะมาถึงในกี่นาที" ในงานนี้ (ดูหัวข้อ "งานต่อเนื่อง")

## Anti-goal

- ห้ามให้ anon key อ่าน/เขียนตารางใดได้ ทุกตารางเปิด RLS โดยไม่ตั้ง policy
- ห้ามทำให้โหมด JSON พัง (84 test เดิมต้องยังผ่าน)

## Schema (8 ตาราง)

| ตาราง | คอลัมน์หลัก | ข้อกำหนด |
|---|---|---|
| `accounts` | `id uuid pk`, `username text`, `pin_hash text`, `role` ∈ {driver, admin}, `status` ∈ {active, inactive}, `created_at`, `last_login_at` | unique index บน `lower(username)` |
| `routes` | `id text pk`, `name`, `label`, `color`, `origin_name`, `destination_name`, `created_at` | `origin_name`/`destination_name` มาแทนชื่อปลายทางที่ฝังใน `frontend/src/lib/geo.ts` (`routeStops`) |
| `route_paths` | `route_id fk`, `direction` ∈ {outbound, inbound}, `geojson jsonb` | pk `(route_id, direction)`; แทน `outbound_file`/`inbound_file` |
| `vehicles` | `id text pk`, `route_id fk`, `account_id uuid fk nullable unique`, `direction`, `status` ∈ {running, offline}, `current_latitude/longitude/accuracy`, `last_seen_at`, `status_changed_at`, `created_at` | unique index บน `lower(id)`; CHECK พิกัดเป็นคู่และอยู่ในช่วง |
| `trips` | `id uuid pk`, `vehicle_id fk`, `account_id fk`, `status` ∈ {running, stopped}, `started_at`, `stopped_at` | partial unique index `(vehicle_id) where status='running'` |
| `vehicle_locations` | `id bigint identity pk`, `vehicle_id fk`, `trip_id fk nullable`, `latitude`, `longitude`, `accuracy`, `recorded_at default now()` | index `(vehicle_id, recorded_at desc)` และ index บน FK; CHECK ช่วงพิกัด |
| `reports` | `id uuid pk`, `message` (1–2000 ตัวอักษร), `status` ∈ {new, closed}, `created_at`, `closed_at`, `route_id fk nullable`, `page`, `user_agent` | |
| `report_images` | `report_id fk on delete cascade`, `position int`, `storage_path text`, `content_type text` | pk/unique `(report_id, position)`; ตำแหน่ง 0–2 ตรงกับ `MAX_IMAGES` |

ข้อกำหนดร่วม:

- CHECK: `role='admin' or` บัญชีนั้นผูกรถได้ (คนขับต้องไม่ว่าง) ตรวจที่ชั้น API เพราะข้ามตาราง
- เปิด RLS ทุกตาราง ไม่ตั้ง policy (backend ใช้ service-role key)
- รูปรายงานเก็บใน Supabase Storage bucket แบบ private; FastAPI อ่านและส่งให้ admin เท่านั้น

## การตัดสินใจที่ผู้ใช้ยืนยันแล้ว

- แยก accounts ออกจาก drivers แบบออกแบบใหม่ ไม่ migrate แบบค่อยเป็นค่อยไป
- ไม่มี stops เพราะรถแบบโบกและจอด

## การตัดสินใจของผู้ออกแบบ (ผู้ใช้ตรวจได้)

- ผูกคนขับกับรถด้วย `vehicles.account_id` (1:1) แทนตาราง assignment แยก เพราะระบบปัจจุบันผูก 1:1 อยู่แล้ว
- แยก `last_updated` เป็น `last_seen_at` กับ `status_changed_at`
- เก็บ GeoJSON เป็น `jsonb` ใน `route_paths` แทนชื่อไฟล์ เพื่อให้ฐานข้อมูลเป็นแหล่งเดียว (ผู้สร้างต้องตัดสินว่าให้ backend เสิร์ฟจาก DB หรือ cache ไฟล์ แต่ API `/api/routes/{id}/geometry/{direction}` ต้องคืนรูปแบบเดิม)
- Migration เป็นไฟล์ SQL เรียงลำดับใน `backend/migrations/` รันผ่าน Supabase SQL Editor
- สร้างตารางใหม่ทั้งชุด (drop ของเดิมที่ไม่มีข้อมูลจริง) แล้ว seed routes/vehicles ใหม่จาก `backend/data/seed.json`

## พฤติกรรมที่ต้องแก้ในโค้ดควบคู่

- `POST /api/auth/driver`: ปฏิเสธบัญชี `status='inactive'` (ตอนนี้ไม่ตรวจ)
- สมัครซ้ำ (unique violation) ตอบ 409 ไม่ใช่ 500; การสร้างรถคู่กับบัญชีต้องสำเร็จทั้งคู่หรือไม่ทำเลย
- `Storage.read()` ต้องคืน `role` ของบัญชี; `storage.py` ใช้ชื่อตาราง/คอลัมน์ใหม่
- สร้างบัญชี admin จาก `ADMIN_PIN` ในโหมด Supabase (ปัจจุบันทำเฉพาะ JSON)
- `/api/reports*` ทำงานในโหมด Supabase (เลิกตอบ 503)
- Frontend: `routeStops` อ่านชื่อต้น/ปลายทางจากข้อมูลสาย
- เพิ่ม test โหมด Supabase ด้วย fake client (ไม่ยิง Supabase จริง)

## งานต่อเนื่อง (แยกเป็นงานของตัวเอง ไม่อยู่ในแผนนี้)

**เวลาที่รถจะมาถึงจากตำแหน่งของฉัน** ผู้ใช้อนุมัติแนวทางแล้ว:

1. ฉายตำแหน่งผู้โดยสารและรถลงบนเส้นทางใน `route_paths` ได้ระยะสะสมตามเส้นทาง
2. นับเฉพาะรถที่ระยะสะสมน้อยกว่าผู้โดยสารและทิศเดียวกับเส้นทาง (รถที่ผ่านไปแล้วไม่นับ)
3. เวลา = ระยะที่เหลือ ÷ ความเร็ว (เริ่มจากค่าคงที่ ประมาณ 20 กม./ชม. เป็นข้อสันนิษฐานที่ต้องปรับตามที่วัดจริง ภายหลังใช้ค่าเฉลี่ยจากประวัติ GPS)
4. แสดงเป็นช่วง เช่น "ประมาณ 3–5 นาที"
5. คำนวณในเบราว์เซอร์; ต้องรองรับกรณีไม่ให้ใช้ตำแหน่ง (แสดงแค่แผนที่) และสาย M ที่เส้นทางเฉียดตัวเอง
6. ไม่ต้องเพิ่มตารางหรือคอลัมน์

## เกณฑ์ว่าเสร็จ

- รัน migration บน Supabase ใหม่แล้วได้ 8 ตาราง พร้อม RLS เปิดทุกตาราง
- สมัครคนขับ, login, ส่งพิกัด, เริ่ม/หยุด trip, แจ้งปัญหาพร้อมรูป, admin ดู/ปิดเรื่อง ทำงานในโหมด Supabase
- test เดิมทั้งหมดยังผ่าน และมี test ใหม่ของโหมด Supabase
- ไฟล์ migration และเอกสารวิธีรันอยู่ใน repo

# 8. คู่มือพัฒนาและทดสอบ

## เริ่ม Backend

จาก root project:

```powershell
py -m pip install -r backend\requirements.txt
py -m uvicorn backend.main:app --reload --port 8001
```

ตรวจสอบ:

- API docs: `http://127.0.0.1:8001/docs`
- Health: `http://127.0.0.1:8001/api/health`

## เริ่ม React

```powershell
Set-Location frontend
npm install
npm run dev
```

หน้าเว็บ:

- Passenger: `http://127.0.0.1:5173/`
- Login: `http://127.0.0.1:5173/login`
- Driver: `http://127.0.0.1:5173/driver` (ต้องล็อกอินก่อน)
- Admin: `http://127.0.0.1:5173/admin` (ต้องล็อกอินด้วยบัญชี admin)

## ทดสอบอัตโนมัติ

จาก root project:

```powershell
py -m pip install -r backend\requirements-dev.txt
py -m pytest -q
```

ฝั่ง Frontend ใช้ `vitest` (devDependency) ทดสอบการคำนวณเวลารถมาถึงใน `frontend/src/lib/eta.ts`:

```powershell
Set-Location frontend
npm test
```

`npm test` รัน `vitest run`

ชุดทดสอบ Backend ครอบคลุม login ตาม role, ฟีเจอร์แจ้งปัญหา (รวม 413 ของ body ใหญ่) และ rate limit ส่วนโหมด Supabase ทดสอบด้วย fake client ในหน่วยความจำ (`backend/tests/fake_supabase.py`) ไม่ได้ทดสอบกับ Supabase จริง

## การลบข้อมูลเก่าอัตโนมัติ

Backend ลบข้อมูลที่เก่าเกินกำหนดเองทุก 6 ชั่วโมง (รอบแรกหลังเริ่มทำงาน 1 นาที) และเขียนจำนวนที่ลบลง log ตั้งค่าได้ใน `backend/.env`:

- `LOCATION_RETENTION_DAYS` (ค่าเริ่มต้น 30) ลบประวัติ GPS ใน `vehicle_locations` ที่เก่ากว่ากำหนด เฉพาะโหมด Supabase ส่วนโหมด JSON ไม่เก็บประวัติ GPS
- `REPORT_RETENTION_DAYS` (ค่าเริ่มต้น 90) ลบเรื่องแจ้งปัญหาที่ **ปิดแล้ว** และเก่ากว่ากำหนด (นับจากวันที่ปิด) พร้อมรูป เรื่องที่ยังไม่ปิดไม่ถูกลบ
- `VISIT_RETENTION_DAYS` (ค่าเริ่มต้น 180) ลบข้อมูลผู้เข้าชมรายวัน (`daily_visitors`) ที่เก่ากว่ากำหนด ทำงานทั้งโหมด Supabase และโหมด JSON
- ตั้งเป็น `0` เพื่อปิดการลบส่วนนั้น ค่าที่ไม่ใช่ตัวเลขจำนวนเต็มไม่ติดลบจะถูกเมินพร้อม warning และใช้ค่าเริ่มต้น
- การลบถาวร กู้คืนไม่ได้ เปลี่ยนค่าให้ยาวขึ้นก่อนถ้าต้องการเก็บไว้ใช้ทำรายงาน
- โหมด Supabase ควรรัน `backend/migrations/002_retention_indexes.sql` ใน SQL Editor หนึ่งครั้ง (สร้าง index ช่วยให้การลบเร็ว ไม่ลบข้อมูล)

## นับผู้เข้าชม

- หน้าผู้โดยสาร (`/`) ส่ง `POST /api/visits` แบบเงียบ ๆ เบราว์เซอร์หนึ่งตัวนับอย่างมากหนึ่งครั้งต่อ 30 นาที (เก็บเลขสุ่มไว้ใน localStorage คีย์ `songthaew.visitor` และเวลาครั้งล่าสุดใน `songthaew.visit_at`) ผู้ที่ล็อกอินอยู่ (ทีมงาน) และ bot ไม่ถูกนับ
- ตัวเลขดูได้เฉพาะ admin ที่แท็บ "ผู้เข้าชม" ในหน้า admin (`GET /api/admin/visits`: วันนี้ / 7 วัน / 30 วัน จำนวนผู้เข้าชมไม่ซ้ำและจำนวนครั้ง พร้อมแท่งกราฟ 14 วัน) **ไม่แสดงอะไรในหน้าผู้ใช้ทั่วไป** และไม่มี API สาธารณะที่คืนตัวเลข
- โหมด Supabase ต้องรัน `backend/migrations/003_daily_visitors.sql` ใน SQL Editor หนึ่งครั้ง (สร้างตาราง `daily_visitors` และฟังก์ชัน SQL) ถ้ายังไม่รัน การนับจะล้มเงียบ ๆ และแท็บ "ผู้เข้าชม" ขึ้นข้อผิดพลาด ส่วนโหมด JSON ไม่ต้องรัน migration
- ไม่เก็บ IP, ตำแหน่ง หรือ User-Agent เก็บเฉพาะเลขสุ่มของเบราว์เซอร์ วัน (เวลาไทย) และจำนวนครั้ง

## บัญชี dev และ ADMIN_PIN

- บัญชี admin ใน seed คือ `admin` / `9999` (เก็บเป็น bcrypt hash ใน repo, **ใช้เฉพาะตอนพัฒนา**) ล็อกอินที่ `/login`
- ตั้ง `ADMIN_PIN` (ตัวเลข 4-6 หลัก) ใน `backend/.env` เพื่อเปลี่ยน PIN ของ admin ตอน Backend เริ่มทำงาน ถ้ายังใช้ 9999 อยู่ Backend จะบันทึก warning ใน log
- บัญชีคนขับ Demo คือ `driver` / `1234`
- โหมด Supabase ไม่มี PIN เริ่มต้น: Backend สร้างบัญชี `admin` เฉพาะเมื่อตั้ง `ADMIN_PIN` เป็นตัวเลข 4-6 หลักที่ถูกต้อง ถ้าไม่ตั้งจะมีเพียง warning ใน log และถ้ามีบัญชีชื่อ `admin` ที่ไม่ใช่ role admin อยู่แล้ว Backend จะไม่แตะต้อง บันทึกเพียง warning ส่วนถ้ามีบัญชี admin อยู่แล้วและตั้ง `ADMIN_PIN` ที่ถูกต้อง PIN ของ admin จะถูกเปลี่ยนเป็นค่านั้น (`configure_supabase_admin` ใน `backend/main.py`)

## ลองฟีเจอร์แจ้งปัญหาตั้งแต่ต้นจนจบ

1. เริ่ม Backend และ React ตามด้านบน (โหมด JSON)
2. เปิด `/` กด "⚑ แจ้งปัญหา" พิมพ์ข้อความ แนบรูป 1-3 รูป แล้วส่ง
3. เปิด `/login` ล็อกอิน `admin` / `9999` ระบบพาไป `/admin`
4. สลับไปแท็บ "เรื่องที่ผู้ใช้แจ้ง" ตรวจข้อความ รูป แล้วกด "ปิดเรื่อง"
5. รีเซ็ต: หยุด Backend แล้วลบ `backend/data/runtime.json` และโฟลเดอร์ `backend/data/uploads/`

## รันหลัง reverse proxy

Rate limit ใช้ IP ของ client ถ้า deploy หลัง reverse proxy ให้รัน uvicorn ด้วย `--proxy-headers --forwarded-allow-ips` ระบุ IP ของ proxy ที่เชื่อถือได้ ไม่เช่นนั้นทุกคำขอจะดูเป็น IP เดียวกัน:

```powershell
py -m uvicorn backend.main:app --port 8001 --proxy-headers --forwarded-allow-ips 10.0.0.5
```

## Build

```powershell
Set-Location frontend
npm run build
```

## เปิดใช้ Supabase

1. คัดลอก [backend/.env.example](../backend/.env.example) เป็น `backend/.env`
2. ใส่ `SUPABASE_URL` และ `SUPABASE_SERVICE_ROLE_KEY` จาก Supabase Project Settings > API
3. สร้างตาราง: เปิด Supabase Dashboard > SQL Editor วางเนื้อหา [backend/migrations/001_schema.sql](../backend/migrations/001_schema.sql) แล้วรัน (สร้าง 8 ตาราง เปิด RLS ทุกตารางโดยไม่ตั้ง policy และสร้าง bucket `report-images` แบบ private)
4. ใส่ข้อมูลตั้งต้น: `py -m backend.seed_supabase` จาก root project (ปัจจุบัน 3 สาย, 5 เส้นทาง, 6 คัน) รันซ้ำได้อย่างปลอดภัย: routes และ route_paths ถูก upsert ส่วน vehicles เป็น insert-only จึงไม่เขียนทับรถที่มีตำแหน่งหรือสถานะจริงอยู่
5. ตั้ง `ADMIN_PIN` (4-6 หลัก) ใน `backend/.env` เพื่อให้ Backend สร้างบัญชี admin ตอนเริ่มทำงาน
6. Restart FastAPI
7. ตรวจ `GET /api/health` โดยฟิลด์ `storage` ต้องเป็น `supabase`

ในโหมด Supabase Backend จะ query ตาราง `accounts` ตอนเริ่มทำงาน ถ้าเชื่อมฐานข้อมูลไม่ได้หรือยังไม่ได้รัน migration จะ fail ทันที

**คำเตือน:** `001_schema.sql` จะ drop ตารางเดิม (`routes`, `vehicles`, `drivers`, `trips`, `vehicle_locations` และตารางใหม่) ก่อนสร้างใหม่ ข้อมูลในตารางเหล่านั้นหายทั้งหมด ใช้กับฐานข้อมูลที่มีเพียงข้อมูล seed เท่านั้น

โหมด Supabase รองรับเรื่องแจ้งปัญหาแล้ว รูปเก็บใน bucket `report-images` และ FastAPI เป็นผู้อ่านส่งให้ admin เท่านั้น SQL และการเรียก supabase-py จริงยังไม่เคยรันกับ Supabase project จริง

ถ้าไม่สร้าง `backend/.env` ระบบจะใช้ไฟล์ JSON ต่อไปโดยอัตโนมัติ (`backend/data/runtime.json` ที่สร้างจาก `backend/data/seed.json` ตอนรันครั้งแรก)

## Checklist ทดสอบ Passenger

- [ ] แผนที่โหลด OpenStreetMap
- [ ] เส้นทางใช้ GeoJSON จริง
- [ ] สาย มอ แดงมีขาไป/ขากลับ
- [ ] สาย 7 ไม่สร้างเส้นขากลับปลอม
- [ ] รถ Demo เคลื่อนที่
- [ ] รถ GPS จริงไม่ถูก Simulation ทับ
- [ ] รถ Stale จางและอยู่ตำแหน่งล่าสุด
- [ ] รถ Stopped หายจากแผนที่
- [ ] ซูมแล้วไม่เด้งกลับ
- [ ] Mobile แผนที่อยู่ด้านบน
- [ ] ปุ่มตำแหน่งทำงาน

## Checklist ทดสอบ Driver

- [ ] ลงทะเบียน Username ได้
- [ ] PIN และยืนยัน PIN ต้องตรงกัน
- [ ] รถประจำตัวกรอกเองได้
- [ ] รถซ้ำ/Username ซ้ำถูกปฏิเสธ
- [ ] Login ใช้ Username + PIN
- [ ] เริ่มงานแล้วขอ Location
- [ ] ได้พิกัดแรกแล้วรถเป็น Online
- [ ] ส่ง heartbeat ต่อเนื่อง
- [ ] ทิศทางถูกตรวจจาก GPS
- [ ] หยุดงานแล้วรถเป็น Stopped

## Checklist ทดสอบ Admin

- [ ] เปิด `/admin` โดยไม่ล็อกอินแล้วเด้งไป `/login`
- [ ] Login `admin` แล้วไป `/admin`
- [ ] แท็บ "เรื่องที่ผู้ใช้แจ้ง" แสดงเรื่องใหม่และปิดเรื่องได้
- [ ] จำนวนสาย/รถถูกต้อง
- [ ] แสดงสถานะภาษาไทย
- [ ] รับ WebSocket update
- [ ] แสดงรถ Demo, Online, Stale และ Stopped ถูกต้อง

## แนวทางแก้ไขข้อมูล Demo

ข้อมูล GPS runtime ถูกเขียนลง `backend/data/runtime.json` ซึ่งอยู่ใน `.gitignore` จึงไม่ติดไปกับ commit ส่วน [backend/data/seed.json](../backend/data/seed.json) คือข้อมูลตั้งต้นที่ commit ไว้ และระบบไม่แก้ไฟล์นี้ตอนรัน หากต้องการรีเซ็ตข้อมูล Demo ให้ลบ `backend/data/runtime.json` แล้วรัน Backend ใหม่

ก่อน commit ให้ตรวจ:

```powershell
git status --short
git diff -- backend\data\seed.json
```

ถ้าต้องการเปลี่ยนข้อมูลตั้งต้นของ Demo ให้แก้ `backend/data/seed.json` (ใช้ `pin_hash` แบบ bcrypt ไม่เก็บ PIN plain text) แล้วลบ `runtime.json` เพื่อให้สร้างใหม่

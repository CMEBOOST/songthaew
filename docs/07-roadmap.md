# 7. ข้อจำกัดและ Roadmap

## ข้อจำกัดปัจจุบัน

- ใช้ไฟล์ JSON (`backend/data/seed.json` + `runtime.json`) แทนฐานข้อมูล
- โค้ดยังรองรับบัญชี JSON เก่าที่เก็บ PIN เป็น plain text (เฉพาะโหมด fallback); seed ปัจจุบันใช้ `pin_hash` แล้ว
- JWT ใช้ตรวจ `/location` และ `/status` (คนขับ) กับ `GET /api/reports`, `POST /api/reports/{id}/close` และ `GET /api/reports/{id}/images/{index}` (admin); WebSocket และ GET ข้อมูลรถ/สายเปิดสาธารณะโดยตั้งใจ
- Rate limit เก็บในหน่วยความจำ ใช้ไม่ได้ถ้ารันหลาย worker และ IP ที่เห็นอาจเป็น proxy ถ้า deploy หลัง reverse proxy
- Direction detection ยังเทียบปลายทาง/ต้นทาง ไม่ได้ map ลงทุก segment
- เวลารถมาถึงจากตำแหน่งของฉันใช้ความเร็วคงที่ประมาณ 20 กม./ชม. (แสดงเป็นช่วง 15-25 กม./ชม.) ยังไม่ใช้ความเร็วที่วัดจริง และยังไม่ได้ทดสอบบนอุปกรณ์จริง
- ไม่มีประวัติรายคัน จึงแยกรถที่ผ่านไปแล้วกับรถที่กำลังมาในจุดกำกวมของสายที่เส้นทางผ่านใกล้ตัวเองในบางจุดไม่ได้ (เช่นสาย M) ระบบจะแสดง "ไม่มีรถวิ่งมาทางนี้" แทนการเดา
- ยังไม่มี Trip entity แยกจาก Vehicle
- Auto-stop ตั้งค่าเดียวทั้งระบบ (`AUTO_STOP_SECONDS`) ยังไม่มีการแจ้งเตือนคนขับว่าถูกตัด และตัวกวาดนับเฉพาะ process เดียว
- ยังไม่มี offline queue เมื่อ Internet หลุด
- Admin ยังเป็น Monitor และรายการเรื่องที่ผู้ใช้แจ้ง ไม่ใช่ CRUD เต็มรูปแบบ
- SQL migration และ Supabase client ใหม่ยังไม่เคยรันกับ Supabase จริง ชุดทดสอบใช้ fake client ในหน่วยความจำ (`backend/tests/fake_supabase.py`)
- ยังไม่มี PWA/Background Location ที่ผ่านการทดสอบบนอุปกรณ์จริง
- ยังไม่มีการตรวจ GPS spoofing หรือรถออกนอกเส้นทางจริงจัง

## งานที่เหลือของฟีเจอร์แจ้งปัญหา / role login

### ที่เหลือหลังออกแบบ Supabase ใหม่

- รัน `001_schema.sql` และ `python -m backend.seed_supabase` กับ Supabase จริง แล้วทดสอบ flow ทั้งหมด (สมัคร, login, trip, GPS, แจ้งปัญหาพร้อมรูป, admin) เพราะตอนนี้ test ใช้เพียง fake client
- Retention ของ `vehicle_locations` (ดูความเสี่ยงด้านล่าง)

### ความเสี่ยงที่รับรู้

- ไม่มี retention ของ `vehicle_locations` (ประวัติ GPS โตไม่จำกัด)
- รูปที่แนบถูกแปลงใหม่ด้วย Pillow เพื่อตัดข้อมูลฝังในรูป (EXIF/GPS/ข้อความ) แต่ยังไม่ทดสอบกับรูปจากมือถือหลายรุ่น และรูปอนิเมชันจะเหลือเฟรมแรก
- ไม่มีนโยบายเก็บ/ลบเรื่องและรูปเก่า
- ไม่มีเพดานจำนวนเรื่องหรือพื้นที่รูปทั้งหมด (จำกัดเพียงต่อคำขอและต่อ IP)
- ยกเลิก token ฝั่งเซิร์ฟเวอร์ไม่ได้ (ออกจากระบบเพียงล้าง session ในเบราว์เซอร์ token ใช้ได้จนหมดอายุ 12 ชั่วโมง)
- Admin ใช้ PIN 4-6 หลัก ซึ่งอ่อนกว่ารหัสผ่านทั่วไป; บัญชี dev `admin` / `9999` ต้องเปลี่ยนด้วย `ADMIN_PIN` ก่อนใช้งานจริง
- Rate limit ของ `/api/reports` นับต่อ process และต่อ IP ในหน่วยความจำ (หลัง reverse proxy ต้องรัน uvicorn ด้วย `--proxy-headers --forwarded-allow-ips`)
- `register_driver` และ handler แบบ sync อื่น ๆ ยังเป็นผู้เขียน `runtime.json` จาก threadpool (การเขียนเป็น atomic แต่ไม่มี lock กันการอ่าน-แก้-เขียนซ้อนกัน)
- `os.replace` ที่สลับ `runtime.json` อาจล้มบน Windows ถ้ามีโปรเซสอื่นเปิดไฟล์ค้างอยู่ (ควรใช้ชื่อไฟล์ชั่วคราวไม่ซ้ำและ retry)

## Roadmap ที่แนะนำ

### ระยะที่ 1: ความถูกต้องและความเสถียร

1. Auto-stop — เสร็จ:
   - `stale` เมื่อเกิน 30 วินาที
   - รถ `running` ที่เงียบเกิน `AUTO_STOP_SECONDS` (ค่าเริ่มต้น 180 วินาที) ถูกตั้งเป็น `offline` โดยตัวกวาดเบื้องหลัง (ทุก 30 วินาที) ปิด trip ที่ค้าง และ broadcast `vehicle.status_updated`
   - ถ้าคนขับกลับมาส่งพิกัด รถจะ `running` ต่อเองและเริ่ม trip ใหม่
   - หน้าคนขับขอ Screen Wake Lock ระหว่างเดินรถเพื่อไม่ให้จอดับ (เบราว์เซอร์ที่รองรับ)
2. ตรวจ accuracy และกรองพิกัดผิดปกติ
3. เพิ่มการ reconnect WebSocket
4. เพิ่มสถานะ “ส่ง GPS ล่าสุดเมื่อ...”
5. ทดสอบ Driver บน Android/iOS จริง

### ระยะที่ 2: ความปลอดภัย

1. Hash PIN ด้วย bcrypt/Argon2 — เสร็จสำหรับบัญชีใหม่
2. เพิ่ม JWT expiry — เสร็จ (อายุ 12 ชั่วโมง ตั้ง `JWT_SECRET` ใน `backend/.env`)
3. ตรวจสิทธิ์คนขับกับรถทุก endpoint — เสร็จสำหรับ `/location` และ `/status`
4. Rate limit Login — เสร็จ (ล็อกหลังล้มเหลว 5 ครั้งต่อบัญชีหรือ 20 ครั้งต่อ IP ใน 5 นาที และจำกัดการสมัคร 10 ครั้งต่อ IP ใน 10 นาที; นับในหน่วยความจำของ process เดียว)
5. จำกัด CORS จาก `*` เป็น domain จริง — เสร็จ (ตั้ง `CORS_ORIGINS`; localhost ทุกพอร์ตยังอนุญาตสำหรับ dev)
6. ไม่เก็บ secret หรือ token ใน repository

### ระยะที่ 3: ฐานข้อมูล

ย้ายไป Supabase/PostgreSQL โดยแยก:

- `drivers`
- `vehicles`
- `routes`
- `trips`
- `vehicle_locations`

สถานะ: เสร็จใน Backend adapter แล้วสำหรับการสมัคร/เข้าสู่ระบบคนขับ, bcrypt PIN, การเปิด-ปิด trip และประวัติ GPS; ขั้นถัดไปคือเพิ่มการยืนยัน access token กับ endpoint ที่แก้ไขข้อมูล และย้ายบัญชีเก่าอย่างเป็นทางการ

อัปเดต 2026-10-26: ออกแบบ schema ใหม่เป็น 8 ตาราง (`accounts`, `routes`, `route_paths`, `vehicles`, `trips`, `vehicle_locations`, `reports`, `report_images`) ดู `backend/migrations/001_schema.sql` และ `docs/superpowers/specs/2026-10-26-database-schema-redesign-design.md`

ควรให้ FastAPI เป็นศูนย์กลางการตรวจสิทธิ์และประมวลผล GPS

### ระยะที่ 4: ฟังก์ชันขนส่งจริง

1. แยก Trip จาก Vehicle
2. ETA จากระยะทางตาม GeoJSON และความเร็วเฉลี่ย
3. ตรวจรถออกนอกเส้นทาง
4. ประวัติการเดินรถ
5. แจ้งเตือนรถใกล้ถึง/หยุดบริการ

### งานต่อเนื่อง: เวลาที่รถจะมาถึงจากตำแหน่งของฉัน — เสร็จ (26 ตุลาคม 2026)

- ฉายตำแหน่งผู้โดยสารและตำแหน่งรถลงบนเส้นทางใน `route_paths` เพื่อได้ระยะสะสมตามเส้นทาง
- นับเฉพาะรถที่กำลังมุ่งหน้าเข้าหาผู้โดยสารในทิศทางเดียวกัน (รถที่ผ่านไปแล้วไม่นับ)
- ใช้ความเร็วคงที่ประมาณ 20 กม./ชม. เป็นข้อสันนิษฐานเริ่มต้น ต้องปรับตามค่าที่วัดจริง
- แสดงเป็นช่วง เช่น "ประมาณ 3-5 นาที"
- คำนวณในเบราว์เซอร์ ไม่เพิ่มตารางหรือคอลัมน์ใหม่
- ต้องรองรับกรณีผู้ใช้ไม่อนุญาตตำแหน่ง และสาย M ที่เส้นทางเฉียดตัวเอง

สถานะ: ทำแล้ว แสดงบนการ์ดสายเฉพาะหลังผู้ใช้แชร์ตำแหน่ง ทั้งสองทิศทางของแต่ละสาย (ค่าคงที่อยู่ใน `frontend/src/lib/eta.ts`) ข้อจำกัดที่เหลืออยู่ในรายการข้อจำกัดปัจจุบันด้านบน

### ระยะที่ 5: Admin และการใช้งานจริง

1. Admin CRUD สาย รถ และคนขับ
2. อนุมัติ/ระงับบัญชีคนขับ
3. รายงานและ export
4. PWA สำหรับ Driver
5. Monitoring, logging และ backup

## Definition of Done สำหรับ Production

- ไม่มี plain-text PIN
- มีฐานข้อมูลและ migration
- มี auth/authorization ครบ
- มี auto-stop และ heartbeat ที่ทดสอบแล้ว
- มี test สำหรับ API และ state transition
- ทดสอบมือถือจริง
- มี error monitoring และ backup
- มีเอกสาร deployment และ rollback

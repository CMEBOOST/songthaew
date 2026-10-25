# 7. ข้อจำกัดและ Roadmap

## ข้อจำกัดปัจจุบัน

- ใช้ไฟล์ JSON (`backend/data/seed.json` + `runtime.json`) แทนฐานข้อมูล
- โค้ดยังรองรับบัญชี JSON เก่าที่เก็บ PIN เป็น plain text (เฉพาะโหมด fallback); seed ปัจจุบันใช้ `pin_hash` แล้ว
- JWT ใช้ตรวจเฉพาะ `/location` และ `/status`; WebSocket และ GET เปิดสาธารณะโดยตั้งใจ
- Rate limit เก็บในหน่วยความจำ ใช้ไม่ได้ถ้ารันหลาย worker และ IP ที่เห็นอาจเป็น proxy ถ้า deploy หลัง reverse proxy
- Direction detection ยังเทียบปลายทาง/ต้นทาง ไม่ได้ map ลงทุก segment
- ETA ยังเป็นการประมาณเบื้องต้น ไม่ใช่ route distance + speed จริงเต็มรูปแบบ
- ยังไม่มี Trip entity แยกจาก Vehicle
- Auto-stop ตั้งค่าเดียวทั้งระบบ (`AUTO_STOP_SECONDS`) ยังไม่มีการแจ้งเตือนคนขับว่าถูกตัด และตัวกวาดนับเฉพาะ process เดียว
- ยังไม่มี offline queue เมื่อ Internet หลุด
- Admin ยังเป็น Monitor ไม่ใช่ CRUD เต็มรูปแบบ
- ยังไม่มี PWA/Background Location ที่ผ่านการทดสอบบนอุปกรณ์จริง
- ยังไม่มีการตรวจ GPS spoofing หรือรถออกนอกเส้นทางจริงจัง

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

ควรให้ FastAPI เป็นศูนย์กลางการตรวจสิทธิ์และประมวลผล GPS

### ระยะที่ 4: ฟังก์ชันขนส่งจริง

1. แยก Trip จาก Vehicle
2. ETA จากระยะทางตาม GeoJSON และความเร็วเฉลี่ย
3. ตรวจรถออกนอกเส้นทาง
4. ประวัติการเดินรถ
5. แจ้งเตือนรถใกล้ถึง/หยุดบริการ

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

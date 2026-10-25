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
- Driver: `http://127.0.0.1:5173/driver`
- Admin: `http://127.0.0.1:5173/admin`

## ทดสอบอัตโนมัติ

จาก root project:

```powershell
py -m pip install -r backend\requirements-dev.txt
py -m pytest -q
```

## Build

```powershell
Set-Location frontend
npm run build
```

## เปิดใช้ Supabase

1. คัดลอก [backend/.env.example](../backend/.env.example) เป็น `backend/.env`
2. ใส่ `SUPABASE_URL` และ `SUPABASE_SERVICE_ROLE_KEY` จาก Supabase Project Settings > API
3. Restart FastAPI
4. ตรวจ `GET /api/health` โดยฟิลด์ `storage` ต้องเป็น `supabase`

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

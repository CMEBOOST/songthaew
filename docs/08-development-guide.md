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

ถ้าไม่สร้าง `backend/.env` ระบบจะใช้ `data.json` ต่อไปโดยอัตโนมัติ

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

อย่าแก้หรือ commit ข้อมูล GPS runtime โดยไม่ตั้งใจ เพราะ [backend/data.json](../backend/data.json) ถูกอัปเดตจากการทดสอบ Driver ได้

ก่อน commit ให้ตรวจ:

```powershell
git status --short
git diff -- backend\data.json
```

หากต้องการเก็บข้อมูล Demo ที่สะอาด ควรแยก seed file ออกจาก runtime data ในงานระยะถัดไป

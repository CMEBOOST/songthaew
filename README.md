# Songthaew Ubon Live

เอกสารโครงการฉบับเต็มอยู่ที่ [docs/](./docs/) โดยมีภาพรวมระบบ สถาปัตยกรรม User Flow แนวทาง UX/UI ระบบ GPS/Simulation ประวัติการพัฒนา และ Roadmap

## เริ่ม Backend Demo

ต้องใช้ Python 3.10 ขึ้นไป:

```powershell
py -m pip install -r backend\requirements.txt
py -m uvicorn backend.main:app --reload --port 8001
```

Backend รองรับ Supabase ผ่าน [backend/.env.example](./backend/.env.example) และจะ fallback ไปใช้ [backend/data.json](./backend/data.json) หากยังไม่ได้ตั้งค่า credentials

เปิด API docs ได้ที่ `http://127.0.0.1:8001/docs` และเปิด [admin.html](./admin.html) ผ่านเว็บเซิร์ฟเวอร์เดิม

เปิดหน้า Driver ได้ที่ [driver.html](./driver.html) ผ่านเว็บเซิร์ฟเวอร์เดิม

## React Frontend

Frontend ใหม่อยู่ที่ [frontend/](./frontend/) และใช้ React, Vite, TypeScript, React Router และ React-Leaflet

```powershell
cd frontend
npm install
npm run dev
```

เปิด `http://127.0.0.1:5173/` สำหรับหน้า User, `/driver` สำหรับหน้า Driver และ `/admin` สำหรับหน้า Admin

## API หลัก

- `GET /api/health` ตรวจสอบสถานะระบบ
- `GET /api/routes` รายการสายรถ
- `GET /api/vehicles` รายการรถและตำแหน่งล่าสุด
- `POST /api/vehicles/{vehicle_id}/location` รับ GPS จากคนขับ
- `POST /api/vehicles/{vehicle_id}/status` เริ่ม/หยุดการเดินรถ

ระบบจะตรวจขาไป/ขากลับจากตำแหน่ง GPS เทียบกับต้นทางและปลายทางใน GeoJSON โดยคนขับไม่ต้องเลือกทิศทางเอง
- `POST /api/auth/driver` Login คนขับด้วย username + PIN Demo (`driver` / `1234`)
- `POST /api/auth/driver/register` ลงทะเบียนคนขับและสร้าง/ผูกรถประจำตัวจากเลขรถที่กรอกเอง
- `WS /ws` กระจายการอัปเดตตำแหน่งแบบ realtime

ข้อมูล Demo อยู่ที่ [backend/data.json](./backend/data.json) และจะถูกอัปเดตเมื่อส่งตำแหน่ง GPS

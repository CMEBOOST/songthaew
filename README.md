# Songthaew Ubon Live

เอกสารโครงการฉบับเต็มอยู่ที่ [docs/](./docs/) โดยมีภาพรวมระบบ สถาปัตยกรรม User Flow แนวทาง UX/UI ระบบ GPS/Simulation ประวัติการพัฒนา และ Roadmap

## โครงสร้างโฟลเดอร์

```text
backend/
  main.py            แอป FastAPI และ endpoint (uvicorn backend.main:app)
  schemas.py auth.py ratelimit.py geometry.py realtime.py storage.py reports.py bodylimit.py
  data/
    routes/          GeoJSON เส้นทาง (แหล่งเดียว ให้บริการผ่าน API)
    seed.json        ข้อมูล Demo เริ่มต้น (runtime.json และ uploads/ สร้างตอนรัน, อยู่ใน .gitignore)
  tests/             ชุดทดสอบ pytest
  .env.example       ตัวอย่างค่าตั้ง Backend
frontend/
  .env.example       ตัวอย่างค่าตั้ง Frontend (VITE_API_URL)
  src/
    App.tsx          Router
    pages/           UserPage, DriverPage, AdminPage
    components/ hooks/ lib/ types.ts
docs/                เอกสารโครงการ
```

## เริ่ม Backend Demo

ต้องใช้ Python 3.10 ขึ้นไป:

```powershell
py -m pip install -r backend\requirements.txt
py -m uvicorn backend.main:app --reload --port 8001
```

Backend รองรับ Supabase ผ่าน [backend/.env.example](./backend/.env.example) และจะ fallback ไปใช้ไฟล์ JSON ใน `backend/data/` หากยังไม่ได้ตั้งค่า credentials

คัดลอก `backend/.env.example` เป็น `backend/.env` เพื่อตั้งค่า (SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, JWT_SECRET, CORS_ORIGINS, AUTO_STOP_SECONDS, ADMIN_PIN)

เปิด API docs ได้ที่ `http://127.0.0.1:8001/docs`

## React Frontend

Frontend ใหม่อยู่ที่ [frontend/](./frontend/) และใช้ React, Vite, TypeScript, React Router และ React-Leaflet

```powershell
cd frontend
npm install
npm run dev
```

URL ของ API อ่านจาก `VITE_API_URL` ตาม [frontend/.env.example](./frontend/.env.example) (ค่าเริ่มต้น `http://127.0.0.1:8001`)

เปิด `http://127.0.0.1:5173/` สำหรับหน้า User, `/login` สำหรับเข้าสู่ระบบ (ทุก role), `/driver` สำหรับหน้า Driver และ `/admin` สำหรับหน้า Admin

## เข้าสู่ระบบ

ทุก role ล็อกอินที่ `/login` ด้วย username + PIN แล้วระบบพาไป `/driver` หรือ `/admin` ตาม role

- คนขับ Demo: `driver` / `1234`
- Admin (เฉพาะพัฒนา): `admin` / `9999` ตั้ง `ADMIN_PIN` ใน `backend/.env` เพื่อเปลี่ยน
- ลงทะเบียนสร้างได้เฉพาะบัญชีคนขับ

## ทดสอบ

```powershell
py -m pip install -r backend\requirements-dev.txt
py -m pytest -q
```

## API หลัก

- `GET /api/health` ตรวจสอบสถานะระบบ
- `GET /api/routes` รายการสายรถ
- `GET /api/vehicles` รายการรถและตำแหน่งล่าสุด
- `POST /api/vehicles/{vehicle_id}/location` รับ GPS จากคนขับ
- `POST /api/vehicles/{vehicle_id}/status` เริ่ม/หยุดการเดินรถ

ระบบจะตรวจขาไป/ขากลับจากตำแหน่ง GPS เทียบกับต้นทางและปลายทางใน GeoJSON โดยคนขับไม่ต้องเลือกทิศทางเอง
- `POST /api/auth/driver` Login คนขับด้วย username + PIN Demo (`driver` / `1234`)
- `POST /api/auth/driver/register` ลงทะเบียนคนขับและสร้าง/ผูกรถประจำตัวจากเลขรถที่กรอกเอง
- `POST /api/reports` ผู้ใช้ส่งเรื่องแจ้งปัญหา (สาธารณะ, ข้อความ + รูปได้ถึง 3 รูป)
- `GET /api/reports?status=new|closed|all` Admin ดูรายการเรื่องที่แจ้ง
- `POST /api/reports/{id}/close` Admin ปิดเรื่อง
- `GET /api/reports/{id}/images/{index}` Admin ดูรูปแนบ
- `WS /ws` กระจายการอัปเดตตำแหน่งแบบ realtime

`POST /api/auth/driver` ตอบ `role` (`driver` หรือ `admin`) และ `expires_in` ด้วย ฟีเจอร์แจ้งปัญหาทำงานทั้งโหมด JSON และ Supabase (โหมด Supabase เก็บรูปใน bucket private `report-images` และทดสอบกับ fake client เท่านั้น ยังไม่เคยทดสอบกับ Supabase project จริง)

ข้อมูล Demo เริ่มต้นอยู่ที่ [backend/data/seed.json](./backend/data/seed.json) (commit ไว้ใน repo และไม่ถูกแก้ตอนรัน) เมื่อรัน Backend ครั้งแรกระบบจะคัดลอกเป็น `backend/data/runtime.json` ซึ่งถูกอัปเดตเมื่อส่งตำแหน่ง GPS ไฟล์นี้อยู่ใน `.gitignore` ลบทิ้งเพื่อรีเซ็ตข้อมูล Demo ได้

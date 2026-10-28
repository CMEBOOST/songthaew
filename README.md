# Songthaew Ubon Live

ระบบติดตามรถสองแถวประจำทางในจังหวัดอุบลราชธานีแบบใกล้เคียงเรียลไทม์ ผู้โดยสารดูตำแหน่งรถ เส้นทาง จุดสำคัญ และเวลาที่รถจะมาถึงตำแหน่งของตัวเอง คนขับแชร์ GPS จากมือถือ ส่วนผู้ดูแลระบบอนุมัติคนขับ จัดการรถ และตรวจเรื่องที่ผู้ใช้แจ้ง

เอกสารโครงการฉบับเต็มอยู่ที่ [docs/](./docs/) โดยมีภาพรวมระบบ สถาปัตยกรรม User Flow แนวทาง UX/UI ระบบ GPS/Simulation ประวัติการพัฒนา Roadmap และคู่มือพัฒนา

## ฟีเจอร์หลัก

| ผู้ใช้ | ทำอะไรได้ |
|---|---|
| ผู้โดยสาร (`/`) | ดูรถและเส้นทางบนแผนที่ ค้นหาสาย ใช้ตำแหน่งของฉันเพื่อดูเวลารถมาถึง เปิดชั้น "จุดสำคัญ" แจ้งปัญหาพร้อมรูป |
| คนขับ (`/driver`) | สมัคร รอ admin อนุมัติ เข้าสู่ระบบ เริ่ม/หยุดวิ่งและแชร์ GPS ระบบตรวจขาไป/ขากลับให้เอง |
| ผู้ดูแล (`/admin`) | ภาพรวมระบบ อนุมัติ/ระงับคนขับ ปิดใช้/เปิดใช้รถ ดูผู้เข้าชม ตรวจเรื่องที่ผู้ใช้แจ้ง |

## โครงสร้างโฟลเดอร์

```text
backend/
  main.py             แอป FastAPI และ endpoint (uvicorn backend.main:app)
  schemas.py          Pydantic models
  auth.py             JWT และตรวจบัญชีทุกคำขอ
  admin_accounts.py   กฎการเปลี่ยนสถานะบัญชีคนขับของ admin
  ratelimit.py        จำกัดจำนวนครั้ง (ในหน่วยความจำ)
  geometry.py         หาไฟล์เส้นทางและตรวจทิศทาง
  landmarks.py        อ่านไฟล์จุดสำคัญ
  visits.py           สรุปจำนวนผู้เข้าชม
  reports.py bodylimit.py   เรื่องแจ้งปัญหาและรูปแนบ
  realtime.py         WebSocket
  storage.py          Storage adapter (Supabase หรือไฟล์ JSON)
  seed_supabase.py    ใส่ข้อมูลตั้งต้นลง Supabase
  migrations/         SQL 001-005 และ README
  data/
    routes/           GeoJSON เส้นทาง 3 สาย (แหล่งเดียว ให้บริการผ่าน API)
    landmarks/        landmarks.geojson (จุดสำคัญ 12 จุด) และไฟล์ตัวอย่าง
    seed.json         ข้อมูล Demo เริ่มต้น (runtime.json และ uploads/ สร้างตอนรัน, อยู่ใน .gitignore)
  tests/              ชุดทดสอบ pytest
  .env.example        ตัวอย่างค่าตั้ง Backend
frontend/
  .env.example        ตัวอย่างค่าตั้ง Frontend (VITE_API_URL)
  src/
    App.tsx           Router
    pages/            UserPage, LoginPage, DriverPage, AdminPage
    components/       map, icons, LandmarkLayer, RouteEta, ReportDialog, WaitingApproval, ... และ admin/
    hooks/ lib/       ข้อมูลรถ/สาย, ETA, session, ฟังก์ชันช่วยของ admin พร้อมเทสต์
    App.css types.ts
docs/                 เอกสารโครงการ
```

## เริ่ม Backend

ต้องใช้ Python 3.10 ขึ้นไป จาก root project:

```powershell
py -m pip install -r backend\requirements.txt
py -m uvicorn backend.main:app --reload --port 8001
```

(ถ้าใช้ virtual environment ให้เรียกผ่าน `.venv\Scripts\python.exe -m ...` แทน `py -m ...`)

เปิด API docs ได้ที่ `http://127.0.0.1:8001/docs` และตรวจสถานะที่ `/api/health` (ฟิลด์ `storage` บอกว่าเป็น `json` หรือ `supabase`)

### โหมดเก็บข้อมูล

| โหมด | เมื่อไหร่ | เก็บที่ไหน |
|---|---|---|
| JSON | ไม่มี `backend/.env` (ค่าเริ่มต้น เหมาะกับพัฒนา) | `backend/data/runtime.json` สร้างจาก `seed.json` ตอนรันครั้งแรก ลบทิ้งเพื่อรีเซ็ต |
| Supabase | ตั้ง `SUPABASE_URL` และ `SUPABASE_SERVICE_ROLE_KEY` | ตารางใน Supabase (ต้องรัน migration 001-005 และ seed ก่อน) และรูปแจ้งปัญหาใน bucket private `report-images` |

คัดลอก [backend/.env.example](./backend/.env.example) เป็น `backend/.env` เพื่อตั้งค่า ห้าม commit ไฟล์ `.env` ตัวแปรที่ Backend อ่านทั้งหมด:

| ตัวแปร | ความหมาย | ค่าเริ่มต้น |
|---|---|---|
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | เปิดโหมด Supabase (ต้องตั้งคู่กัน, key ใช้เฉพาะ Backend) | ไม่ตั้ง = โหมด JSON |
| `JWT_SECRET` | กุญแจเซ็น token | สุ่มใหม่ทุกครั้งที่เริ่ม (ทุกคนต้อง login ใหม่) |
| `CORS_ORIGINS` | origin ของ Frontend ที่ deploy (คั่นด้วย `,`) localhost ทุกพอร์ตอนุญาตเสมอ | ว่าง |
| `ADMIN_PIN` | PIN 4-6 หลักของบัญชี `admin` ใช้ตอน Backend เริ่ม (โหมด Supabase ต้องตั้งเพื่อสร้าง admin) | โหมด JSON ใช้ `9999` พร้อม warning |
| `AUTO_STOP_SECONDS` | รถ `running` ที่เงียบเกินกี่วินาทีถูกตั้งเป็น `offline` | 180 |
| `LOCATION_RETENTION_DAYS` | เก็บประวัติ GPS กี่วัน (เฉพาะ Supabase) | 30 |
| `REPORT_RETENTION_DAYS` | เก็บเรื่องแจ้งปัญหาที่ปิดแล้วกี่วัน | 90 |
| `VISIT_RETENTION_DAYS` | เก็บข้อมูลผู้เข้าชมรายวันกี่วัน | 180 |
| `ADMIN_LOG_RETENTION_DAYS` | เก็บบันทึกการกระทำของ admin กี่วัน | 365 |

ตัวแปร `*_RETENTION_DAYS` ตั้งเป็น `0` เพื่อปิดการลบส่วนนั้น `.env.example` ยังไม่มีตัวแปรกลุ่มนี้ (เพิ่มเองใน `backend/.env` ได้) รายละเอียดอยู่ใน [คู่มือพัฒนา](./docs/08-development-guide.md)

## React Frontend

Frontend อยู่ที่ [frontend/](./frontend/) ใช้ React, Vite, TypeScript, React Router และ React-Leaflet

```powershell
cd frontend
npm install
npm run dev
```

URL ของ API อ่านจาก `VITE_API_URL` ตาม [frontend/.env.example](./frontend/.env.example) (ค่าเริ่มต้น `http://127.0.0.1:8001`) เปิด `http://127.0.0.1:5173/` สำหรับหน้าผู้โดยสาร, `/login` สำหรับเข้าสู่ระบบ (ทุก role), `/driver` สำหรับคนขับ และ `/admin` สำหรับผู้ดูแล

## จำลองการวิ่งของรถ (Real GPS Route Simulator)

ทดสอบการรับ-ส่งพิกัด GPS เสมือนมีคนขับรถวิ่งจริงบนถนน โดยจะอ่านพิกัดจาก GeoJSON และยิงคำขอ POST /api/vehicles/{id}/location เข้า Backend:

`powershell
# รันจำลองพร้อมกันทุกสาย (M-01, 7-01, 3-01)
.venv\Scripts\python.exe -m backend.simulator --all

# หรือจำลองเฉพาะคันที่ต้องการ
.venv\Scripts\python.exe -m backend.simulator --vehicle M-01 --speed 35 --interval 2.0
`

## เข้าสู่ระบบ

ทุก role ล็อกอินที่ `/login` ด้วย username + PIN แล้วระบบพาไป `/driver` หรือ `/admin` ตาม role

- โหมด JSON มีบัญชีพัฒนา: คนขับ `driver` / `1234` และ admin `admin` / `9999` (เปลี่ยน PIN admin ด้วย `ADMIN_PIN`)
- โหมด Supabase ไม่มีบัญชีเริ่มต้น: admin ถูกสร้างจาก `ADMIN_PIN` ตอน Backend เริ่ม
- ลงทะเบียนสร้างได้เฉพาะบัญชีคนขับ และบัญชีใหม่มีสถานะ `pending` ต้องรอ admin อนุมัติก่อนจึงขับได้
- ก่อน deploy ต้องเปลี่ยน `ADMIN_PIN` และไม่ให้มีบัญชีตัวอย่างในฐานข้อมูลจริง

## ทดสอบ

```powershell
py -m pip install -r backend\requirements-dev.txt
py -m pytest -q
Set-Location frontend
npm test
npm run lint
npm run build
```

ผลล่าสุด (27 ตุลาคม 2026): backend 599 ผ่าน 3 ข้าม, frontend 251 ตัวใน 17 ไฟล์, build ผ่าน, lint มีคำเตือนเดิม 3 ข้อ ไม่มีข้อผิดพลาด

## API หลัก

สาธารณะ:

- `GET /api/health` ตรวจสถานะระบบ
- `GET /api/routes` รายการสายรถ
- `GET /api/routes/{route_id}/geometry/{direction}` เส้นทาง GeoJSON (`outbound` หรือ `inbound`)
- `GET /api/vehicles` รถที่ใช้งานอยู่และตำแหน่งล่าสุด (ไม่รวมรถที่ admin ปิดใช้)
- `GET /api/landmarks` จุดสำคัญบนแผนที่
- `POST /api/reports` ผู้ใช้ส่งเรื่องแจ้งปัญหา (ข้อความ + รูปได้ถึง 3 รูป)
- `POST /api/visits` นับผู้เข้าชม (ไม่มี API สาธารณะที่คืนตัวเลข)
- `WS /ws` กระจายการอัปเดตตำแหน่งแบบ realtime

บัญชีและคนขับ:

- `POST /api/auth/driver` เข้าสู่ระบบทุก role ตอบ `access_token`, `role`, `expires_in` (บัญชีรออนุมัติ/ถูกระงับตอบ 403 พร้อม `code` เป็น `account_pending` หรือ `account_suspended`)
- `POST /api/auth/driver/register` ลงทะเบียนคนขับ (ได้สถานะ `pending`)
- `GET /api/vehicles/{vehicle_id}/self` คนขับดูสถานะรถตัวเอง
- `POST /api/vehicles/{vehicle_id}/location` รับ GPS จากคนขับ (ระบบตรวจขาไป/ขากลับเอง)
- `POST /api/vehicles/{vehicle_id}/status` เริ่ม/หยุดการเดินรถ (รถที่ถูกปิดใช้ตอบ 409 `vehicle_disabled`)

Admin (ต้องใช้ token role `admin`):

- `GET /api/admin/drivers?status=`, `POST /api/admin/drivers/{id}/approve|reject|suspend|reactivate|vehicle|pin`
- `GET /api/admin/vehicles?state=`, `POST /api/admin/vehicles/{id}/disable|enable`
- `GET /api/admin/visits` สรุปผู้เข้าชม และ `GET /api/admin/log` กิจกรรมล่าสุด
- `GET /api/reports?status=new|closed|all`, `POST /api/reports/{id}/close`, `GET /api/reports/{id}/images/{index}`

ข้อมูล Demo เริ่มต้นอยู่ที่ [backend/data/seed.json](./backend/data/seed.json) (3 สาย 6 คัน commit ไว้ใน repo และไม่ถูกแก้ตอนรัน) เมื่อรัน Backend โหมด JSON ครั้งแรกระบบจะคัดลอกเป็น `backend/data/runtime.json` ซึ่งถูกอัปเดตเมื่อส่งตำแหน่ง GPS ไฟล์นี้อยู่ใน `.gitignore` ลบทิ้งเพื่อรีเซ็ตข้อมูล Demo ได้

# 2. สถาปัตยกรรมและโครงสร้างระบบ

## ภาพรวม

```text
Passenger React ─────┐
                     ├── HTTP API ── FastAPI ── Storage adapter ── Supabase
Driver React ────────┘                    │                       └─ JSON fallback
                                         └── WebSocket /ws
                                              │
Admin React ──────────────────────────────────┘
```

## Frontend

ตำแหน่ง: [frontend/](../frontend/)

- `frontend/src/main.tsx` เป็น entry point
- `frontend/src/App.tsx` เป็น Router เท่านั้น
- `frontend/src/pages/` หน้า `UserPage.tsx`, `LoginPage.tsx`, `DriverPage.tsx`, `AdminPage.tsx`
- `frontend/src/components/` `map.tsx` (องค์ประกอบแผนที่), `SimplePage.tsx`, `RequireRole.tsx` (เด้งไป `/login` ถ้าไม่มี session ที่ตรง role), `SessionNav.tsx` (ลิงก์ "เข้าสู่ระบบ" หรือลิงก์หน้าหลักของ role + ออกจากระบบ), `ReportDialog.tsx` (ฟอร์มแจ้งปัญหา) และ `ReportsPanel.tsx` (รายการเรื่องที่ผู้ใช้แจ้งในหน้า Admin)
- `frontend/src/hooks/` `useTransitData.ts` (โหลดข้อมูลรถ/สาย + WebSocket), `useRouteGeometries.ts` (โหลด GeoJSON จาก API), `useLogout.ts` และ `useWakeLock.ts`
- `frontend/src/lib/` `api.ts`, `geo.ts`, `demoData.ts`, `mapIcons.ts`, `session.ts` (session ใน `localStorage` คีย์ `songthaew.session` อายุ 12 ชั่วโมง และข้อความแจ้งเตือนใน `sessionStorage`) และ `reports.ts` (เรียก API แจ้งปัญหา)
- `frontend/src/types.ts` ชนิดข้อมูลร่วม
- `frontend/src/App.css` เป็น style หลักของ React
- URL ของ API อ่านจาก `VITE_API_URL` (ดู `frontend/.env.example`, ค่าเริ่มต้น `http://127.0.0.1:8001`)
- GeoJSON เส้นทางอยู่ที่ `backend/data/routes/` และ browser โหลดผ่าน `GET /api/routes/{route_id}/geometry/{direction}`

Routes:

| Route | หน้าที่ |
|---|---|
| `/` | หน้าผู้โดยสารและแผนที่ (มีปุ่มแจ้งปัญหา) |
| `/login` | Login/Register หน้าเดียวสำหรับทุก role |
| `/driver` | ควบคุม GPS (ต้องมี session role `driver` ไม่งั้นเด้งไป `/login`) |
| `/admin` | Monitor รถ และรายการเรื่องที่ผู้ใช้แจ้ง (ต้องมี session role `admin`) |

Libraries:

- React
- TypeScript
- Vite
- React Router
- Leaflet
- React-Leaflet

## Backend

ตำแหน่ง: [backend/](../backend/) (entry point `uvicorn backend.main:app`)

โมดูล:

| ไฟล์ | หน้าที่ |
|---|---|
| `main.py` | สร้างแอป FastAPI, CORS และ endpoint ทั้งหมด |
| `schemas.py` | Pydantic models ของ request/response |
| `auth.py` | สร้างและตรวจ JWT (อายุ 12 ชั่วโมง, มี role `driver`/`admin`) |
| `ratelimit.py` | จำกัดจำนวนครั้ง Login/ลงทะเบียน/ส่งเรื่องแจ้งปัญหา |
| `reports.py` | ค่าคงที่และฟังก์ชันของเรื่องแจ้งปัญหา (ตรวจชนิดรูปจากเนื้อไฟล์, label อุปกรณ์, รูปแบบที่ส่งให้ Admin) |
| `bodylimit.py` | middleware ตัด `POST /api/reports` ที่ใหญ่เกิน `MAX_REQUEST_BYTES` (16 MB = 3 × 5 MB + 1 MB) ด้วย 413 ก่อน parser เก็บลงดิสก์ |
| `geometry.py` | หาไฟล์ GeoJSON ของเส้นทางและตรวจทิศทางขาไป/ขากลับ |
| `realtime.py` | จัดการ WebSocket และ broadcast |
| `storage.py` | Supabase หรือ JSON (`data/runtime.json` สร้างจาก `data/seed.json`) |
| `data/routes/` | GeoJSON เส้นทาง (แหล่งเดียว) |
| `data/uploads/` | รูปแนบของเรื่องแจ้งปัญหา (สร้างตอนรัน, ไม่ commit) |
| `tests/` | ชุดทดสอบ pytest |

FastAPI ให้บริการ:

| Method | Endpoint | หน้าที่ |
|---|---|---|
| GET | `/api/health` | ตรวจสุขภาพระบบ |
| GET | `/api/routes` | รายการสายรถ |
| GET | `/api/vehicles` | รถและพิกัดล่าสุด |
| POST | `/api/vehicles/{vehicle_id}/location` | รับ GPS |
| POST | `/api/vehicles/{vehicle_id}/status` | เริ่ม/หยุดรถ |
| POST | `/api/auth/driver` | Login (username + PIN) ตอบ `access_token`, `role` (`driver` หรือ `admin`) และ `expires_in` (วินาที) |
| POST | `/api/auth/driver/register` | ลงทะเบียนคนขับ (สร้างได้เฉพาะ role `driver`) |
| POST | `/api/reports` | ผู้ใช้ส่งเรื่องแจ้งปัญหา (สาธารณะ, multipart: `message`, `route_id`, `page`, `images`) |
| GET | `/api/reports?status=new\|closed\|all` | Admin: รายการเรื่องที่แจ้ง |
| POST | `/api/reports/{id}/close` | Admin: ปิดเรื่อง |
| GET | `/api/reports/{id}/images/{index}` | Admin: ดูรูปแนบ |
| WS | `/ws` | Broadcast เหตุการณ์รถ |

## ข้อมูลปัจจุบัน

ข้อมูลในโหมด JSON แยกเป็น 2 ไฟล์ใน `backend/data/`: [seed.json](../backend/data/seed.json) คือข้อมูลตั้งต้นที่ commit ไว้และไม่ถูกแก้ตอนรัน ส่วน `runtime.json` คือไฟล์ที่ Backend อ่านและเขียนจริง ถูกสร้างจาก seed ตอนอ่านครั้งแรกถ้ายังไม่มี และอยู่ใน `.gitignore` (ลบทิ้งเพื่อรีเซ็ตข้อมูล Demo) ข้อมูลประกอบด้วย:

- `routes`: รายละเอียดสายและชื่อไฟล์ GeoJSON (โหมด JSON); โหมด Supabase เก็บ GeoJSON ไว้ในตาราง `route_paths` แทน
- `vehicles`: รถ ทิศทาง สถานะ พิกัด และเวลาส่งล่าสุด
- `drivers`: บัญชีคนขับและรถประจำตัว รวมบัญชี `admin` (field `role`; ในโหมด Supabase คือตาราง `accounts`)
- `reports`: เรื่องที่ผู้ใช้แจ้ง

รูปที่แนบกับเรื่องแจ้งปัญหาเก็บเป็นไฟล์ที่ `backend/data/uploads/<report_id>/<index>.<ext>` (อยู่ใน `.gitignore`) โหมด Supabase เก็บเรื่องใน `reports`/`report_images` และรูปใน Storage bucket แบบ private `report-images` (ทดสอบด้วย fake client เท่านั้น ยังไม่เคยทดสอบกับ Supabase จริง) การเขียน `runtime.json` ทำแบบ atomic (เขียนไฟล์ชั่วคราวแล้วสลับทับ)

ระบบมี [backend/storage.py](../backend/storage.py) เป็น Storage adapter:

- ถ้ามี `SUPABASE_URL` และ `SUPABASE_SERVICE_ROLE_KEY` จะอ่าน routes/route_paths/vehicles/accounts จาก Supabase และเขียนสถานะรถกลับ Supabase
- การสมัครคนขับเก็บ PIN เป็น bcrypt hash ใน `accounts.pin_hash` ส่วนข้อมูล JSON เก่าที่ยังมี `pin` รองรับเพื่อการ fallback ชั่วคราว
- เมื่อรถเริ่มวิ่ง ระบบจะสร้าง `trips` แบบ running เพียงหนึ่งรายการต่อรถ; ทุกพิกัด GPS จะถูกบันทึกใน `vehicle_locations` และการหยุดรถจะปิด trip
- ถ้ายังไม่มี environment จะ fallback ไป `runtime.json` (สร้างจาก `seed.json`) เพื่อให้ Demo เดิมยังทำงานได้
- Service Role Key ใช้เฉพาะ Backend และห้ามนำไปไว้ใน Frontend

`runtime.json` เหมาะกับ Demo แต่ยังไม่เหมาะกับผู้ใช้หลายคนพร้อมกันหรือประวัติข้อมูลจำนวนมาก

## หลักการไหลของข้อมูล GPS

1. Driver เรียก `navigator.geolocation.watchPosition`
2. ส่ง latitude, longitude และ accuracy ไป FastAPI
3. Backend ตรวจทิศทางจากจุดต้นทาง/ปลายทางใน GeoJSON
4. Backend บันทึกพิกัดและเวลาล่าสุด
5. Backend Broadcast `vehicle.location_updated`
6. Passenger/Admin รับ WebSocket และอัปเดตหน้าจอ
7. Driver ส่ง heartbeat พิกัดล่าสุดซ้ำทุก 10 วินาทีระหว่างเปิดงาน

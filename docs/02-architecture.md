# 2. สถาปัตยกรรมและโครงสร้างระบบ

## ภาพรวม

```text
Passenger React ─────┐
Driver React ────────┼── HTTP API ── FastAPI ── Storage adapter ──┬─ Supabase (PostgreSQL + Storage)
Admin React ─────────┘                  │                         └─ JSON fallback (backend/data/runtime.json)
                                        └── WebSocket /ws ── broadcast ไปทุกหน้า
```

- ทุกหน้าเรียก FastAPI ผ่าน `fetch` ธรรมดา (`frontend/src/lib/api.ts`) ไม่ใช้ axios หรือ TanStack Query
- ข้อมูลรถ realtime มาจาก 2 ทางพร้อมกัน: WebSocket `/ws` (event `vehicle.location_updated` / `vehicle.status_updated`) และการดึง `GET /api/vehicles` ซ้ำทุก 5 วินาที เพื่อรองรับกรณี WebSocket หลุด หน้าเว็บเชื่อมต่อ WebSocket ใหม่เองด้วย backoff 1-30 วินาทีและดึงรายการใหม่ทันทีเมื่อกลับมา
- ระหว่างพัฒนา Vite proxy `/api` และ `/ws` ไปที่ `http://127.0.0.1:8001` (ใช้เมื่อเปิดผ่าน `npm run dev:lan` จากมือถือ)

## Frontend

ตำแหน่ง: [frontend/](../frontend/) (React 19, Vite, TypeScript, React Router 7, React-Leaflet)

- `frontend/src/main.tsx` entry point, `App.tsx` เป็น Router เท่านั้น
- `pages/` `UserPage.tsx`, `LoginPage.tsx`, `DriverPage.tsx`, `AdminPage.tsx`
- `components/`
  - แผนที่: `map.tsx` (`RouteGeometry` เส้นทางที่ความหนาตามระดับซูม, `MapViewport`), `LandmarkLayer.tsx`, `RouteEta.tsx`
  - session และ login: `RequireRole.tsx` (เด้งไป `/login` ถ้าไม่มี session ที่ตรง role), `SessionNav.tsx`, `WaitingApproval.tsx` (หน้ารออนุมัติของคนขับ), `SimplePage.tsx`
  - แจ้งปัญหา: `ReportDialog.tsx` (ฟอร์มของผู้ใช้), `ReportsPanel.tsx` (รายการในหน้า admin)
  - `icons.tsx` ไอคอน SVG ของปุ่มบน Topbar
  - `admin/` `AdminShell.tsx` (เมนูซ้าย/เมนูล่าง), `OverviewPanel.tsx`, `OverviewVisits.tsx`, `MiniMap.tsx`, `DriversPanel.tsx`, `VehiclesPanel.tsx`, `ReadOnlyLists.tsx` (หน้าสาย)
- `hooks/` `useTransitData.ts` (รถ/สาย + WebSocket + ดึงซ้ำ), `useRouteGeometries.ts`, `useLandmarks.ts`, `useLogout.ts`, `useWakeLock.ts`
- `lib/` ฟังก์ชันล้วนที่มีเทสต์ข้างไฟล์ (`*.test.ts`) เช่น `eta.ts`, `routeStyle.ts`, `landmarks.ts`, `loginOutcome.ts`, `driverVehicle.ts`, `adminDrivers.ts`, `adminOverview.ts`, `adminMenu.ts`, `adminVehicles.ts`, `adminVisits.ts`, `tripMemory.ts`, `latestSender.ts`, `reconnectingSocket.ts`, `visits.ts` และ `api.ts`, `geo.ts`, `session.ts`, `reports.ts`, `demoData.ts`, `mapIcons.ts`
- `types.ts` ชนิดข้อมูลร่วม, `App.css` style ทั้งแอป (ไฟล์เดียว)
- URL ของ API อ่านจาก `VITE_API_URL` (ค่าเริ่มต้น `http://127.0.0.1:8001`)
- session เก็บใน `localStorage` คีย์ `songthaew.session` อายุ 12 ชั่วโมง ข้อความแจ้งเตือนเก็บใน `sessionStorage`

Routes:

| Route | หน้าที่ |
|---|---|
| `/` | หน้าผู้โดยสาร: แผนที่ สายรถ ตำแหน่งของฉัน เวลารถมาถึง จุดสำคัญ แจ้งปัญหา (นับผู้เข้าชมแบบเงียบ) |
| `/login` | Login/Register หน้าเดียวสำหรับทุก role และหน้ารออนุมัติของคนขับ |
| `/driver` | ควบคุม GPS (ต้องมี session role `driver` ไม่งั้นเด้งไป `/login`) |
| `/admin` | admin panel (ต้องมี session role `admin`) หน้าย่อยสลับด้วย state ในหน้า ไม่มี URL แยก: ภาพรวม, สถานะรถ, คนขับ, รถ, สาย, เรื่องที่แจ้ง |

## Backend

ตำแหน่ง: [backend/](../backend/) (entry point `uvicorn backend.main:app`)

| ไฟล์ | หน้าที่ |
|---|---|
| `main.py` | สร้างแอป FastAPI, CORS, endpoint ทั้งหมด, ตัวกวาด auto-stop, ตัวลบข้อมูลเก่า, ตั้งค่า admin ตอนเริ่ม |
| `schemas.py` | Pydantic models ของ request |
| `auth.py` | สร้างและตรวจ JWT (HS256 อายุ 12 ชั่วโมง, claim `role` และ `vid`) และตรวจบัญชีซ้ำทุกคำขอ (แคช 30 วินาที) |
| `admin_accounts.py` | กฎการเปลี่ยนสถานะบัญชีคนขับ (approve/reject/suspend/reactivate) เหตุผลที่ให้เลือกตอนระงับ |
| `ratelimit.py` | จำกัดจำนวนครั้ง (sliding window ในหน่วยความจำ) |
| `reports.py` | ค่าคงที่และฟังก์ชันของเรื่องแจ้งปัญหา (ตรวจชนิดรูปจากเนื้อไฟล์, ตัด EXIF/GPS ด้วย Pillow, label อุปกรณ์) |
| `bodylimit.py` | middleware ตัด `POST /api/reports` ที่ใหญ่เกิน 16 MB ด้วย 413 ก่อน parser เก็บลงดิสก์ |
| `visits.py` | วันตามเวลาไทย (UTC+7), กรอง bot, สรุปผู้เข้าชม |
| `geometry.py` | หาไฟล์ GeoJSON ของเส้นทางและตรวจทิศทางขาไป/ขากลับ |
| `landmarks.py` | อ่านและตรวจไฟล์จุดสำคัญ (แคชตามเวลาแก้ไขไฟล์) |
| `realtime.py` | จัดการ WebSocket และ broadcast |
| `storage.py` | Storage adapter: Supabase หรือ JSON |
| `seed_supabase.py` | ใส่สาย เส้นทาง และรถตั้งต้นลง Supabase (รันซ้ำได้) |
| `migrations/` | SQL `001`-`005` และ README ขั้นตอนรัน |
| `data/routes/` | GeoJSON เส้นทาง 5 ไฟล์ (สาย M ขาไป/ขากลับ, สาย 7 ขาไป, สาย 3 ขาไป/ขากลับ) |
| `data/landmarks/` | `landmarks.geojson` (ใช้จริง), `landmarks.example.geojson`, README วิธีปักหมุด |
| `data/uploads/` | รูปแนบของเรื่องแจ้งปัญหา โหมด JSON (สร้างตอนรัน, ไม่ commit) |
| `tests/` | ชุดทดสอบ pytest |

### Endpoint

| Method | Endpoint | สิทธิ์ | หน้าที่ |
|---|---|---|---|
| GET | `/api/health` | สาธารณะ | สถานะระบบ ฟิลด์ `storage` เป็น `json` หรือ `supabase` |
| GET | `/api/routes` | สาธารณะ | รายการสายรถ |
| GET | `/api/routes/{route_id}/geometry/{direction}` | สาธารณะ | GeoJSON (`outbound`/`inbound`, ไม่มีขากลับตอบ 404) |
| GET | `/api/landmarks` | สาธารณะ | จุดสำคัญ `[{name, priority, latitude, longitude}]` |
| GET | `/api/vehicles` | สาธารณะ | รถที่ไม่ถูกปิดใช้ พร้อม `connection_state` |
| POST | `/api/visits` | สาธารณะ | นับผู้เข้าชม (ตอบ 204, 120 ครั้ง/ชั่วโมง/IP) |
| POST | `/api/reports` | สาธารณะ | ส่งเรื่องแจ้งปัญหา (multipart: `message`, `route_id`, `page`, `images`) |
| POST | `/api/auth/driver/register` | สาธารณะ | ลงทะเบียนคนขับ ได้สถานะ `pending` |
| POST | `/api/auth/driver` | สาธารณะ | Login ทุก role ตอบ `access_token`, `role`, `expires_in`; 403 + `code` เมื่อ `pending`/ระงับ |
| GET | `/api/vehicles/{id}/self` | คนขับของรถคันนั้น | `{id, route_id, direction, status, disabled}` |
| POST | `/api/vehicles/{id}/location` | คนขับของรถคันนั้น | รับ GPS ตรวจทิศทาง บันทึกประวัติ broadcast |
| POST | `/api/vehicles/{id}/status` | คนขับของรถคันนั้น | เริ่ม/หยุดรถ (`running`/`offline`) |
| GET | `/api/admin/drivers?status=` | admin | รายการบัญชีคนขับ |
| POST | `/api/admin/drivers/{id}/approve` `reject` `suspend` `reactivate` `vehicle` `pin` | admin | จัดการคนขับ (`suspend` รับ `{reason}`, `vehicle` รับ `{vehicle_id}`, `pin` รับ `{pin}`) |
| GET | `/api/admin/vehicles?state=all\|active\|disabled` | admin | รถทุกคันพร้อมคนขับ |
| POST | `/api/admin/vehicles/{id}/disable` `enable` | admin | ปิดใช้/เปิดใช้รถ |
| GET | `/api/admin/visits` | admin | สรุปผู้เข้าชม วันนี้/7 วัน/30 วัน และรายวัน 14 วัน |
| GET | `/api/admin/log?limit=` | admin | กิจกรรมของ admin ล่าสุดก่อน (สูงสุด 50) |
| GET | `/api/reports?status=new\|closed\|all` | admin | รายการเรื่องที่แจ้ง |
| POST | `/api/reports/{id}/close` | admin | ปิดเรื่อง |
| GET | `/api/reports/{id}/images/{index}` | admin | ดูรูปแนบ |
| WS | `/ws` | สาธารณะ | broadcast เหตุการณ์รถ |

## บัญชี บทบาท และสถานะ

- บัญชีมี `role` เป็น `driver` หรือ `admin` และ `status` เป็น `pending` (รออนุมัติ), `active` (ใช้งานอยู่) หรือ `inactive` (ระงับ) PIN เก็บเป็น bcrypt hash
- สมัครใหม่ได้ `pending` เสมอ ถ้า PIN ถูกแต่ไม่ใช่ `active` การ login ตอบ 403 พร้อม `code` `account_pending` หรือ `account_suspended` (PIN ผิดหรือไม่มีบัญชียังเป็น 401 และ 403 ไม่นับเป็นความล้มเหลวของ rate limit)
- JWT ใช้ตรวจ endpoint ของคนขับ (`/self`, `/location`, `/status`) และ admin ทั้งหมด WebSocket และ GET ข้อมูลรถ/สาย/จุดสำคัญเปิดสาธารณะโดยตั้งใจ
- ทุกคำขอที่ใช้ token จะตรวจบัญชีอีกครั้ง (ยังมีอยู่ เป็น `active` role เดิม และคนขับยังผูกกับรถเดิม) ผลถูกแคช 30 วินาที และล้างรายบัญชีทันทีหลังการกระทำของ admin ถ้าไม่ผ่านตอบ 401 และหน้าเว็บพากลับ `/login`
- คนขับผูกกับรถหนึ่งคัน (หนึ่งต่อหนึ่ง) รถที่ถูก admin ปิดใช้ถูกซ่อนจาก `GET /api/vehicles` และ `/location`, `/status` ตอบ 409 `{"code": "vehicle_disabled"}`
- admin ทุกการกระทำเขียนลงตาราง `admin_log` (ไม่ทำให้การกระทำล้มถ้าเขียนบันทึกไม่ได้)
- ออกจากระบบล้างเฉพาะ session ในเบราว์เซอร์ ยังไม่มีการเพิกถอน token รายใบ

## Rate limit และขีดจำกัด

เก็บในหน่วยความจำของ process เดียว (รีเซ็ตเมื่อรีสตาร์ท) และนับตาม IP ที่ต่อเข้ามา:

| สิ่งที่จำกัด | ขีดจำกัด |
|---|---|
| Login ล้มเหลว | 5 ครั้งต่อ username และ 20 ครั้งต่อ IP ใน 5 นาที |
| ลงทะเบียน | 10 ครั้งต่อ IP ใน 10 นาที |
| ส่งเรื่องแจ้งปัญหา | 5 ครั้งต่อ IP ใน 10 นาที (นับทุกการส่ง) |
| นับผู้เข้าชม | 120 ครั้งต่อ IP ใน 1 ชั่วโมง |
| ข้อความแจ้งปัญหา | 1-2000 ตัวอักษร รูปไม่เกิน 3 รูป รูปละ 5 MB คำขอรวม 16 MB (413) |

เมื่อเกินตอบ 429 พร้อม `Retry-After` ถ้า deploy หลัง reverse proxy ต้องรัน uvicorn ด้วย `--proxy-headers --forwarded-allow-ips`

## ข้อมูลและโหมดเก็บข้อมูล

[backend/storage.py](../backend/storage.py) เป็น Storage adapter ที่เลือกโหมดตาม environment:

| | โหมด JSON | โหมด Supabase |
|---|---|---|
| เงื่อนไข | ไม่ตั้ง `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` | ตั้งทั้งสองตัว (ใช้ service-role key เฉพาะ Backend ห้ามไว้ใน Frontend) |
| ที่เก็บ | `backend/data/runtime.json` สร้างจาก `seed.json` ตอนอ่านครั้งแรก เขียนแบบ atomic | ตาราง PostgreSQL + Storage bucket private `report-images` |
| เส้นทาง | อ่านไฟล์ใน `backend/data/routes/` | ตาราง `route_paths` (ใส่ด้วย `seed_supabase.py`) แคช 60 วินาทีใน process |
| ประวัติ GPS และเที่ยว | ไม่เก็บ | `trips` (รถวิ่งหนึ่งเที่ยวต่อรถ) และ `vehicle_locations` ทุกพิกัด |
| บัญชี admin | อยู่ใน seed (`admin` / `9999`) เปลี่ยนด้วย `ADMIN_PIN` | ไม่มี PIN เริ่มต้น สร้างจาก `ADMIN_PIN` ตอนเริ่ม |
| รูปแจ้งปัญหา | ไฟล์ใน `backend/data/uploads/<report_id>/` | bucket `report-images` |
| Backend เริ่มทำงาน | ได้เสมอ | query ตาราง `accounts` ถ้าเชื่อมไม่ได้หรือยังไม่รัน migration จะ fail ทันที |

### ตารางใน Supabase (10 ตาราง)

| ตาราง | migration | เก็บอะไร |
|---|---|---|
| `accounts` | 001, 004 | บัญชี `username`, `pin_hash`, `role`, `status`, `status_note`, `status_changed_at`, `created_vehicle` |
| `routes` / `route_paths` | 001 | สาย และ GeoJSON ต่อทิศทาง |
| `vehicles` | 001, 005 | รถ สาย บัญชีเจ้าของ (`account_id` ไม่ซ้ำ) ทิศทาง สถานะ พิกัดล่าสุด `disabled` / `disabled_at` |
| `trips` | 001 | เที่ยวที่ `running` ได้เพียงหนึ่งรายการต่อรถ |
| `vehicle_locations` | 001, 002 | ประวัติพิกัด (index ช่วยลบเร็ว) |
| `reports` / `report_images` | 001, 002 | เรื่องแจ้งปัญหา และรายการรูป (ไฟล์อยู่ใน Storage) |
| `daily_visitors` | 003 | ผู้เข้าชมนิรนามต่อวัน (วันไทย, เลขสุ่มของเบราว์เซอร์, จำนวนครั้ง) และฟังก์ชัน SQL `record_visit` / สรุป |
| `admin_log` | 004 | บันทึกการกระทำของ admin |

ทุกตารางเปิด RLS โดยไม่ตั้ง policy (Backend ใช้ service-role key เท่านั้น) ขั้นตอนรัน migration และ seed อยู่ใน [คู่มือพัฒนา](./08-development-guide.md) เจ้าของโครงการรัน 001-005 และ seed กับ Supabase จริงแล้วและตรวจแล้ว ส่วนชุดทดสอบใช้ fake client ในหน่วยความจำ (`backend/tests/fake_supabase.py`)

ข้อมูลในโหมด JSON ประกอบด้วย `routes`, `vehicles`, `drivers` (บัญชีทุก role) `reports` และข้อมูลผู้เข้าชม/`admin_log` (admin log เก็บอย่างมาก 1,000 รายการ) [seed.json](../backend/data/seed.json) ปัจจุบันมี 3 สาย 6 คัน และบัญชี `driver`, `admin`

### ข้อสังเกตด้านประสิทธิภาพของ Supabase

- `supabase-py` ใช้ HTTP/2 ในการเชื่อมต่อเดียวที่ใช้ร่วมกัน ซึ่งพังบน Windows เมื่อหลาย thread เรียกพร้อมกัน (เคยเห็นเป็น HTTP 500 สุ่มตอน refresh) Backend จึงสลับไปใช้ HTTP/1.1 พร้อม connection pool (`use_http1` ใน `storage.py`)
- รายการสายและ GeoJSON ถูกแคช 60 วินาทีในโหมด Supabase เพื่อลดจำนวน query ต่อคำขอ

## การทำงานเบื้องหลัง

| งาน | ความถี่ | หน้าที่ |
|---|---|---|
| ตัวกวาด auto-stop | ทุก 30 วินาที | รถ `running` ที่เงียบเกิน `AUTO_STOP_SECONDS` (180) ถูกตั้งเป็น `offline` ปิด trip และ broadcast `vehicle.status_updated` (ข้ามรถที่ปิดใช้) |
| ลบข้อมูลเก่า (retention) | ทุก 6 ชั่วโมง (รอบแรกหลังเริ่ม 1 นาที) | ลบ GPS เกิน `LOCATION_RETENTION_DAYS` (30, เฉพาะ Supabase), เรื่องที่ปิดแล้วพร้อมรูปเกิน `REPORT_RETENTION_DAYS` (90), ผู้เข้าชมเกิน `VISIT_RETENTION_DAYS` (180) และ `admin_log` เกิน `ADMIN_LOG_RETENTION_DAYS` (365) ตั้งเป็น `0` เพื่อปิด |

ตัวกวาดและตัวลบทำงานใน process เดียวเท่านั้น

## หลักการไหลของข้อมูล GPS

1. Driver เรียก `navigator.geolocation.watchPosition` และส่งทีละคำขอ (ส่งจุดล่าสุดเท่านั้น)
2. ส่ง latitude, longitude และ accuracy ไป `POST /api/vehicles/{id}/location` พร้อม token
3. Backend ตรวจ token บัญชี และรถที่ถูกปิดใช้ แล้วตรวจทิศทางจากจุดต้นทาง/ปลายทางใน GeoJSON
4. Backend บันทึกพิกัดและเวลาล่าสุด เปิด trip ถ้ายังไม่มี และบันทึกประวัติ (Supabase)
5. Backend Broadcast `vehicle.location_updated`
6. Passenger/Admin รับ WebSocket และอัปเดตหน้าจอ (ถ้า WebSocket หลุด การดึงทุก 5 วินาทีช่วยไว้)
7. Driver ส่ง heartbeat พิกัดล่าสุดซ้ำทุก 10 วินาทีระหว่างเปิดงาน และขอ Screen Wake Lock กันจอดับ

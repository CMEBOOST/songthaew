# Songthaew Ubon Live — Development Log

บันทึกนี้สรุปพัฒนาการของโปรเจกต์ตั้งแต่เริ่มต้น แนวทางที่เลือกใช้ ปัญหาที่พบ วิธีแก้ไข และสถานะล่าสุดของระบบ

## 1. จุดเริ่มต้นของโปรเจกต์

โปรเจกต์เริ่มต้นจากปัญหาของผู้โดยสารที่รอรถสองแถวประจำทาง โดยผู้โดยสารไม่สามารถทราบได้ว่ารถอยู่ที่ไหน จะมาถึงเมื่อไร หรือกำลังวิ่งอยู่หรือไม่ จึงต้องยืนรอและคอยสังเกตรถริมถนน ซึ่งเสียเวลาและเพิ่มความเสี่ยงต่ออุบัติเหตุ

แนวคิดหลักคือสร้างเว็บแอปพลิเคชันที่แสดง:

- ตำแหน่งรถสองแถวแบบเรียลไทม์
- เส้นทางการเดินรถที่อ้างอิงถนนจริง
- สถานะของรถ เช่น กำลังวิ่ง หยุด หรือสัญญาณขาดหาย
- ทิศทางขาไปและขากลับ
- เวลาโดยประมาณในการเดินทางมาถึง หรือ ETA
- หน้าสำหรับผู้โดยสาร คนขับ และผู้ดูแลระบบ

ชื่อโปรเจกต์ในปัจจุบันคือ **Songthaew Ubon Live**

## 2. ระยะเริ่มต้น: Vanilla Web และแผนที่

ช่วงแรกพัฒนาด้วย HTML, CSS และ JavaScript แบบ Vanilla ร่วมกับ:

- Leaflet.js
- OpenStreetMap
- GeoJSON สำหรับเส้นทาง
- Marker สำหรับตำแหน่งรถ

ในระยะแรกระบบมีหน้าแผนที่สำหรับผู้โดยสาร และมีรถจำลองเพื่อทดสอบการแสดงผล โดยรถจำลองจะเคลื่อนที่ไปตามจุดต่าง ๆ ในเส้นทาง

นอกจากหน้าผู้โดยสารแล้ว ยังมีหน้า Admin แบบเดิม เช่น `admin.js` สำหรับดูจำนวนสาย จำนวนรถ ตำแหน่งล่าสุด และรับข้อมูลอัปเดตผ่าน WebSocket

## 3. ปรับเส้นทางให้ตรงกับแผนที่จริง

ปัญหาสำคัญช่วงแรกคือเส้นทางที่วาดขึ้นไม่ตรงกับถนนจริง บางช่วงเป็นเส้นตรงลอยข้ามพื้นที่หรือมีจุดสำรองที่ไม่ตรงกับภูมิศาสตร์จริง

จึงปรับแนวทางดังนี้:

1. ใช้ข้อมูล GeoJSON เป็นแหล่งข้อมูลเส้นทางหลัก
2. แปลงพิกัด GeoJSON ให้ตรงกับรูปแบบพิกัดของ Leaflet
3. วาดเส้นตาม geometry จริงแทนการลากเส้นระหว่างจุดต้นทางกับปลายทาง
4. ใช้ข้อมูลขาไปและขากลับแยกกันเมื่อมีข้อมูลจริง
5. ไม่วาดเส้นขากลับปลอมเมื่อยังไม่มี GeoJSON ขากลับ
6. ไม่ใช้พิกัดสำรองเป็นเส้นทางจริง เพราะจะทำให้รถหรือเส้นทางไปอยู่ผิดถนน

หลักการนี้ถูกบันทึกไว้ใน [docs/04-map-gps-and-simulation.md](./04-map-gps-and-simulation.md)

## 4. เพิ่มรถจำลองและการแสดงสถานะ

เพื่อให้ทดสอบระบบได้แม้ยังไม่มีอุปกรณ์ GPS จริง จึงเพิ่มรถจำลองสายละ 2 คัน

รถแต่ละคันมีข้อมูลสำคัญ เช่น:

- รหัสรถ
- สายรถ
- ทิศทาง
- สถานะการเดินรถ
- ตำแหน่งล่าสุด
- เวลาที่ได้รับข้อมูลล่าสุด

ระบบแบ่งสถานะการเชื่อมต่อออกเป็น:

- `demo` — รถจำลองหรือรถที่ยังไม่มีตำแหน่ง GPS
- `online` — ได้รับตำแหน่งล่าสุดภายในเวลาที่กำหนด
- `stale` — รถยังทำงานแต่ไม่มีข้อมูลใหม่เกินกำหนด
- `stopped` — รถหยุดหรือปิดการทำงาน

เมื่อรถหยุด ระบบจะไม่นำรถไปแสดงเป็นรถที่กำลังวิ่งบนแผนที่

## 5. เพิ่ม Backend ด้วย FastAPI

หลังจากระบบแผนที่เริ่มใช้งานได้ จึงเพิ่ม Backend ด้วย FastAPI เพื่อจัดการข้อมูลและการสื่อสารระหว่างผู้ใช้กับระบบ

API หลักที่เพิ่ม:

- `GET /api/health`
- `GET /api/routes`
- `GET /api/vehicles`
- `POST /api/vehicles/{vehicle_id}/location`
- `POST /api/vehicles/{vehicle_id}/status`
- `POST /api/auth/driver`
- `POST /api/auth/driver/register`
- `WS /ws`

WebSocket ใช้กระจายข้อมูลเมื่อรถมีการเปลี่ยนตำแหน่งหรือสถานะ เพื่อให้หน้า Passenger และ Admin อัปเดตได้โดยไม่ต้องโหลดหน้าใหม่ทั้งหมด

## 6. เพิ่มระบบ Driver

ระบบ Driver ถูกเพิ่มเพื่อรองรับการส่งตำแหน่ง GPS จากโทรศัพท์ของคนขับ

ความสามารถที่เพิ่ม:

- สมัครบัญชีด้วย Username และ PIN
- ยืนยัน PIN ก่อนสมัคร
- กรอกเลขรถหรือทะเบียนรถเอง
- ผูกคนขับเข้ากับรถประจำตัว
- เริ่มงานและหยุดงาน
- ขอสิทธิ์เข้าถึงตำแหน่งของอุปกรณ์
- ส่งพิกัด GPS ไปยัง Backend
- ตรวจสอบทิศทางขาไปและขากลับจากพิกัดจริง

การตรวจทิศทางถูกย้ายให้ Backend เป็นผู้ตัดสินใจ โดยเปรียบเทียบตำแหน่งปัจจุบันกับต้นทางและปลายทางของเส้นทาง ทำให้คนขับไม่ต้องเลือกทิศทางเอง และลดโอกาสที่สถานะขาไป/ขากลับจะไม่ตรงกับตำแหน่งจริง

## 7. ปัญหา GPS และการแก้ไข

### 7.1 รถกลายเป็น Stale เมื่อโทรศัพท์อยู่นิ่ง

การใช้ `watchPosition` อย่างเดียวไม่รับประกันว่าจะมี callback ใหม่เสมอไป โดยเฉพาะเมื่ออุปกรณ์ยังอยู่ตำแหน่งเดิม ระบบจึงอาจมองว่าไม่มีข้อมูลใหม่และเปลี่ยนรถเป็น `stale`

วิธีแก้คือเพิ่ม GPS heartbeat ทุก 10 วินาที เพื่อส่งตำแหน่งล่าสุดซ้ำเมื่อระบบยังอยู่ในช่วงเดินทาง

### 7.2 รถวิ่งเพียงช่วงเวลาสั้น ๆ

สาเหตุหลักมาจากการควบคุม Simulation และการจัดการ timer ที่ไม่สอดคล้องกับ lifecycle ของ React รวมถึงการใช้เส้นทางที่ไม่มี geometry ครบ

จึงแก้โดย:

- ให้ Simulation เดินตามจุดใน GeoJSON จริง
- แยกตำแหน่งจาก GPS จริงออกจากตำแหน่ง Simulation
- ไม่ให้ Simulation เขียนทับรถที่กำลังส่ง GPS จริง
- ตรวจสอบการเริ่มและหยุด interval ให้ชัดเจน
- ใช้เส้นทางขากลับที่ reverse จาก geometry ขาไปเฉพาะกรณี Simulation fallback ที่ระบุไว้เท่านั้น

### 7.3 แผนที่เด้งกลับเมื่อซูม

เดิมระบบเรียก `fitBounds` ทุกครั้งที่ React render หรือเมื่อรถขยับ ทำให้ผู้ใช้ซูมแผนที่แล้วถูกดึงกลับไปยังขอบเขตเดิมตลอด

วิธีแก้คือเรียก `fitBounds` เฉพาะเมื่อชุดข้อมูลเส้นทางหรือจุดสำคัญเปลี่ยนจริง ๆ และไม่เรียกซ้ำจากการอัปเดตตำแหน่งรถทั่วไป

## 8. ย้าย Frontend ไป React

เมื่อระบบเริ่มมี logic มากขึ้น จึงย้าย Frontend จาก Vanilla ไปเป็น:

- React
- Vite
- TypeScript
- React Router
- React-Leaflet

เส้นทางหน้าเว็บหลัก:

- `/` — Passenger
- `/driver` — Driver
- `/admin` — Admin

การย้ายครั้งแรกมีปัญหาว่า UI แสดงผลได้ แต่ behavior ไม่เทียบเท่าหน้าเดิม เช่น:

- รถจำลองไม่เคลื่อนที่เหมือนเดิม
- Marker และ ETA ทำงานไม่ครบ
- การควบคุมแผนที่ต่างจากเดิม
- WebSocket และ GPS ไม่ได้เชื่อมกับ state อย่างถูกต้อง

จึงนำ logic เดิมกลับมาเทียบทีละส่วน และปรับให้เหมาะกับ React แทนการย้ายเฉพาะหน้าตา

## 9. ปรับ UX/UI และ Responsive

มีการออกแบบหน้าจอใหม่ให้เหมาะกับทั้ง Desktop และ Mobile โดยยึดแนวทาง:

- แผนที่เป็นพื้นที่หลักของหน้า Passenger
- บนมือถือให้แผนที่อยู่ด้านบน
- รายการสายรถและสถานะอยู่ด้านล่างเพื่อเลื่อนดูได้ง่าย
- ปุ่มสำคัญมีขนาดใหญ่และกดง่าย
- สถานะใช้สีและข้อความที่อ่านเข้าใจได้
- Topbar มีชื่อโปรเจกต์และสถานะระบบอย่างชัดเจน
- ป้องกันข้อความยาวล้นกรอบ
- รักษาการซูมและตำแหน่งมุมมองของผู้ใช้

แนวทางสี ระยะห่าง ตัวอักษร และ component ถูกสรุปไว้ใน [docs/05-design-system.md](./05-design-system.md)

## 10. เอกสารโครงการ

มีการจัดทำเอกสารใน [docs/](./) เพื่อให้โปรเจกต์สามารถพัฒนาต่อได้เป็นระบบ ได้แก่:

- ภาพรวมโครงการ
- สถาปัตยกรรมระบบ
- User Flow
- แผนที่ GPS และ Simulation
- Design System
- ประวัติการพัฒนา
- Roadmap
- Development Guide

เอกสารเหล่านี้ช่วยลดปัญหาการเปลี่ยน logic โดยไม่ตั้งใจ และใช้เป็น reference เมื่อต้องเพิ่มฟีเจอร์ใหม่

## 11. เลือกและเริ่มใช้ Supabase

เมื่อระบบเริ่มมีข้อมูลที่ต้องเก็บถาวร จึงเลือกใช้ Supabase ซึ่งให้ PostgreSQL และ API สำหรับจัดการข้อมูล

ตารางที่เตรียมไว้:

- `routes`
- `vehicles`
- `drivers`
- `trips`
- `vehicle_locations`

Backend ถูกออกแบบผ่าน [backend/storage.py](../backend/storage.py) ให้มีสองโหมด:

1. ถ้ามี `SUPABASE_URL` และ `SUPABASE_SERVICE_ROLE_KEY` จะใช้ Supabase
2. ถ้าไม่มี credentials จะ fallback ไปใช้ JSON ใน `backend/data/` (`seed.json` คัดลอกเป็น `runtime.json` ตอนรัน)

แนวทางนี้ช่วยให้ยังรัน Demo ได้ง่าย และไม่ทำให้ระบบเดิมหยุดทำงานระหว่างย้ายฐานข้อมูล

## 12. ปัญหาระหว่างย้ายไป Supabase

### 12.1 Backend process เก่ายังใช้ค่า Environment เดิม

หลังแก้ `.env` แล้ว API ยังตอบข้อมูลเดิมหรือเกิดข้อผิดพลาด เพราะ process ที่รันอยู่ยังไม่ได้ reload ค่าใหม่

วิธีแก้คือ restart Backend ใหม่ทั้งหมด แล้วตรวจ `/api/health` ให้แสดง:

```text
storage = supabase
```

### 12.2 ข้อมูลภาษาไทยแสดงเป็น Mojibake ใน PowerShell

การ query Supabase สำเร็จ แต่ terminal บางครั้งแสดงภาษาไทยเป็นอักขระผิดรูป เช่น `���`

ปัญหานี้เป็นเรื่อง encoding ของ output ใน terminal ไม่ใช่ข้อมูลในฐานข้อมูลเสียหาย จึงต้องแยกการตรวจผลทางเทคนิคออกจากการดูข้อความภาษาไทยใน PowerShell

### 12.3 UUID ของ Supabase ไม่รับ ID แบบกำหนดเอง

ตอนทดสอบสมัคร Driver ระบบส่ง ID รูปแบบ `driver-username` เข้า column ที่เป็น UUID ทำให้ Supabase ปฏิเสธข้อมูล

วิธีแก้คือ:

- ให้ Supabase สร้าง UUID อัตโนมัติเมื่อใช้ Supabase
- สร้าง ID แบบเดิมเฉพาะ JSON fallback

### 12.4 โครงสร้างข้อมูล Driver ระหว่าง JSON และ Supabase ต่างกัน

ข้อมูลเดิมใน JSON ใช้ `pin` แบบ plain text ขณะที่ Supabase ใช้ `pin_hash`

จึงเพิ่ม bcrypt สำหรับ:

- hash PIN ตอนสมัครใหม่
- ตรวจสอบ PIN ตอน Login
- รองรับข้อมูลเก่าแบบ plain PIN เฉพาะใน fallback เพื่อไม่ให้ระบบ Demo เดิมพัง

## 13. การย้าย Driver, Trip และ GPS History สำเร็จ

ปัจจุบัน Backend รองรับการทำงานกับ Supabase ใน flow หลักแล้ว:

1. สมัคร Driver
2. บันทึก Driver ลง `drivers`
3. Hash PIN ด้วย bcrypt
4. Login และตรวจสอบ PIN
5. เริ่มงานและสร้างรายการใน `trips`
6. ส่งตำแหน่ง GPS
7. อัปเดตตำแหน่งปัจจุบันของรถใน `vehicles`
8. บันทึกประวัติ GPS ใน `vehicle_locations`
9. หยุดงานและปิด Trip เป็น `stopped`

มีการทดสอบแบบ end-to-end กับ Supabase และผลที่ได้คือ:

```text
Register  200
Login     200
Start     200
Location  200
Stop      200
trips = 1
vehicle_locations = 1
trip status = stopped
```

หลังทดสอบได้ลบข้อมูลทดสอบออกจาก Supabase แล้ว

## 14. สถานะปัจจุบัน

ระบบปัจจุบันมีองค์ประกอบหลักดังนี้:

- Passenger map ด้วย Leaflet และ OpenStreetMap
- GeoJSON route geometry
- รถจำลองสายละ 2 คัน
- GPS จริงจากหน้า Driver
- WebSocket realtime
- FastAPI Backend
- React + TypeScript Frontend
- หน้า Passenger, Driver และ Admin
- Responsive mobile map-first layout
- Supabase storage
- JSON fallback
- bcrypt PIN hashing สำหรับบัญชีใหม่
- Trips และ GPS history

ผลตรวจล่าสุด:

- `/api/health` ตอบ `200` และ storage เป็น `supabase`
- `/api/routes` ตอบ `200` และมี 2 routes
- `/api/vehicles` ตอบ `200` และมี 4 vehicles
- Backend compile ผ่าน
- Frontend build ผ่าน
- `git diff --check` ผ่าน

## 15. สิ่งที่ยังควรทำต่อ

*รายการนี้เป็นสถานะ ณ วันที่เขียน ส่วนที่ทำเสร็จแล้ว (JWT, CORS, rate limit, การแยก seed data) สรุปไว้ในหัวข้อ 18*

แม้ flow หลักจะทำงานแล้ว แต่ยังมีงานที่ควรทำก่อน production:

### Security

- ตรวจสอบ `access_token` กับ endpoint ที่แก้ไขสถานะรถและส่ง GPS
- เปลี่ยน random token เป็น JWT หรือ session ที่ตรวจสอบได้จริง
- จำกัด CORS จาก `*` ให้เหลือเฉพาะโดเมน Frontend
- เพิ่ม rate limit สำหรับ Login และการส่ง GPS
- ตรวจสอบสิทธิ์ว่า Driver แก้ไขได้เฉพาะรถของตัวเอง

### Data และการดูแลระบบ

- ทำ migration บัญชี Driver เก่าจาก JSON ไป Supabase อย่างเป็นทางการ
- แยก seed data ออกจาก runtime data
- เพิ่ม index ให้ตาราง `vehicle_locations`
- เพิ่ม cleanup policy หรือ retention policy สำหรับ GPS history
- เพิ่ม logging และ error monitoring

### Product

- ปรับ ETA ให้คำนวณจากความเร็วและ geometry จริงมากขึ้น
- เพิ่มหน้า Admin สำหรับจัดการ routes, vehicles และ drivers
- เพิ่มการปิด Trip อัตโนมัติเมื่อคนขับขาดการเชื่อมต่อนานเกินกำหนด
- เพิ่มการทดสอบอัตโนมัติสำหรับ API และ GPS state transitions

## 16. บทเรียนจากการพัฒนา

1. เส้นทางบนแผนที่ควรใช้ข้อมูลภูมิศาสตร์จริง ไม่ควรสร้างเส้นจากพิกัดเดา
2. การย้าย Framework ต้องรักษา behavior เดิม ไม่ใช่ย้ายเฉพาะ UI
3. GPS มีความไม่แน่นอน จึงต้องออกแบบ heartbeat และ stale state ตั้งแต่ต้น
4. การอัปเดตแผนที่บ่อย ๆ ต้องไม่รบกวนมุมมองและการซูมของผู้ใช้
5. ควรแยก storage adapter เพื่อให้ migration ไปฐานข้อมูลทำได้โดยไม่กระทบ API เดิม
6. Secret ของ Supabase ต้องอยู่เฉพาะ Backend และไม่ควร commit ลง Git
7. การทดสอบต้องตรวจทั้ง response ของ API และข้อมูลที่ถูกบันทึกจริงในฐานข้อมูล

## 17. คำสั่งตรวจสอบล่าสุด

```powershell
# ตรวจ Backend syntax
.\.venv\Scripts\python.exe -m compileall -q backend

# Build Frontend
Set-Location frontend
npm run build

# ตรวจสถานะ API
GET http://127.0.0.1:8001/api/health
GET http://127.0.0.1:8001/api/routes
GET http://127.0.0.1:8001/api/vehicles
```

เอกสารนี้เขียนขึ้นเพื่อเป็นบันทึกการพัฒนาต่อเนื่องของโปรเจกต์ ณ วันที่ **25 ตุลาคม 2026** และควรอัปเดตเมื่อมีการเปลี่ยนแปลงสำคัญของสถาปัตยกรรมหรือ workflow

## 18. การจัดโครงสร้างโฟลเดอร์ใหม่

- GeoJSON เส้นทางมีแหล่งเดียวที่ `backend/data/routes/` และให้บริการผ่าน `GET /api/routes/{id}/geometry/{direction}`
- ลบหน้าเว็บ Vanilla เดิมที่ root (`app.js`, `*.html` ฯลฯ) และโฟลเดอร์ `ไฟล์เส้นทาง/` ออก
- แยก `backend/main.py` เป็นโมดูล `schemas`, `auth`, `ratelimit`, `geometry`, `realtime` พร้อมชุดทดสอบ pytest ใน `backend/tests/`
- แยก `frontend/src/App.tsx` เป็น `pages/`, `hooks/`, `components/`, `lib/` และอ่าน URL ของ API จาก `VITE_API_URL`
- แยกข้อมูล seed (`backend/data/seed.json`, commit ไว้) ออกจากข้อมูล runtime (`backend/data/runtime.json`, อยู่ใน `.gitignore`)

## 19. ออกแบบ schema Supabase ใหม่ (26 ตุลาคม 2026)

Schema เดิม (5 ตาราง) สร้างบัญชี admin ไม่ได้ (`drivers.vehicle_id` บังคับไม่ว่าง ไม่มี `role`) ไม่มีตารางเรื่องแจ้งปัญหา ไม่มี constraint กันข้อมูลซ้อน และ DDL ไม่ได้อยู่ใน repo จึงสร้างใหม่ทั้งชุดเป็น 8 ตาราง: `accounts`, `routes`, `route_paths`, `vehicles`, `trips`, `vehicle_locations`, `reports`, `report_images` ผ่าน `backend/migrations/001_schema.sql` เปิด RLS ทุกตารางโดยไม่ตั้ง policy (backend ใช้ service-role key) พร้อม `backend/seed_supabase.py` และ bucket private `report-images`

ผลต่อโค้ด:

- โหมด Supabase รองรับ role login, แจ้งปัญหาพร้อมรูป (เลิกตอบ 503) และสร้างบัญชี admin จาก `ADMIN_PIN` เมื่อเป็นเลข 4-6 หลักที่ถูกต้อง ไม่มี PIN เริ่มต้น
- สมัครซ้ำตอบ 409, ปฏิเสธบัญชี `inactive`, trip `running` ได้หนึ่งรายการต่อรถ (partial unique index)
- ชื่อต้น/ปลายทางของสายอยู่ในข้อมูล (`origin_name`/`destination_name`) แทนการฝังใน frontend
- test ของโหมด Supabase ใช้ fake client ในหน่วยความจำ (`backend/tests/fake_supabase.py`) SQL และการเรียก supabase-py จริงยังไม่เคยรันกับ Supabase จริง

การตัดสินใจของผู้ออกแบบ:

- ผูกคนขับกับรถด้วย `vehicles.account_id` แบบ 1:1 เพราะระบบเดิมผูก 1:1 อยู่แล้ว
- แยก `last_updated` เป็น `last_seen_at` (ส่ง GPS ล่าสุด) กับ `status_changed_at` (เปลี่ยนสถานะล่าสุด)
- เก็บ GeoJSON เป็น `jsonb` ใน `route_paths` ให้ฐานข้อมูลเป็นแหล่งเดียว โดย API geometry คืนรูปแบบเดิม
- migration เป็นไฟล์ SQL เรียงลำดับใน `backend/migrations/` รันผ่าน SQL Editor
- สร้างตารางใหม่ทั้งชุด (drop ของเดิมที่มีแต่ข้อมูล seed) แล้ว seed routes/vehicles ใหม่ ข้อควรระวัง: การรัน migration ซ้ำจะลบข้อมูลทั้งหมด ส่วน seed รันซ้ำได้เพราะ vehicles เป็น insert-only

ผู้ใช้ยืนยันแล้วว่าแยก accounts ออกจาก drivers และไม่มีตาราง stops เพราะรถสองแถวอุบลฯ เป็นแบบโบกและจอด งานต่อเนื่องคือ "เวลาที่รถจะมาถึงจากตำแหน่งของฉัน" (ดู [Roadmap](./07-roadmap.md)) และ retention ของ `vehicle_locations`

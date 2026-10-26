# 3. ผู้ใช้งานและ User Flow

## Passenger Flow

```text
เปิด /
  ↓
โหลดสาย รถ และ GeoJSON
  ↓
Fit แผนที่ครั้งแรก
  ↓
แสดงเส้นทาง + รถ Demo/GPS จริง
  ↓
เลือกสาย / ค้นหา / ใช้ตำแหน่ง
  ↓
แชร์ตำแหน่งของฉัน
  ↓
ดูเวลาที่รถจะมาถึงบนการ์ดของแต่ละสาย (ทั้งสองทิศทาง)
```

พฤติกรรมสำคัญ:

- การซูมของผู้ใช้ต้องไม่ถูก reset ระหว่างรถขยับ
- ถ้ามี GPS จริง รถต้องใช้ GPS จริง ไม่ใช้ตำแหน่ง Simulation ทับ
- รถ Stopped ไม่แสดงบนแผนที่
- รถ Stale แสดงตำแหน่งล่าสุดแบบจาง
- รถ Demo แสดงเป็นรถจำลองตาม GeoJSON

## Driver Registration Flow

```text
เปิด /login
  ↓
เลือก "ลงทะเบียนครั้งแรก"
  ↓
กรอก Username
ตั้ง PIN
ยืนยัน PIN
กรอกเลขรถ/ทะเบียนรถเอง
เลือกสายประจำ
  ↓
Backend ตรวจ Username และรถซ้ำ
  ↓
สร้าง Driver และ Vehicle หากยังไม่มี
  ↓
กลับไปแท็บ Login
```

การลงทะเบียนสร้างได้เฉพาะบัญชี role `driver` และ Username ไม่สนตัวพิมพ์เล็ก/ใหญ่

การออกแบบนี้ตั้งใจไม่ให้คนขับเลือก “รถของวันนี้” เพราะรถเป็นรถประจำตัวของคนขับ

## Driver Login และเริ่มงาน

```text
เข้า /login กรอก Username + PIN
  ↓
Backend ตรวจบัญชี (role = driver)
  ↓
ไปที่ /driver แสดงรถประจำตัว
  ↓
กด "เริ่มวิ่งวันนี้และแชร์ GPS"
  ↓
ขอสิทธิ์ Location
  ↓
ได้พิกัดแรก
  ↓
ส่ง GPS + ตรวจขาไป/ขากลับอัตโนมัติ
  ↓
ส่ง heartbeat ทุก 10 วินาที
```

หากยังไม่ได้พิกัดแรก หน้า Driver จะแสดง “กำลังรอ/ส่ง GPS” ไม่ควรตีความว่า GPS พร้อมแล้ว

## Driver Stop Flow

```text
กด "หยุดเดินรถ"
  ↓
หยุด watchPosition
ล้าง heartbeat
  ↓
ส่ง status = offline
  ↓
Backend แสดง connection_state = stopped
  ↓
Passenger ซ่อนรถจากแผนที่
```

## Admin Flow

```text
เข้า /login ด้วยบัญชี admin (role = admin)
  ↓
ไปที่ /admin (ถ้าไม่มี session ที่ตรง role จะเด้งกลับ /login)
  ↓
โหลด routes และ vehicles
  ↓
แสดงสถิติ 4 ใบ (รวมเรื่องใหม่รอตรวจ)
  ↓
แท็บ "สถานะรถ": รถแต่ละคันพร้อมสาย ทิศทาง และสถานะ
  ↓
รับการอัปเดต WebSocket และ refresh ทุก 5 วินาที
  ↓
แท็บ "เรื่องที่ผู้ใช้แจ้ง": กรอง ใหม่/ปิดแล้ว/ทั้งหมด
ดูรูปเต็ม และกด "ปิดเรื่อง" (รายการ refresh ทุก 30 วินาที)
```

## Flow แจ้งปัญหา (Passenger)

```text
กด "⚑ แจ้งปัญหา" บน Topbar ของหน้า /
  ↓
เปิดหน้าต่างฟอร์ม
  ↓
พิมพ์รายละเอียด (จำเป็น 1-2000 ตัวอักษร)
แนบรูปได้ถึง 3 รูป (ไม่บังคับ, JPEG/PNG/WebP, รูปละไม่เกิน 5 MB)
  ↓
ส่ง POST /api/reports (พร้อมสายที่เลือกและหน้าปัจจุบัน)
  ↓
Backend ตรวจข้อความ ชนิดรูปจากเนื้อไฟล์ ขนาดคำขอ และ rate limit ต่อ IP
  ↓
บันทึกลง runtime.json (รูปลง backend/data/uploads/)
  ↓
แสดง "ขอบคุณที่ช่วยเราพัฒนา เราจะรีบแก้ปัญหาที่ท่านส่งมาให้เร็วที่สุด"
```

- ไม่ต้องเข้าสู่ระบบ
- เกิน rate limit (5 ครั้งต่อ IP ใน 10 นาที นับทุกการส่ง รวมถึงที่ถูกปฏิเสธ) ตอบ 429
- รูปเกิน 5 MB หรือคำขอรวมเกิน 16 MB ตอบ 413
- โหมด Supabase ก็ใช้ได้เช่นกัน รูปเก็บใน bucket private `report-images` (โหมดนี้ทดสอบกับ fake client เท่านั้น ยังไม่เคยทดสอบกับ Supabase project จริง)
- Backend ตัด `route_id` ที่ 100 ตัวอักษร และ `page` ที่ 200 ตัวอักษร
- Backend เก็บ user agent (ตัดที่ 200 ตัวอักษร) แต่ไม่ส่งกลับ API ส่งเพียง label อุปกรณ์ (iPhone/Android/คอมพิวเตอร์)

## Flow เข้าสู่ระบบตาม role

```text
เปิด /login (ช่อง Username/PIN ว่างเสมอ)
  ↓
แท็บ Login: Username + PIN → POST /api/auth/driver
  ↓
ตอบ access_token + role + expires_in
  ↓
เก็บ session ใน localStorage (songthaew.session, 12 ชั่วโมง)
  ↓
role = driver → /driver     role = admin → /admin
```

- เปิด `/driver` หรือ `/admin` โดยไม่มี session ที่ตรง role จะถูกส่งไป `/login`
- Topbar แสดงลิงก์ "เข้าสู่ระบบ" ลิงก์เดียว ถ้าล็อกอินแล้วแสดงลิงก์หน้าหลักของ role และปุ่ม "ออกจากระบบ"
- ออกจากระบบจะล้าง session
- เมื่อ API ตอบ 401 (token หมดอายุ) ระบบล้าง session และกลับ `/login` พร้อมข้อความ "เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่" (เก็บใน `sessionStorage`)
- Username ไม่สนตัวพิมพ์เล็ก/ใหญ่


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
แตะต้นทางหรือปลายทาง
  ↓
ดูรถที่กำลังเข้าใกล้และ ETA
```

พฤติกรรมสำคัญ:

- การซูมของผู้ใช้ต้องไม่ถูก reset ระหว่างรถขยับ
- ถ้ามี GPS จริง รถต้องใช้ GPS จริง ไม่ใช้ตำแหน่ง Simulation ทับ
- รถ Stopped ไม่แสดงบนแผนที่
- รถ Stale แสดงตำแหน่งล่าสุดแบบจาง
- รถ Demo แสดงเป็นรถจำลองตาม GeoJSON

## Driver Registration Flow

```text
เปิด /driver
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
กลับไปหน้า Login
```

การออกแบบนี้ตั้งใจไม่ให้คนขับเลือก “รถของวันนี้” เพราะรถเป็นรถประจำตัวของคนขับ

## Driver Login และเริ่มงาน

```text
กรอก Username + PIN
  ↓
Backend ตรวจบัญชี
  ↓
แสดงรถประจำตัว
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
เปิด /admin
  ↓
โหลด routes และ vehicles
  ↓
แสดงสถิติ
  ↓
แสดงรถแต่ละคันพร้อมสาย ทิศทาง และสถานะ
  ↓
รับการอัปเดต WebSocket และ refresh ทุก 5 วินาที
```


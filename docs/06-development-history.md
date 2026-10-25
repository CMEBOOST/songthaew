# 6. ประวัติการพัฒนาและบทเรียน

## แนวทางที่ทำมาตามลำดับ

1. เริ่มจากหน้าเว็บ Vanilla HTML/CSS/JavaScript และ Leaflet
2. เพิ่มเส้นทางจาก GeoJSON และปรับให้ตรงถนนจริง
3. เพิ่มรถ Demo สายละ 2 คัน
4. เพิ่มตัวกรองสาย ตำแหน่งผู้ใช้ และสถานะรถ
5. เพิ่ม FastAPI และ WebSocket
6. เพิ่ม Driver Login/Register และการผูกกับรถประจำตัว
7. ให้ Backend ตรวจทิศทางเอง
8. แยก Online, Stale, Stopped และ Demo
9. ย้าย Frontend ไป React + Vite + TypeScript + React Router + React-Leaflet
10. ทำ React User ให้มี logic ใกล้เคียงหน้าเดิม
11. เพิ่ม GPS heartbeat ทุก 10 วินาที
12. ปรับ UX/UI และ Responsive โดยเฉพาะ Mobile
13. เปลี่ยนชื่อเป็น Songthaew Ubon Live

## บทเรียนสำคัญ

### การย้ายไป React ต้องรักษา Behavior ไม่ใช่แค่หน้าตา

การเขียนหน้า React แบบย่อครั้งแรกทำให้ simulation, marker, ETA และการควบคุมแผนที่ไม่เหมือนหน้าเดิม จึงต้องกลับไปเทียบ logic เดิมทีละส่วน

### ห้ามใช้ fallback coordinates เป็นเส้นทางจริง

พิกัดสำรองทำให้เกิดจุด/เส้นลอยผิดถนน หากไม่มี GeoJSON ควรไม่วาดเส้นนั้น หรือใช้ fallback เฉพาะใน Simulation ที่ระบุชัดเจน

### GPS ครั้งแรกกับสถานะ Running ต้องแยกกัน

การกดเริ่มงานไม่ได้แปลว่าได้พิกัดแล้ว หน้า Driver จึงต้องสื่อ “กำลังรอ GPS” และ Backend ควรเริ่มพิจารณารถ Online เมื่อมี location

### Mobile ต้องวางแผนตั้งแต่ต้น

หน้าแผนที่ที่เหมาะกับ Desktop ไม่เหมาะกับมือถือ จึงกำหนดให้ Mobile แสดงแผนที่ด้านบนและข้อมูลเป็นแผงด้านล่าง

### อย่า Fit Map ทุก render

การอัปเดต GPS และ Simulation ทำให้ React render บ่อย หากเรียก `fitBounds` ทุกครั้ง ผู้ใช้จะซูมแล้วแผนที่เด้งกลับ

## Git Milestones

| Commit | ความหมาย |
|---|---|
| `08923a1` | เพิ่ม Demo ระบบติดตามรถ |
| `68cb07c` | ย้าย Frontend ไป React |
| `59f3136` | ย้าย Driver flow ไป React |
| `550fd99` | ซ่อนเส้นขากลับที่ไม่มีข้อมูลจริง |
| `575f243` | คืน Simulation ตามเส้นทาง |
| `b1a0680` | ทำ React User ให้เทียบเท่าหน้าเดิม |
| `d7f80fe` | ปรับ Mobile map-first |
| `eb4b37d` | เพิ่ม GPS heartbeat |
| `ba8d191` | รักษาการซูมระหว่างอัปเดต |
| `da97a29` | เปลี่ยนชื่อ Songthaew Ubon Live |
| `restructure/folder-layout` | จัดโครงสร้างใหม่: GeoJSON แหล่งเดียวใน `backend/data/routes`, ลบหน้า Vanilla เดิม, แยก backend/frontend เป็นโมดูล, เพิ่ม pytest, แยก seed/runtime data |


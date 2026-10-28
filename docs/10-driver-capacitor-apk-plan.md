# 10. แผนพัฒนา Capacitor Driver APK (Dual-Platform: Web + Mobile)

เอกสารฉบับนี้กำหนดแผนงานและข้อกำหนดทางเทคนิคโดยละเอียด ในการนำ **Capacitor** มาใช้สร้างแอปพลิเคชัน Android (APK) สำหรับ **คนขับรถสองแถว (Driver)** โดยยึดหลักการสำคัญ:

> **"โค้ดชุดเดียว (Single Codebase) แต่คนขับสามารถเลือกใช้งาน (Active) ได้ทั้งจากหน้าเว็บและจาก APK"**  
> ส่วนผู้โดยสารยังคงใช้งานผ่านเว็บเบราว์เซอร์ตามปกติโดยไม่ต้องติดตั้งแอปพลิเคชันใด ๆ

---

## 1. ที่มาและวัตถุประสงค์ (Problem & Objectives)

### ปัญหาปัจจุบันบนเว็บเบราว์เซอร์
1. **ข้อจำกัดของระบบปฏิบัติการมือถือ (OS Lock-screen Suspension):** เมื่อเปิดหน้าคนขับ (`/driver`) บนเบราว์เซอร์ (Chrome / Safari) แล้วกดล็อกหน้าจอหรือหน้าจอดับลง ระบบปฏิบัติการจะหยุดการประมวลผล JavaScript เบื้องหลัง ส่งผลให้เบราว์เซอร์หยุดอ่านและหยุดส่งพิกัด GPS
2. **ระบบ Auto-stop ตัดเป็น Offline:** เมื่อรถไม่ส่งพิกัดเกิน 30 วินาที สถานะจะกลายเป็น `stale` และเมื่อเกิน 180 วินาที (`AUTO_STOP_SECONDS`) ตัวกวาดหลังบ้านจะตัดสถานะรถเป็น `offline` และปิดเที่ยววิ่งโดยอัตโนมัติ
3. **การใช้งานที่ไม่สะดวกของคนขับ:** คนขับจำเป็นต้องเปิดหน้าจอค้างไว้ตลอดการขับรถ (ผ่าน Screen Wake Lock) ทำให้เครื่องร้อนและสิ้นเปลืองแบตเตอรี่อย่างมาก

### เป้าหมายของแผนงาน
1. **สร้างไฟล์ APK สำหรับคนขับ:** ติดตั้งลงบนมือถือ Android ได้โดยตรง มีไอคอนเฉพาะบนหน้าจอ
2. **รองรับ Background Geolocation สมบูรณ์แบบ:** คนขับสามารถกดเริ่มงาน แล้วกดล็อกหน้าจอใส่กระเป๋า หรือสลับไปเปิด Google Maps นำทางได้ โดยพิกัด GPS ยังคงส่งเข้าเซิร์ฟเวอร์อย่างต่อเนื่อง
3. **รักษาความสามารถในการใช้งานผ่านเว็บ:** คนขับที่ไม่อยากติดตั้งแอป หรือใช้อุปกรณ์อื่น (เช่น iPhone / แท็บเล็ต) ยังคงสามารถเปิดเว็บเข้า `/driver` แล้วกดเดินรถได้เหมือนเดิมทุกประการ
4. **ไม่กระทบ Backend เดิม:** ใช้ FastAPI และ Supabase ชุดเดิม 100% ไม่ต้องแก้ endpoint หรือตารางฐานข้อมูล

---

## 2. สถาปัตยกรรมระบบ Dual-Platform (Architecture)

```
                                [ โค้ดฐาน React 19 + Vite ]
                                             |
                     +-----------------------+-----------------------+
                     |                                               |
             [ โหมด Web Browser ]                               [ โหมด Native APK ]
                     |                                               |
         Capacitor.isNativePlatform() = false            Capacitor.isNativePlatform() = true
                     |                                               |
         - Route เริ่มต้น: `/` (ผู้โดยสาร)                  - Route เริ่มต้น: Auto-redirect ไป `/driver`
         - คนขับเข้าผ่าน: `/login` หรือ `/driver`            (ถ้ายังไม่ล็อกอิน ให้ไปที่ `/login`)
                     |                                               |
         - Geolocation: navigator.geolocation            - Geolocation: Native Background Service
         - ป้องกันจอดับ: useWakeLock                       - รันเบื้องหลัง: Android Foreground Service
         - ข้อจำกัด: ต้องเปิดหน้าจอไว้ตลอด                      - จุดเด่น: ล็อกจอได้ / สลับแอปได้ ไม่หลุด
                     |                                               |
                     +-----------------------+-----------------------+
                                             |
                       [ ข้อมูลพิกัดและเซสชัน (JSON + JWT) ]
                                             |
                                 v                         v
                       FastAPI Backend (/api)     Supabase Database
```

### การแยกพฤติกรรมตามแพลตฟอร์ม (Platform Abstraction)

| คุณสมบัติ | เมื่อรันบน Web Browser (เหมือนเดิม) | เมื่อรันบน Capacitor APK (แอปคนขับ) |
|---|---|---|
| **กลุ่มผู้ใช้หลัก** | ผู้โดยสารทั่วไป + คนขับที่ใช้เว็บ | คนขับรถสองแถวประจำทาง |
| **หน้าแรกเมื่อเปิด** | หน้าแผนที่ผู้โดยสาร (`/`) | เช็ค Token -> หน้าคนขับ (`/driver`) หรือล็อกอิน (`/login`) |
| **การดึง GPS** | `navigator.geolocation.watchPosition` | Capacitor Background Geolocation (Native) |
| **การทำงานเบื้องหลัง** | ไม่รองรับ (OS สั่งหยุดเมื่อจอดับ) | **รองรับเต็มรูปแบบ** ผ่าน Android Foreground Service |
| **การแจ้งเตือนระบบ** | ไม่มี | มี Persistent Notification ค้างบนแถบแจ้งเตือน |
| **การเชื่อมต่อ Backend** | `POST /api/vehicles/{id}/location` | `POST /api/vehicles/{id}/location` (เหมือนกัน) |
| **ระบบ Auth** | JWT ใน `localStorage` | JWT ใน `localStorage` (แชร์ระบบเดิม) |

---

## 3. ขั้นตอนการพัฒนาระบบโดยละเอียด (Step-by-Step Implementation)

### ขั้นตอนที่ 1: ติดตั้งและตั้งค่า Capacitor ในโฟลเดอร์ `frontend/`

1. ติดตั้ง dependencies ที่จำเป็น:
   ```bash
   cd frontend
   npm install @capacitor/core @capacitor/cli @capacitor/android
   npm install @capacitor/app @capacitor-community/background-geolocation
   ```
2. กำหนดคอนฟิกไฟล์ `frontend/capacitor.config.ts`:
   ```typescript
   import type { CapacitorConfig } from '@capacitor/cli'

   const config: CapacitorConfig = {
     appId: 'com.songthaew.driver',
     appName: 'สองแถวอุบล (คนขับ)',
     webDir: 'dist',
     server: {
       // รองรับการชี้ไปยังโดเมนเซิร์ฟเวอร์จริง หรือใช้ relative path ร่วมกับ API URL
       androidScheme: 'https',
     },
     android: {
       allowMixedContent: true, // เผื่อกรณีทดสอบ dev ในระบบเครือข่ายภายใน
     },
   }

   export default config
   ```
3. สั่ง initialize โปรเจค Android:
   ```bash
   npx cap add android
   ```
   *(จะได้โฟลเดอร์ `frontend/android/` ซึ่งเป็น Android Studio Project แท้)*

---

### ขั้นตอนที่ 2: ระบบ Routing อัตโนมัติสำหรับแอปคนขับ

ใน [`frontend/src/App.tsx`](file:///c:/Users/USER/Desktop/try/frontend/src/App.tsx) เพิ่มตรรกะตรวจสอบสภาพแวดล้อม:

```typescript
import { Capacitor } from '@capacitor/core'
import { loadSession } from './lib/session'

// ตรวจสอบว่าแอปกำลังรันเป็น Native APK หรือไม่
export const isNativeApp = Capacitor.isNativePlatform()

// ในคอมโพเนนต์ Router หรือ Route เริ่มต้น
function RootRedirect() {
  if (isNativeApp) {
    const session = loadSession()
    // หากเป็น APK ให้พาคนขับไปที่หน้าคนขับทันที (ถ้ายังไม่ได้ล็อกอิน ให้ไปหน้าล็อกอิน)
    return session?.token ? <Navigate to="/driver" replace /> : <Navigate to="/login" replace />
  }
  // หากเป็น Web ธรรมดา ให้แสดงหน้าแผนที่ผู้โดยสารตามเดิม
  return <UserPage />
}
```

---

### ขั้นตอนที่ 3: ออกแบบตัวอ่าน GPS แบบสลับโหมด (Location Provider Abstraction)

สร้างโมดูลกลางสำหรับอ่านตำแหน่ง เช่น `frontend/src/lib/driverLocation.ts`:

```typescript
import { Capacitor } from '@capacitor/core'
import { registerPlugin } from '@capacitor/core'
import { BackgroundGeolocationPlugin } from '@capacitor-community/background-geolocation'

const BackgroundGeolocation = registerPlugin<BackgroundGeolocationPlugin>('BackgroundGeolocation')

export interface LocationFix {
  latitude: number
  longitude: number
  accuracy: number
}

export type LocationCallback = (fix: LocationFix) => void
export type ErrorCallback = (error: { code?: number; message: string }) => void

export class DriverLocationService {
  private isNative = Capacitor.isNativePlatform()
  private webWatchId: number | null = null
  private nativeWatcherId: string | null = null

  async start(onFix: LocationCallback, onError: ErrorCallback): Promise<void> {
    if (this.isNative) {
      // โหมด APK: รัน Background Geolocation ผ่าน Android Foreground Service
      try {
        this.nativeWatcherId = await BackgroundGeolocation.addWatcher(
          {
            backgroundMessage: 'แอปกำลังส่งตำแหน่งรถสองแถวไปยังผู้โดยสาร',
            backgroundTitle: 'สองแถวอุบล (กำลังเดินรถ)',
            requestPermissions: true,
            stale: false,
            distanceFilter: 5, // ส่งเมื่อขยับเกิน 5 เมตร
          },
          (location, error) => {
            if (error) {
              onError({ message: error.message })
              return
            }
            if (location) {
              onFix({
                latitude: location.latitude,
                longitude: location.longitude,
                accuracy: location.accuracy,
              })
            }
          }
        )
      } catch (err: any) {
        onError({ message: err?.message || 'ไม่สามารถเริ่ม Native GPS ได้' })
      }
    } else {
      // โหมด Web Browser: ใช้ Geolocation API เดิมของเบราว์เซอร์
      if (!navigator.geolocation) {
        onError({ message: 'เบราว์เซอร์ไม่รองรับ GPS' })
        return
      }
      this.webWatchId = navigator.geolocation.watchPosition(
        pos => {
          onFix({
            latitude: pos.coords.latitude,
            longitude: pos.coords.longitude,
            accuracy: pos.coords.accuracy,
          })
        },
        err => onError({ code: err.code, message: err.message }),
        { enableHighAccuracy: true, maximumAge: 5000, timeout: 10000 }
      )
    }
  }

  async stop(): Promise<void> {
    if (this.isNative && this.nativeWatcherId) {
      await BackgroundGeolocation.removeWatcher({ id: this.nativeWatcherId })
      this.nativeWatcherId = null
    } else if (this.webWatchId !== null) {
      navigator.geolocation.clearWatch(this.webWatchId)
      this.webWatchId = null
    }
  }
}
```

นำคลาสนี้ไปเชื่อมเข้ากับ [`frontend/src/pages/DriverPage.tsx`](file:///c:/Users/USER/Desktop/try/frontend/src/pages/DriverPage.tsx) แทนคำสั่ง `navigator.geolocation.watchPosition` โดยตรง ทำให้ปุ่ม **"เริ่มเดินรถ"** และ **"หยุดเดินรถ"** ทำงานได้สมบูรณ์ทั้งสองโหมด

---

### ขั้นตอนที่ 4: การกำหนดค่าสิทธิ์ Android (`AndroidManifest.xml`)

ในไฟล์ `frontend/android/app/src/main/AndroidManifest.xml` เพิ่มสิทธิ์สำหรับการอ่านพิกัดเบื้องหลัง:

```xml
<manifest xmlns:android="http://schemas.android.com/apk/res/android">
    <!-- สิทธิ์การเข้าถึงตำแหน่งแม่นยำ -->
    <uses-permission android:name="android.permission.ACCESS_FINE_LOCATION" />
    <uses-permission android:name="android.permission.ACCESS_COARSE_LOCATION" />

    <!-- สิทธิ์อ่านพิกัดขณะจอดับหรืออยู่เบื้องหลัง (Android 10+) -->
    <uses-permission android:name="android.permission.ACCESS_BACKGROUND_LOCATION" />

    <!-- สิทธิ์รันบริการ Foreground Service (Android 9+) -->
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE" />
    <!-- ระบุประเภทของ Foreground Service เป็น location สำหรับ Android 14+ -->
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE_LOCATION" />

    <!-- สิทธิ์ป้องกันเครื่องหลับ -->
    <uses-permission android:name="android.permission.WAKE_LOCK" />
    
    <!-- สิทธิ์เครือข่ายและการแจ้งเตือน -->
    <uses-permission android:name="android.permission.INTERNET" />
    <uses-permission android:name="android.permission.POST_NOTIFICATIONS" />
</manifest>
```

---

### ขั้นตอนที่ 5: การ Build และสร้างไฟล์ APK

#### วงรอบการ Build (Build Workflow)
1. ตรวจสอบและ build ฝั่ง Web:
   ```powershell
   cd frontend
   npm run build
   ```
2. ซิงค์ assets และปลั๊กอินเข้าสู่โฟลเดอร์ Android:
   ```powershell
   npx cap sync android
   ```
3. สั่งคอมไพล์เป็นไฟล์ APK ผ่าน Gradle (โดยไม่ต้องเปิด Android Studio):
   ```powershell
   cd android
   ./gradlew assembleDebug
   ```
4. จะได้ไฟล์ APK สำหรับทดสอบที่:
   `frontend/android/app/build/outputs/apk/debug/app-debug.apk`

---

## 4. แผนการทดสอบและการตรวจรับงาน (Testing & Verification Plan)

### ชุดการทดสอบที่ 1: การใช้งานฝั่ง Web (ไม่เกิด Regression)
- [ ] รันเทสต์อัตโนมัติทั้งหมด (`npm test` 251 เทสต์ผ่านครบถ้วน)
- [ ] เปิดเว็บผ่านคอมพิวเตอร์และมือถือ: ผู้โดยสารยังคงเข้าสู่หน้า `/` และเห็นแผนที่ตามปกติ
- [ ] เปิดเว็บเข้า `/login` -> เข้าสู่ระบบเป็นคนขับ -> กดเริ่มงาน: Web Geolocation และ WakeLock ยังทำงานได้ปกติ

### ชุดการทดสอบที่ 2: การใช้งานฝั่ง APK บนอุปกรณ์จริง
- [ ] **การเปิดแอปครั้งแรก:** ติดตั้งไฟล์ `app-debug.apk` ลงบนมือถือ Android -> เปิดแอป -> ระบบนำเข้าสู่หน้า `/login` ทันที
- [ ] **การขอสิทธิ์พิกัด:** เมื่อเข้าสู่ระบบและกดเริ่มงาน แอปต้องขอสิทธิ์ตำแหน่งแบบ "Allow all the time" (อนุญาตตลอดเวลา)
- [ ] **การทดสอบ Foreground Service:** มีแถบแจ้งเตือนปรากฏบน Status Bar ของมือถือ
- [ ] **การทดสอบล็อกหน้าจอ (Screen Lock Test):**
  1. คนขับกดเริ่มเดินรถ
  2. กดปุ่มล็อกหน้าจอมือถือ (จอดับสนิท)
  3. ทิ้งไว้ 5-10 นาที
  4. ตรวจสอบบนหน้าจอผู้โดยสารว่าตำแหน่งของรถยังคงส่งมาและอัปเดตต่อเนื่อง ไม่ขึ้นสถานะ `stale` หรือ `offline`
- [ ] **การสลับแอป (App Switching Test):** เปิด Google Maps หรือแอปอื่นขณะรถกำลังวิ่ง -> พิกัดต้องยังคงถูกส่งต่อเนื่อง
- [ ] **การหยุดงาน:** กดหยุดเดินรถ -> Foreground Service และแถบแจ้งเตือนต้องหายไป -> รถบนหน้าผู้โดยสารกลายเป็น offline ตามปกติ

---

## 5. ข้อจำกัดและแนวทางแก้ไขเฉพาะทาง (Edge Cases & Mitigations)

1. **ระบบประหยัดพลังงานของผู้ผลิตมือถือ (Manufacturer Battery Optimizations):**
   - มือถือบางยี่ห้อ (เช่น Xiaomi MIUI/HyperOS, Huawei, Samsung) อาจมีตัวฆ่า Background Process ก้าวร้าว
   - *แนวทางแก้:* ในหน้าตั้งค่าแอปคนขับ ให้เพิ่มคำแนะนำภาษาไทยสั้น ๆ ให้คนขับตั้งค่า **"ไม่จำกัดการใช้แบตเตอรี่ (Unrestricted Battery)"**
2. **การหมดอายุของ Token (12 ชั่วโมง):**
   - เมื่อหมดกะหรือเกิน 12 ชั่วโมง Token จะหมดอายุตามนโยบายความปลอดภัย
   - ตัวแอปจะแจ้งเตือนให้คนขับใส่ PIN ใหม่เพื่อเริ่มงานในวันถัดไปอย่างถูกต้อง
3. **การส่งมอบแอปให้คนขับ (Distribution):**
   - ระยะแรก: ไม่จำเป็นต้องเสียเงินขึ้น Google Play Store สามารถส่งไฟล์ `app-debug.apk` หรือ Release APK ผ่านกลุ่ม LINE ของคนขับรถสองแถว หรือทำปุ่มดาวน์โหลดไว้ในหน้าเว็บสำหรับคนขับโดยเฉพาะ

---

## 6. สรุปความพร้อมในการเริ่มพัฒนา

- **เทคโนโลยีพร้อมใช้:** ใช้ Vite, React 19, TypeScript และ FastAPI เดิม
- **ความเสี่ยงต่ำ:** ไม่มีการแก้ไข Logic ฐานข้อมูล หรือโครงสร้างฝั่ง Backend
- **ผลลัพธ์ที่ได้:** แก้ปัญหาจอดับหลุดได้ 100% ตอบโจทย์คนขับรถจริง และยังคงความยืดหยุ่นที่คนขับยังสามารถวิ่งผ่านเว็บเบราว์เซอร์ได้ตลอดเวลา

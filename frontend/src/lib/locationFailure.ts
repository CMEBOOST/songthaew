export type PermissionStateName = 'granted' | 'denied' | 'prompt' | 'unknown'

export type LocationFailureInput = {
  /** GeolocationPositionError.code: 1 denied, 2 unavailable, 3 timeout */
  code: number
  secureContext: boolean
  permission: PermissionStateName
  userAgent: string
}

const IN_APP_BROWSERS: [RegExp, string][] = [
  [/\bLine\//, 'LINE'],
  [/FBAN|FBAV|FB_IAB/, 'Facebook'],
  [/Instagram/, 'Instagram'],
  [/MicroMessenger/, 'WeChat'],
]

/** Name of the app when the page is open inside an app's built-in browser, which usually blocks location. */
export function inAppBrowserName(userAgent: string): string | null {
  return IN_APP_BROWSERS.find(([pattern]) => pattern.test(userAgent))?.[1] ?? null
}

export async function readPermissionState(): Promise<PermissionStateName> {
  try {
    const status = await navigator.permissions?.query({ name: 'geolocation' })
    return status?.state ?? 'unknown'
  } catch {
    return 'unknown' // older Safari does not support querying geolocation
  }
}

/** A Thai explanation of why location failed and what to do, plus a short technical line to report back. */
export function explainLocationFailure(input: LocationFailureInput): { message: string; detail: string } {
  const { code, secureContext, permission, userAgent } = input
  const detail = `https=${secureContext ? 'ใช่' : 'ไม่'} · สิทธิ์=${permission} · รหัส=${code}`
  const inApp = inAppBrowserName(userAgent)
  let message: string
  if (code === 2) {
    message = 'โทรศัพท์หาตำแหน่งไม่ได้ ลองเปิดบริการตำแหน่ง (GPS) ของเครื่อง แล้วกดอีกครั้ง'
  } else if (code === 3) {
    message = 'ค้นหาตำแหน่งนานเกินไป ลองออกไปที่โล่งหรือเปิด GPS แล้วกดอีกครั้ง'
  } else if (code !== 1) {
    message = 'ไม่ทราบสาเหตุที่หาตำแหน่งไม่ได้ ลองกดอีกครั้ง'
  } else if (!secureContext) {
    message = 'หน้านี้ไม่ได้เปิดแบบปลอดภัย เบราว์เซอร์จึงไม่ให้ใช้ตำแหน่ง ให้เปิดลิงก์ที่ขึ้นต้นด้วย https://'
  } else if (inApp) {
    message = `เปิดอยู่ในเบราว์เซอร์ของแอป ${inApp} ซึ่งมักบล็อกตำแหน่ง ให้คัดลอกลิงก์ไปเปิดใน Chrome หรือ Safari แทน`
  } else if (permission === 'denied') {
    message = 'เบราว์เซอร์บล็อกตำแหน่งของเว็บนี้ไว้ ไปที่ตั้งค่าเว็บไซต์ (แตะไอคอนหน้าแถบที่อยู่) เลือกตำแหน่งเป็นอนุญาต แล้วโหลดหน้าใหม่'
  } else {
    message = 'ไม่ได้อนุญาตตำแหน่ง หรือเบราว์เซอร์ไม่ถาม ลองกดอีกครั้งแล้วเลือกอนุญาต ถ้ายังไม่ขึ้นให้ตรวจการตั้งค่าตำแหน่งของโทรศัพท์สำหรับเบราว์เซอร์นี้'
  }
  return { message, detail }
}

/** Reads the browser state and builds the explanation for a failed position request. */
export async function describeLocationFailure(code: number): Promise<string> {
  const { message, detail } = explainLocationFailure({
    code,
    secureContext: window.isSecureContext,
    permission: await readPermissionState(),
    userAgent: navigator.userAgent,
  })
  return `${message} [${detail}]`
}

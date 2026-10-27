import { API } from './api'

const LOAD_ERROR = 'โหลดข้อมูลไม่สำเร็จ'
const NETWORK_ERROR = 'เชื่อมต่อไม่สำเร็จ'

export type DriverStatus = 'pending' | 'active' | 'inactive'
export type DriverAccount = {
  id: string
  username: string
  status: DriverStatus
  status_note: string | null
  vehicle_id: string | null
  route_id: string | null
  created_at: string | null
  last_login_at: string | null
}
export type RejectResult = { username: string; vehicle_id: string | null; vehicle_deleted: boolean }
export type ActivityEntry = { at: string; admin: string; action: string; target: string; detail: Record<string, unknown> | null }
export type DriverAction = 'approve' | 'reject' | 'vehicle' | 'pin' | 'suspend' | 'reactivate'

// Same strings, same order as backend/admin_accounts.SUSPEND_REASONS.
export const SUSPEND_REASONS: string[] = ['ปิดแอปไม่ส่งพิกัด', 'ขับผิดกฎ', 'ลาออก/เลิกขับ', 'ข้อมูลไม่ถูกต้อง', 'อื่นๆ']
const OTHER_REASON = 'อื่นๆ'

// status = HTTP status code, or 0 when the network request failed.
export class AdminError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.name = 'AdminError'
    this.status = status
  }
}

export async function request<T>(token: string, path: string, method: 'GET' | 'POST', body?: unknown): Promise<T> {
  const headers: Record<string, string> = { Authorization: `Bearer ${token}` }
  const init: RequestInit = { method, headers }
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json'
    init.body = JSON.stringify(body)
  }
  let response: Response
  try {
    response = await fetch(`${API}${path}`, init)
  } catch {
    throw new AdminError(NETWORK_ERROR, 0)
  }
  if (!response.ok) {
    let detail: unknown
    try {
      detail = (await response.json())?.detail
    } catch {
      detail = undefined
    }
    throw new AdminError(typeof detail === 'string' && detail ? detail : LOAD_ERROR, response.status)
  }
  try {
    return await response.json() as T
  } catch {
    throw new AdminError(LOAD_ERROR, response.status)
  }
}

const driverPath = (id: string, action: string) => `/api/admin/drivers/${encodeURIComponent(id)}/${action}`

export function fetchDrivers(token: string, status?: DriverStatus): Promise<DriverAccount[]> {
  return request(token, status ? `/api/admin/drivers?status=${status}` : '/api/admin/drivers', 'GET')
}
export function approveDriver(token: string, id: string): Promise<DriverAccount> {
  return request(token, driverPath(id, 'approve'), 'POST')
}
export function rejectDriver(token: string, id: string): Promise<RejectResult> {
  return request(token, driverPath(id, 'reject'), 'POST')
}
export function suspendDriver(token: string, id: string, reason: string): Promise<DriverAccount> {
  return request(token, driverPath(id, 'suspend'), 'POST', { reason })
}
export function reactivateDriver(token: string, id: string): Promise<DriverAccount> {
  return request(token, driverPath(id, 'reactivate'), 'POST')
}
export function changeDriverVehicle(token: string, id: string, vehicleId: string): Promise<DriverAccount> {
  return request(token, driverPath(id, 'vehicle'), 'POST', { vehicle_id: vehicleId })
}
export function resetDriverPin(token: string, id: string, pin: string): Promise<DriverAccount> {
  return request(token, driverPath(id, 'pin'), 'POST', { pin })
}
export function fetchAdminLog(token: string, limit: number): Promise<ActivityEntry[]> {
  return request(token, `/api/admin/log?limit=${limit}`, 'GET')
}

export function describeActivity(entry: ActivityEntry): string {
  const { admin, target, detail } = entry
  switch (entry.action) {
    case 'driver.approve': return `${admin} อนุมัติ ${target}`
    case 'driver.suspend': return `${admin} ระงับ ${target}`
    case 'driver.reject': return `${admin} ปฏิเสธคำขอของ ${target}`
    case 'driver.vehicle': {
      const to = detail?.to
      return typeof to === 'string' && to ? `${admin} เปลี่ยนรถของ ${target} เป็น ${to}` : `${admin} เปลี่ยนรถของ ${target}`
    }
    case 'driver.pin': return `${admin} ตั้ง PIN ใหม่ให้ ${target}`
    case 'driver.reactivate': return `${admin} เปิดใช้งาน ${target} อีกครั้ง`
    case 'vehicle.disable': return `${admin} ปิดใช้รถ ${target}`
    case 'vehicle.enable': return `${admin} เปิดใช้รถ ${target} อีกครั้ง`
    default: return `${admin} ทำรายการ ${entry.action}`
  }
}

export function actionsFor(status: DriverStatus): DriverAction[] {
  if (status === 'pending') return ['approve', 'reject', 'vehicle']
  if (status === 'active') return ['vehicle', 'pin', 'suspend']
  return ['reactivate']
}

export function statusLabel(status: DriverStatus): string {
  if (status === 'pending') return 'รออนุมัติ'
  if (status === 'active') return 'ใช้งานอยู่'
  return 'ระงับ'
}

export function countByStatus(drivers: DriverAccount[]): Record<'all' | DriverStatus, number> {
  const counts = { all: drivers.length, pending: 0, active: 0, inactive: 0 }
  for (const d of drivers) counts[d.status] += 1
  return counts
}

// '' means the choice is invalid or "other" was left blank.
export function combineSuspendReason(choice: string, other: string): string {
  if (!SUSPEND_REASONS.includes(choice)) return ''
  return choice === OTHER_REASON ? other.trim() : choice
}

// Suspending does not release a vehicle and the backend rejects any other owner, so every account with a vehicle_id owns it
// (this includes the selected driver's own vehicle).
export function availableVehicles<T extends { id: string }>(vehicles: T[], drivers: DriverAccount[]): T[] {
  // JSON mode stores the spelling the driver typed, so compare ignoring case.
  const taken = new Set(drivers.filter(d => d.vehicle_id).map(d => d.vehicle_id!.toLowerCase()))
  return vehicles.filter(v => !taken.has(v.id.toLowerCase()))
}

// A form opened for one driver must never act on another.
export function formStillValid(formDriverId: string | null, selectedId: string | null): boolean {
  return formDriverId !== null && formDriverId === selectedId
}

export function filterDrivers(drivers: DriverAccount[], filter: 'all' | DriverStatus): DriverAccount[] {
  return filter === 'all' ? drivers : drivers.filter(d => d.status === filter)
}

export function isValidPin(pin: string): boolean {
  return /^\d{4,6}$/.test(pin)
}

// Keep the selected id if still listed, else the first row, else null.
export function resolveSelection(drivers: DriverAccount[], selectedId: string | null): string | null {
  if (selectedId && drivers.some(d => d.id === selectedId)) return selectedId
  return drivers[0]?.id ?? null
}

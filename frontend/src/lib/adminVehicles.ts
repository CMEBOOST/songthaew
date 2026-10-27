import { request } from './adminDrivers'

export type VehicleFilter = 'all' | 'active' | 'disabled'
export type AdminVehicle = {
  id: string
  route_id: string
  direction: 'outbound' | 'inbound'
  status: string
  connection_state?: string
  last_updated: string | null
  disabled: boolean
  disabled_at: string | null
  driver: { id: string; username: string; status: string } | null
}
export type VehicleBadge = { label: 'วิ่ง' | 'ออฟไลน์' | 'ปิดใช้'; tone: 'success' | 'muted' | 'warning' }

const vehiclePath = (id: string, action: string) => `/api/admin/vehicles/${encodeURIComponent(id)}/${action}`

export function fetchAdminVehicles(token: string, state?: VehicleFilter): Promise<AdminVehicle[]> {
  return request(token, state ? `/api/admin/vehicles?state=${state}` : '/api/admin/vehicles', 'GET')
}
export function disableVehicle(token: string, id: string): Promise<AdminVehicle> {
  return request(token, vehiclePath(id, 'disable'), 'POST')
}
export function enableVehicle(token: string, id: string): Promise<AdminVehicle> {
  return request(token, vehiclePath(id, 'enable'), 'POST')
}

export function filterVehicles(vehicles: AdminVehicle[], filter: VehicleFilter): AdminVehicle[] {
  if (filter === 'all') return vehicles
  return vehicles.filter(v => (filter === 'disabled') === v.disabled)
}

export function countVehicles(vehicles: AdminVehicle[]): Record<VehicleFilter, number> {
  const disabled = vehicles.filter(v => v.disabled).length
  return { all: vehicles.length, active: vehicles.length - disabled, disabled }
}

// Disabled always wins over the running status.
export function vehicleBadge(v: AdminVehicle): VehicleBadge {
  if (v.disabled) return { label: 'ปิดใช้', tone: 'warning' }
  if (v.status === 'running') return { label: 'วิ่ง', tone: 'success' }
  return { label: 'ออฟไลน์', tone: 'muted' }
}

export function disableConfirmText(v: AdminVehicle): { title: string; lines: string[] } {
  const lines: string[] = []
  if (v.status === 'running') lines.push('รถกำลังวิ่งอยู่')
  if (v.driver) lines.push(`คนขับ ${v.driver.username} จะส่งพิกัดไม่ได้`)
  lines.push('รถจะหายจากแผนที่ผู้โดยสาร')
  return { title: `ปิดใช้รถ ${v.id}?`, lines }
}

// A dialog opened for one vehicle must never act on another.
export function vehicleStillValid(formVehicleId: string | null, selectedId: string | null): boolean {
  return formVehicleId !== null && formVehicleId === selectedId
}

export const disabledNotice = (id: string) => `ปิดใช้รถ ${id} แล้ว`
export const enabledNotice = (id: string) => `เปิดใช้รถ ${id} อีกครั้ง`

// Keep the selection if it is still listed, otherwise the first visible vehicle.
export function resolveVehicleSelection(vehicles: AdminVehicle[], selectedId: string | null): string | null {
  if (selectedId && vehicles.some(v => v.id === selectedId)) return selectedId
  return vehicles[0]?.id ?? null
}

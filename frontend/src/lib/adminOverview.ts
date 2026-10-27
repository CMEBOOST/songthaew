import type { RouteData, Vehicle } from '../types'
import type { VisitDay } from './adminVisits'

export type AdminPageKey = 'home' | 'live' | 'drivers' | 'vehicles' | 'routes' | 'reports'
export type Alert = {
  id: string
  severity: 'high' | 'medium' | 'low'
  title: string
  detail: string
  action: { label: string; page: AdminPageKey; vehicleId?: string }
}

const isStale = (v: Vehicle) => v.status === 'running' && v.connection_state === 'stale'

// '' when the timestamp is missing or invalid, so the title can omit the duration.
function ageText(lastUpdated: string | null | undefined, now: number): string {
  const parsed = lastUpdated ? Date.parse(lastUpdated) : NaN
  if (Number.isNaN(parsed)) return ''
  const seconds = Math.max(0, Math.floor((now - parsed) / 1000))
  return seconds < 60 ? ` ${seconds} วินาที` : ` ${Math.floor(seconds / 60)} นาที`
}

export function buildAlerts(input: { vehicles: Vehicle[]; pendingCount: number; newReportCount: number; now?: number }): Alert[] {
  const now = input.now ?? Date.now()
  const alerts: Alert[] = input.vehicles.filter(isStale).map(v => ({
    id: `stale-${v.id}`,
    severity: 'high',
    title: `รถ ${v.id} ไม่ส่งพิกัด${ageText(v.last_updated, now) && `มา${ageText(v.last_updated, now)}`}`,
    detail: `สาย ${v.route_id}`,
    action: { label: 'ดูบนแผนที่', page: 'home', vehicleId: v.id },
  }))
  if (input.pendingCount > 0) {
    alerts.push({
      id: 'pending',
      severity: 'medium',
      title: `คนขับรออนุมัติ ${input.pendingCount} คน`,
      detail: 'ตรวจสอบและอนุมัติที่หน้าคนขับ',
      action: { label: 'ตรวจสอบ', page: 'drivers' },
    })
  }
  if (input.newReportCount > 0) {
    alerts.push({
      id: 'reports',
      severity: 'medium',
      title: `เรื่องที่ผู้ใช้แจ้งใหม่ ${input.newReportCount} เรื่อง`,
      detail: 'ดูรายละเอียดที่หน้าเรื่องที่ผู้ใช้แจ้ง',
      action: { label: 'เริ่มตรวจ', page: 'reports' },
    })
  }
  return alerts
}

export function visitTrend(daily: VisitDay[]): { last7: number; previous7: number; percent: number | null } {
  const sum = (days: VisitDay[]) => days.reduce((total, d) => total + d.visitors, 0)
  const last7 = sum(daily.slice(-7))
  const previous7 = sum(daily.slice(-14, -7))
  return { last7, previous7, percent: previous7 === 0 ? null : Math.round(((last7 - previous7) / previous7) * 100) }
}

export function routeSummary(routes: RouteData[], vehicles: Vehicle[]) {
  return routes.map(route => {
    const own = vehicles.filter(v => v.route_id === route.id)
    const stale = own.filter(isStale).length
    return {
      routeId: route.id,
      name: route.name,
      color: route.color,
      total: own.length,
      running: own.filter(v => v.status === 'running').length,
      stale,
      ok: stale === 0,
    }
  })
}

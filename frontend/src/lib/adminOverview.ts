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

const MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.']
const pad = (n: number) => String(n).padStart(2, '0')

// Local HH:MM, or '' for an invalid timestamp.
export function formatClock(value: string | number | Date): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : `${pad(date.getHours())}:${pad(date.getMinutes())}`
}

// HH:MM for today, '25 ต.ค. 14:20' for other days.
export function formatActivityTime(iso: string, now: number = Date.now()): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const today = new Date(now)
  const sameDay = date.getFullYear() === today.getFullYear() && date.getMonth() === today.getMonth() && date.getDate() === today.getDate()
  return sameDay ? formatClock(date) : `${date.getDate()} ${MONTHS[date.getMonth()]} ${formatClock(date)}`
}

export function statusPill(alerts: Alert[]): { label: string; tone: 'ok' | 'warn' } {
  return alerts.some(a => a.severity === 'high') ? { label: 'มีรถขาดสัญญาณ', tone: 'warn' } : { label: 'ระบบปกติ', tone: 'ok' }
}

export function sliceDays<T>(daily: T[], range: 7 | 14): T[] {
  return daily.slice(-range)
}

export function overviewStats(input: { vehicles: Vehicle[]; visitorsToday: number; pendingCount: number; newReportCount: number }) {
  const running = input.vehicles.filter(v => v.status === 'running').length
  const stale = input.vehicles.filter(isStale).length
  return {
    running: { value: `${running}/${input.vehicles.length}`, sub: input.vehicles.length === 0 ? 'ยังไม่มีรถ' : stale === 0 ? 'ครบทุกคัน' : `ขาดสัญญาณ ${stale} คัน` },
    visitors: input.visitorsToday,
    pending: input.pendingCount,
    reports: input.newReportCount,
  }
}

export function trendText(percent: number | null): string {
  if (percent === null) return ''
  if (percent === 0) return '0% จากสัปดาห์ก่อน'
  return `${percent > 0 ? '▲' : '▼'} ${Math.abs(percent)}% จากสัปดาห์ก่อน`
}

function shortDay(day: string): string {
  const match = /^\d{4}-(\d{2})-(\d{2})$/.exec(day)
  return match ? `${Number(match[2])} ${MONTHS[Number(match[1]) - 1] ?? ''}`.trim() : day
}

export function visitSummaryText(daily: VisitDay[]): string {
  return `ผู้เข้าชมรายวัน: ${daily.map(d => `${shortDay(d.day)} ${d.visitors} คน`).join(', ')}`
}

export function rangeTotal(days: VisitDay[]): number {
  return days.reduce((total, d) => total + d.visitors, 0)
}

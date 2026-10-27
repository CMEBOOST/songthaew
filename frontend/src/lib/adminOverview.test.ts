import { describe, expect, it } from 'vitest'
import { rangeTotal, buildAlerts, formatActivityTime, formatClock, overviewStats, sliceDays, statusPill, trendText, visitSummaryText, routeSummary, visitTrend } from './adminOverview'
import type { RouteData, Vehicle } from '../types'

const NOW = Date.parse('2026-10-27T10:00:00Z')
const iso = (secondsAgo: number) => new Date(NOW - secondsAgo * 1000).toISOString()
const veh = (over: Partial<Vehicle> & { id: string }): Vehicle =>
  ({ route_id: 'r1', direction: 'outbound', status: 'running', connection_state: 'online', last_updated: iso(5), ...over })

describe('buildAlerts', () => {
  it('is empty when all is well', () => {
    expect(buildAlerts({ vehicles: [veh({ id: 'a' })], pendingCount: 0, newReportCount: 0, now: NOW })).toEqual([])
  })
  it('ignores offline vehicles even if stale', () => {
    expect(buildAlerts({ vehicles: [veh({ id: 'a', status: 'offline', connection_state: 'stale' })], pendingCount: 0, newReportCount: 0, now: NOW })).toEqual([])
  })
  it('ignores running vehicles that are not stale', () => {
    expect(buildAlerts({ vehicles: [veh({ id: 'a', connection_state: 'online' })], pendingCount: 0, newReportCount: 0, now: NOW })).toEqual([])
  })
  it('describes a stale vehicle in seconds', () => {
    const [a] = buildAlerts({ vehicles: [veh({ id: 'M-01', route_id: 'r9', connection_state: 'stale', last_updated: iso(45) })], pendingCount: 0, newReportCount: 0, now: NOW })
    expect(a.severity).toBe('high')
    expect(a.title).toBe('รถ M-01 ไม่ส่งพิกัดมา 45 วินาที')
    expect(a.detail).toBe('สาย r9')
    expect(a.action).toEqual({ label: 'ดูบนแผนที่', page: 'home', vehicleId: 'M-01' })
  })
  it('describes a stale vehicle in minutes (floored)', () => {
    const [a] = buildAlerts({ vehicles: [veh({ id: 'M-01', connection_state: 'stale', last_updated: iso(60) })], pendingCount: 0, newReportCount: 0, now: NOW })
    expect(a.title).toBe('รถ M-01 ไม่ส่งพิกัดมา 1 นาที')
    const [b] = buildAlerts({ vehicles: [veh({ id: 'M-01', connection_state: 'stale', last_updated: iso(179) })], pendingCount: 0, newReportCount: 0, now: NOW })
    expect(b.title).toBe('รถ M-01 ไม่ส่งพิกัดมา 2 นาที')
  })
  it('omits the duration when last_updated is missing or invalid', () => {
    for (const last_updated of [null, undefined, 'not-a-date']) {
      const [a] = buildAlerts({ vehicles: [veh({ id: 'M-01', connection_state: 'stale', last_updated })], pendingCount: 0, newReportCount: 0, now: NOW })
      expect(a.title).toBe('รถ M-01 ไม่ส่งพิกัด')
    }
  })
  it('orders high, then pending, then reports', () => {
    const alerts = buildAlerts({ vehicles: [veh({ id: 'a', connection_state: 'stale' })], pendingCount: 2, newReportCount: 3, now: NOW })
    expect(alerts.map(a => a.id)).toEqual(['stale-a', 'pending', 'reports'])
    expect(alerts[1]).toEqual({ id: 'pending', severity: 'medium', title: 'คนขับรออนุมัติ 2 คน', detail: 'ตรวจสอบและอนุมัติที่หน้าคนขับ', action: { label: 'ตรวจสอบ', page: 'drivers' } })
    expect(alerts[2].title).toBe('เรื่องที่ผู้ใช้แจ้งใหม่ 3 เรื่อง')
    expect(alerts[2].action).toEqual({ label: 'เริ่มตรวจ', page: 'reports' })
    expect(alerts[2].severity).toBe('medium')
  })
})

describe('visitTrend', () => {
  const days = (values: number[]) => values.map((visitors, i) => ({ day: `d${i}`, visitors, visits: visitors }))
  it('compares the last 7 with the previous 7', () => {
    expect(visitTrend(days([...Array(7).fill(10), ...Array(7).fill(15)]))).toEqual({ last7: 105, previous7: 70, percent: 50 })
  })
  it('works with fewer than 14 days', () => {
    expect(visitTrend(days([1, 2, 3]))).toEqual({ last7: 6, previous7: 0, percent: null })
    expect(visitTrend(days([5, 1, 1, 1, 1, 1, 1, 1, 1]))).toEqual({ last7: 7, previous7: 6, percent: 17 })
  })
  it('is null percent when previous7 is 0', () => {
    expect(visitTrend([])).toEqual({ last7: 0, previous7: 0, percent: null })
  })
})

describe('routeSummary', () => {
  const routes: RouteData[] = [
    { id: 'r1', name: 'สาย 1', label: '1', color: '#f00' },
    { id: 'r2', name: 'สาย 2', label: '2', color: '#0f0' },
  ]
  it('counts total, running and stale per route', () => {
    const vehicles = [
      veh({ id: 'a' }),
      veh({ id: 'b', connection_state: 'stale' }),
      veh({ id: 'c', status: 'offline' }),
      veh({ id: 'd', route_id: 'r2' }),
      veh({ id: 'e', route_id: 'other' }),
    ]
    expect(routeSummary(routes, vehicles)).toEqual([
      { routeId: 'r1', name: 'สาย 1', color: '#f00', total: 3, running: 2, stale: 1, ok: false },
      { routeId: 'r2', name: 'สาย 2', color: '#0f0', total: 1, running: 1, stale: 0, ok: true },
    ])
  })
  it('does not count an offline stale vehicle as a problem', () => {
    expect(routeSummary(routes, [veh({ id: 'a', status: 'offline', connection_state: 'stale' })])[0])
      .toMatchObject({ total: 1, running: 0, stale: 0, ok: true })
  })
})

describe('formatClock / formatActivityTime', () => {
  const at = (h: number, m: number, d = 27) => new Date(2026, 9, d, h, m).toISOString()
  const now = new Date(2026, 9, 27, 18, 0).getTime()
  it('formats HH:MM with zero padding', () => {
    expect(formatClock(new Date(2026, 9, 27, 9, 5).getTime())).toBe('09:05')
  })
  it('returns empty for invalid input', () => {
    expect(formatClock('nope')).toBe('')
    expect(formatActivityTime('nope', now)).toBe('')
  })
  it('shows only the time for today', () => {
    expect(formatActivityTime(at(14, 20), now)).toBe('14:20')
  })
  it('adds the date when not today', () => {
    expect(formatActivityTime(at(14, 20, 25), now)).toBe('25 ต.ค. 14:20')
  })
})

describe('statusPill', () => {
  const base = { id: 'x', title: '', detail: '', action: { label: '', page: 'home' as const } }
  it('is normal without high alerts', () => {
    expect(statusPill([])).toEqual({ label: 'ระบบปกติ', tone: 'ok' })
    expect(statusPill([{ ...base, severity: 'medium' }])).toEqual({ label: 'ระบบปกติ', tone: 'ok' })
  })
  it('warns on a high alert', () => {
    expect(statusPill([{ ...base, severity: 'high' }])).toEqual({ label: 'มีรถขาดสัญญาณ', tone: 'warn' })
  })
})

describe('sliceDays', () => {
  const days = Array.from({ length: 14 }, (_, i) => ({ day: `d${i}`, visitors: i, visits: i }))
  it('takes the last N days', () => {
    expect(sliceDays(days, 7).map(d => d.day)).toEqual(['d7', 'd8', 'd9', 'd10', 'd11', 'd12', 'd13'])
    expect(sliceDays(days, 14)).toHaveLength(14)
    expect(sliceDays(days.slice(0, 3), 7)).toHaveLength(3)
  })
})

describe('overviewStats', () => {
  const vehicles = [veh({ id: 'a' }), veh({ id: 'b', connection_state: 'stale' }), veh({ id: 'c', status: 'offline' })]
  it('summarises running vehicles and stale count', () => {
    const s = overviewStats({ vehicles, visitorsToday: 12, pendingCount: 2, newReportCount: 3 })
    expect(s.running).toEqual({ value: '2/3', sub: 'ขาดสัญญาณ 1 คัน' })
    expect(s.visitors).toBe(12)
    expect(s.pending).toBe(2)
    expect(s.reports).toBe(3)
  })
  it('says all vehicles are fine', () => {
    expect(overviewStats({ vehicles: [veh({ id: 'a' })], visitorsToday: 0, pendingCount: 0, newReportCount: 0 }).running).toEqual({ value: '1/1', sub: 'ครบทุกคัน' })
  })
})

describe('trendText', () => {
  it('formats up, down, flat and unknown', () => {
    expect(trendText(50)).toBe('▲ 50% จากสัปดาห์ก่อน')
    expect(trendText(-20)).toBe('▼ 20% จากสัปดาห์ก่อน')
    expect(trendText(0)).toBe('0% จากสัปดาห์ก่อน')
    expect(trendText(null)).toBe('')
  })
})

describe('visitSummaryText', () => {
  it('lists each day for screen readers', () => {
    const t = visitSummaryText([{ day: '2026-10-26', visitors: 3, visits: 5 }, { day: '2026-10-27', visitors: 4, visits: 6 }])
    expect(t).toBe('ผู้เข้าชมรายวัน: 26 ต.ค. 3 คน, 27 ต.ค. 4 คน')
  })
})

describe('rangeTotal', () => {
  const d = (n: number) => ({ day: 'x', visitors: n, visits: n })
  it('sums daily visitors', () => {
    expect(rangeTotal([d(1), d(2), d(3)])).toBe(6)
    expect(rangeTotal([])).toBe(0)
  })
})

describe('edge cases', () => {
  it('formatActivityTime: yesterday 23:59 vs today 00:01', () => {
    const now = new Date(2026, 9, 27, 0, 30).getTime()
    expect(formatActivityTime(new Date(2026, 9, 26, 23, 59).toISOString(), now)).toBe('26 ต.ค. 23:59')
    expect(formatActivityTime(new Date(2026, 9, 27, 0, 1).toISOString(), now)).toBe('00:01')
  })
  it('formatActivityTime: same day and month in another year shows the date', () => {
    const now = new Date(2026, 9, 27, 12, 0).getTime()
    expect(formatActivityTime(new Date(2025, 9, 27, 9, 5).toISOString(), now)).toBe('27 ต.ค. 09:05')
  })
  it('overviewStats with no vehicles', () => {
    expect(overviewStats({ vehicles: [], visitorsToday: 0, pendingCount: 0, newReportCount: 0 }).running).toEqual({ value: '0/0', sub: 'ยังไม่มีรถ' })
  })
  it('visitSummaryText handles empty and malformed days', () => {
    expect(visitSummaryText([])).toBe('ผู้เข้าชมรายวัน: ')
    expect(visitSummaryText([{ day: 'bad', visitors: 2, visits: 2 }, { day: '2026-13-05', visitors: 1, visits: 1 }])).toBe('ผู้เข้าชมรายวัน: bad 2 คน, 5 1 คน')
  })
})

import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  countVehicles, disableConfirmText, disableVehicle, disabledNotice, enableVehicle, enabledNotice, fetchAdminVehicles,
  filterVehicles, resolveVehicleSelection, vehicleBadge, vehicleStillValid,
} from './adminVehicles'
import type { AdminVehicle } from './adminVehicles'
import { AdminError } from './adminDrivers'

afterEach(() => { vi.unstubAllGlobals() })

function stub(body: unknown = {}, status = 200) {
  const fetchMock = vi.fn().mockResolvedValue({ ok: status < 400, status, json: async () => body })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

const mk = (id: string, over: Partial<AdminVehicle> = {}): AdminVehicle => ({
  id, route_id: 'r1', direction: 'outbound', status: 'offline', last_updated: null, disabled: false, disabled_at: null, driver: null, ...over,
})

describe('endpoints', () => {
  it('fetchAdminVehicles without a state', async () => {
    const f = stub([])
    await expect(fetchAdminVehicles('tok')).resolves.toEqual([])
    const [url, init] = f.mock.calls[0]
    expect(String(url)).toMatch(/\/api\/admin\/vehicles$/)
    expect(init.method).toBe('GET')
    expect(init.headers.Authorization).toBe('Bearer tok')
  })
  it('fetchAdminVehicles with a state', async () => {
    const f = stub([])
    await fetchAdminVehicles('tok', 'disabled')
    expect(String(f.mock.calls[0][0])).toMatch(/\/api\/admin\/vehicles\?state=disabled$/)
  })
  it('disable and enable POST without a body to the encoded id', async () => {
    for (const [fn, name] of [[disableVehicle, 'disable'], [enableVehicle, 'enable']] as const) {
      const f = stub(mk('M 01'))
      await expect(fn('tok', 'M 01')).resolves.toEqual(mk('M 01'))
      const [url, init] = f.mock.calls[0]
      expect(String(url)).toMatch(new RegExp(`/api/admin/vehicles/M%2001/${name}$`))
      expect(init.method).toBe('POST')
      expect(init.headers.Authorization).toBe('Bearer tok')
      expect(init.body).toBeUndefined()
    }
  })
  it('maps 401, 404 and 409 to AdminError with status and detail', async () => {
    for (const [status, detail] of [[401, 'หมดอายุ'], [404, 'ไม่พบรถ'], [409, 'รถนี้อยู่ในสถานะปิดใช้ ทำรายการนี้ไม่ได้']] as const) {
      stub({ detail }, status)
      const err = await disableVehicle('tok', 'M-01').catch((e: unknown) => e) as AdminError
      expect(err).toBeInstanceOf(AdminError)
      expect(err.status).toBe(status)
      expect(err.message).toBe(detail)
    }
  })
  it('maps a rejected fetch to status 0 with the neutral message', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')))
    const err = await fetchAdminVehicles('tok').catch((e: unknown) => e) as AdminError
    expect(err).toBeInstanceOf(AdminError)
    expect(err.status).toBe(0)
    expect(err.message).toBe('เชื่อมต่อไม่สำเร็จ')
  })
})

describe('list helpers', () => {
  const list = [mk('a'), mk('b', { disabled: true }), mk('c', { status: 'running' })]
  it('filterVehicles', () => {
    expect(filterVehicles(list, 'all')).toHaveLength(3)
    expect(filterVehicles(list, 'active').map(v => v.id)).toEqual(['a', 'c'])
    expect(filterVehicles(list, 'disabled').map(v => v.id)).toEqual(['b'])
    expect(filterVehicles([], 'disabled')).toEqual([])
  })
  it('countVehicles', () => {
    expect(countVehicles([])).toEqual({ all: 0, active: 0, disabled: 0 })
    expect(countVehicles(list)).toEqual({ all: 3, active: 2, disabled: 1 })
  })
  it('vehicleBadge: disabled always wins', () => {
    expect(vehicleBadge(mk('a', { status: 'running' }))).toEqual({ label: 'วิ่ง', tone: 'success' })
    expect(vehicleBadge(mk('a'))).toEqual({ label: 'ออฟไลน์', tone: 'muted' })
    expect(vehicleBadge(mk('a', { status: 'running', disabled: true }))).toEqual({ label: 'ปิดใช้', tone: 'warning' })
    expect(vehicleBadge(mk('a', { disabled: true }))).toEqual({ label: 'ปิดใช้', tone: 'warning' })
  })
  it('vehicleStillValid', () => {
    expect(vehicleStillValid('a', 'a')).toBe(true)
    expect(vehicleStillValid('a', 'b')).toBe(false)
    expect(vehicleStillValid('a', null)).toBe(false)
    expect(vehicleStillValid(null, 'a')).toBe(false)
    expect(vehicleStillValid(null, null)).toBe(false)
  })
})

describe('confirm text and notices', () => {
  const driver = { id: 'd1', username: 'somchai', status: 'active' }
  it('running vehicle with a driver', () => {
    expect(disableConfirmText(mk('M-01', { status: 'running', driver }))).toEqual({
      title: 'ปิดใช้รถ M-01?',
      lines: ['รถกำลังวิ่งอยู่', 'คนขับ somchai จะส่งพิกัดไม่ได้', 'รถจะหายจากแผนที่ผู้โดยสาร'],
    })
  })
  it('offline vehicle without a driver', () => {
    expect(disableConfirmText(mk('M-02'))).toEqual({ title: 'ปิดใช้รถ M-02?', lines: ['รถจะหายจากแผนที่ผู้โดยสาร'] })
  })
  it('running without a driver and offline with a driver', () => {
    expect(disableConfirmText(mk('M-03', { status: 'running' })).lines).toEqual(['รถกำลังวิ่งอยู่', 'รถจะหายจากแผนที่ผู้โดยสาร'])
    expect(disableConfirmText(mk('M-04', { driver })).lines).toEqual(['คนขับ somchai จะส่งพิกัดไม่ได้', 'รถจะหายจากแผนที่ผู้โดยสาร'])
  })
  it('notices', () => {
    expect(disabledNotice('M-01')).toBe('ปิดใช้รถ M-01 แล้ว')
    expect(enabledNotice('M-01')).toBe('เปิดใช้รถ M-01 อีกครั้ง')
  })
})

describe('resolveVehicleSelection', () => {
  const list = [mk('A'), mk('B')]
  it('keeps a selection that is still visible', () => { expect(resolveVehicleSelection(list, 'B')).toBe('B') })
  it('falls back to the first visible vehicle when the selection is hidden or gone', () => {
    expect(resolveVehicleSelection(list, 'Z')).toBe('A')
    expect(resolveVehicleSelection(list, null)).toBe('A')
  })
  it('is null for an empty list', () => { expect(resolveVehicleSelection([], 'A')).toBeNull() })
})

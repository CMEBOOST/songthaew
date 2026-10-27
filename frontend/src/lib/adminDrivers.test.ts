import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  AdminError, SUSPEND_REASONS, actionsFor, approveDriver, changeDriverVehicle, combineSuspendReason, countByStatus,
  describeActivity, availableVehicles, formStillValid, filterDrivers, isValidPin, resolveSelection, fetchAdminLog, fetchDrivers, reactivateDriver, rejectDriver, resetDriverPin, statusLabel, suspendDriver,
} from './adminDrivers'
import type { ActivityEntry, DriverAccount, RejectResult } from './adminDrivers'

afterEach(() => { vi.unstubAllGlobals() })

function stub(body: unknown = {}, status = 200) {
  const fetchMock = vi.fn().mockResolvedValue({ ok: status < 400, status, json: async () => body })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

describe('endpoints', () => {
  it('fetchDrivers without a filter', async () => {
    const f = stub([])
    await expect(fetchDrivers('tok')).resolves.toEqual([])
    const [url, init] = f.mock.calls[0]
    expect(String(url)).toMatch(/\/api\/admin\/drivers$/)
    expect(init.headers.Authorization).toBe('Bearer tok')
  })
  it('fetchDrivers with a status filter', async () => {
    const f = stub([])
    await fetchDrivers('tok', 'pending')
    expect(String(f.mock.calls[0][0])).toMatch(/\/api\/admin\/drivers\?status=pending$/)
  })
  it('approve, reject and reactivate POST without a body', async () => {
    for (const [fn, name] of [[approveDriver, 'approve'], [rejectDriver, 'reject'], [reactivateDriver, 'reactivate']] as const) {
      const f = stub({ ok: true })
      await fn('tok', 'd1')
      const [url, init] = f.mock.calls[0]
      expect(String(url)).toMatch(new RegExp(`/api/admin/drivers/d1/${name}$`))
      expect(init.method).toBe('POST')
      expect(init.headers.Authorization).toBe('Bearer tok')
      expect(init.body).toBeUndefined()
      expect(init.headers['Content-Type']).toBeUndefined()
    }
  })
  it('returns the parsed account or reject result', async () => {
    const account: DriverAccount = { id: 'd1', username: 'u', status: 'active', status_note: null, vehicle_id: 'M-01', route_id: 'r1', created_at: null, last_login_at: null }
    stub(account)
    await expect(approveDriver('tok', 'd1')).resolves.toEqual(account)
    const result: RejectResult = { username: 'u', vehicle_id: 'M-01', vehicle_deleted: true }
    stub(result)
    await expect(rejectDriver('tok', 'd1')).resolves.toEqual(result)
  })
  it('suspend sends the reason', async () => {
    const f = stub({})
    await suspendDriver('tok', 'd1', 'ขับผิดกฎ')
    const [url, init] = f.mock.calls[0]
    expect(String(url)).toMatch(/\/d1\/suspend$/)
    expect(init.method).toBe('POST')
    expect(init.headers['Content-Type']).toBe('application/json')
    expect(JSON.parse(init.body)).toEqual({ reason: 'ขับผิดกฎ' })
  })
  it('changeDriverVehicle sends vehicle_id', async () => {
    const f = stub({})
    await changeDriverVehicle('tok', 'd1', 'M-02')
    const [url, init] = f.mock.calls[0]
    expect(String(url)).toMatch(/\/d1\/vehicle$/)
    expect(JSON.parse(init.body)).toEqual({ vehicle_id: 'M-02' })
  })
  it('resetDriverPin sends pin', async () => {
    const f = stub({})
    await resetDriverPin('tok', 'd1', '1234')
    const [url, init] = f.mock.calls[0]
    expect(String(url)).toMatch(/\/d1\/pin$/)
    expect(JSON.parse(init.body)).toEqual({ pin: '1234' })
  })
  it('fetchAdminLog passes the limit', async () => {
    const f = stub([])
    await fetchAdminLog('tok', 20)
    expect(String(f.mock.calls[0][0])).toMatch(/\/api\/admin\/log\?limit=20$/)
  })
})

describe('errors', () => {
  it('maps 401 and 409 to AdminError with status and detail', async () => {
    stub({ detail: 'หมดอายุ' }, 401)
    let err = await approveDriver('tok', 'd1').catch((e: unknown) => e) as AdminError
    expect(err).toBeInstanceOf(AdminError)
    expect(err.status).toBe(401)
    expect(err.message).toBe('หมดอายุ')
    stub({ detail: 'สถานะเปลี่ยนแล้ว' }, 409)
    err = await approveDriver('tok', 'd1').catch((e: unknown) => e) as AdminError
    expect(err.status).toBe(409)
    expect(err.message).toBe('สถานะเปลี่ยนแล้ว')
  })
  it('falls back to a generic message without detail', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 500, json: async () => { throw new Error('x') } }))
    const err = await fetchDrivers('tok').catch((e: unknown) => e) as AdminError
    expect(err.status).toBe(500)
    expect(err.message).toBeTruthy()
  })
  it('maps a rejected fetch to status 0', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')))
    const err = await fetchAdminLog('tok', 5).catch((e: unknown) => e) as AdminError
    expect(err).toBeInstanceOf(AdminError)
    expect(err.status).toBe(0)
    expect(err.message).toBe('เชื่อมต่อไม่สำเร็จ')
  })
})

describe('describeActivity', () => {
  const e = (action: string, detail: ActivityEntry['detail'] = null): ActivityEntry =>
    ({ at: '2026-10-27T01:00:00Z', admin: 'admin', action, target: 'x', detail })
  it('describes each known action', () => {
    expect(describeActivity(e('driver.approve'))).toBe('admin อนุมัติ x')
    expect(describeActivity(e('driver.suspend', { reason: 'ขับผิดกฎ' }))).toBe('admin ระงับ x')
    expect(describeActivity(e('driver.reject'))).toBe('admin ปฏิเสธคำขอของ x')
    expect(describeActivity(e('driver.vehicle', { from: 'M-01', to: 'M-02' }))).toBe('admin เปลี่ยนรถของ x เป็น M-02')
    expect(describeActivity(e('driver.pin'))).toBe('admin ตั้ง PIN ใหม่ให้ x')
    expect(describeActivity(e('driver.reactivate'))).toBe('admin เปิดใช้งาน x อีกครั้ง')
  })
  it('describes vehicle disable and enable', () => {
    expect(describeActivity(e('vehicle.disable', { driver: 'u', was_running: true }))).toBe('admin ปิดใช้รถ x')
    expect(describeActivity(e('vehicle.enable'))).toBe('admin เปิดใช้รถ x อีกครั้ง')
  })
  it('handles a vehicle change without detail and unknown actions', () => {
    expect(describeActivity(e('driver.vehicle'))).toBe('admin เปลี่ยนรถของ x')
    expect(describeActivity(e('foo.bar'))).toBe('admin ทำรายการ foo.bar')
  })
})

describe('helpers', () => {
  const acc = (status: DriverAccount['status']): DriverAccount =>
    ({ id: 'i', username: 'u', status, status_note: null, vehicle_id: null, route_id: null, created_at: null, last_login_at: null })
  it('SUSPEND_REASONS matches the backend', () => {
    expect(SUSPEND_REASONS).toEqual(['ปิดแอปไม่ส่งพิกัด', 'ขับผิดกฎ', 'ลาออก/เลิกขับ', 'ข้อมูลไม่ถูกต้อง', 'อื่นๆ'])
  })
  it('actionsFor', () => {
    expect(actionsFor('pending')).toEqual(['approve', 'reject', 'vehicle'])
    expect(actionsFor('active')).toEqual(['vehicle', 'pin', 'suspend'])
    expect(actionsFor('inactive')).toEqual(['reactivate'])
  })
  it('statusLabel', () => {
    expect(statusLabel('pending')).toBe('รออนุมัติ')
    expect(statusLabel('active')).toBe('ใช้งานอยู่')
    expect(statusLabel('inactive')).toBe('ระงับ')
  })
  it('countByStatus', () => {
    expect(countByStatus([])).toEqual({ all: 0, pending: 0, active: 0, inactive: 0 })
    expect(countByStatus([acc('pending'), acc('active'), acc('active'), acc('inactive')]))
      .toEqual({ all: 4, pending: 1, active: 2, inactive: 1 })
  })
  it('combineSuspendReason', () => {
    expect(combineSuspendReason('ขับผิดกฎ', 'ignored')).toBe('ขับผิดกฎ')
    expect(combineSuspendReason('อื่นๆ', '  ไม่มา  ')).toBe('ไม่มา')
    expect(combineSuspendReason('อื่นๆ', '   ')).toBe('')
    expect(combineSuspendReason('', 'x')).toBe('')
    expect(combineSuspendReason('ไม่มีในรายการ', 'x')).toBe('')
  })
})

describe('driver page helpers', () => {
  const mk = (id: string, status: DriverAccount['status'], vehicle_id: string | null = null): DriverAccount => ({
    id, username: id, status, status_note: null, vehicle_id, route_id: null, created_at: null, last_login_at: null,
  })
  const list = [mk('a', 'pending', 'V1'), mk('b', 'active', 'V2'), mk('c', 'inactive', 'V3')]

  it('availableVehicles excludes every vehicle that any account owns', () => {
    const vehicles = [{ id: 'V1' }, { id: 'V2' }, { id: 'V3' }, { id: 'V4' }]
    expect(availableVehicles(vehicles, list).map(v => v.id)).toEqual(['V4'])
  })

  it('availableVehicles compares vehicle ids ignoring case', () => {
    const typed = [mk('a', 'active', 'm-02')]
    expect(availableVehicles([{ id: 'M-02' }, { id: 'M-03' }], typed).map(v => v.id)).toEqual(['M-03'])
  })

  it('formStillValid only when the form driver is the selected one', () => {
    expect(formStillValid('a', 'a')).toBe(true)
    expect(formStillValid('a', 'b')).toBe(false)
    expect(formStillValid('a', null)).toBe(false)
    expect(formStillValid(null, 'a')).toBe(false)
  })

  it('filterDrivers filters by status or returns all', () => {
    expect(filterDrivers(list, 'all')).toHaveLength(3)
    expect(filterDrivers(list, 'active').map(d => d.id)).toEqual(['b'])
  })

  it('isValidPin accepts 4-6 digits only', () => {
    expect(isValidPin('1234')).toBe(true)
    expect(isValidPin('123456')).toBe(true)
    expect(isValidPin('123')).toBe(false)
    expect(isValidPin('1234567')).toBe(false)
    expect(isValidPin('12a4')).toBe(false)
    expect(isValidPin('')).toBe(false)
  })

  it('resolveSelection keeps the selection, else falls back to the first row, else null', () => {
    expect(resolveSelection(list, 'b')).toBe('b')
    expect(resolveSelection(list, 'zzz')).toBe('a')
    expect(resolveSelection(list, null)).toBe('a')
    expect(resolveSelection([], 'a')).toBeNull()
  })
})

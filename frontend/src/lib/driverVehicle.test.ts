import { afterEach, describe, expect, it, vi } from 'vitest'
import { DriverVehicleError, fetchSelfVehicle, isVehicleDisabledResponse, nextDisabledPollDelay, nextDriverAction } from './driverVehicle'

afterEach(() => { vi.unstubAllGlobals() })

function stub(body: unknown = {}, status = 200) {
  const fetchMock = vi.fn().mockResolvedValue({ ok: status < 400, status, json: async () => body })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

describe('fetchSelfVehicle', () => {
  it('GETs /self with the driver token', async () => {
    const self = { id: 'M-01', route_id: 'r1', direction: 'outbound', status: 'offline', disabled: true }
    const f = stub(self)
    await expect(fetchSelfVehicle('tok', 'M 01')).resolves.toEqual(self)
    const [url, init] = f.mock.calls[0]
    expect(String(url)).toMatch(/\/api\/vehicles\/M%2001\/self$/)
    expect(init.method).toBe('GET')
    expect(init.headers.Authorization).toBe('Bearer tok')
  })
  it('exposes 401 as status 401', async () => {
    stub({ detail: 'หมดอายุ' }, 401)
    const err = await fetchSelfVehicle('tok', 'M-01').catch((e: unknown) => e) as DriverVehicleError
    expect(err).toBeInstanceOf(DriverVehicleError)
    expect(err.status).toBe(401)
    expect(err.message).toBe('หมดอายุ')
  })
  it('keeps other statuses and falls back to a generic message', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 404, json: async () => { throw new Error('x') } }))
    const err = await fetchSelfVehicle('tok', 'M-01').catch((e: unknown) => e) as DriverVehicleError
    expect(err.status).toBe(404)
    expect(err.message).toBeTruthy()
  })
  it('maps a rejected fetch to status 0', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')))
    const err = await fetchSelfVehicle('tok', 'M-01').catch((e: unknown) => e) as DriverVehicleError
    expect(err.status).toBe(0)
    expect(err.message).toBe('เชื่อมต่อไม่สำเร็จ')
  })
})

describe('isVehicleDisabledResponse', () => {
  it('is true only for 409 with code vehicle_disabled', () => {
    expect(isVehicleDisabledResponse(409, { detail: 'x', code: 'vehicle_disabled' })).toBe(true)
    expect(isVehicleDisabledResponse(409, { detail: 'x' })).toBe(false)
    expect(isVehicleDisabledResponse(409, { code: 'other' })).toBe(false)
    expect(isVehicleDisabledResponse(409, null)).toBe(false)
    expect(isVehicleDisabledResponse(409, 'vehicle_disabled')).toBe(false)
    expect(isVehicleDisabledResponse(200, { code: 'vehicle_disabled' })).toBe(false)
    expect(isVehicleDisabledResponse(403, { code: 'vehicle_disabled' })).toBe(false)
  })
})

describe('nextDisabledPollDelay', () => {
  it('polls every 30s only while disabled and visible', () => {
    expect(nextDisabledPollDelay(false, false)).toBeNull()
    expect(nextDisabledPollDelay(false, true)).toBeNull()
    expect(nextDisabledPollDelay(true, true)).toBeNull()
    expect(nextDisabledPollDelay(true, false)).toBe(30000)
  })
})

describe('nextDriverAction', () => {
  it('keeps going when the server accepted the call', () => {
    expect(nextDriverAction('ok')).toBe('continue')
  })
  it('stops and shows the disabled notice when the vehicle is disabled', () => {
    expect(nextDriverAction('vehicle_disabled')).toBe('show_disabled')
  })
  it('ends the session on 401', () => {
    expect(nextDriverAction('unauthorized')).toBe('end_session')
  })
  it('leaves the screen as it is on other failures', () => {
    expect(nextDriverAction('error')).toBe('keep')
  })
})

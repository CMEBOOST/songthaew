import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { VISIT_GAP_MS, getVisitorId, reportVisit, shouldCountVisit } from './visits'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

function fakeStorage() {
  const data = new Map<string, string>()
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value) },
    removeItem: (key: string) => { data.delete(key) },
    data,
  }
}

let storage: ReturnType<typeof fakeStorage>
beforeEach(() => {
  storage = fakeStorage()
  vi.stubGlobal('localStorage', storage)
  vi.stubGlobal('crypto', { randomUUID: () => '11111111-2222-4333-8444-555555555555' })
})
afterEach(() => { vi.unstubAllGlobals() })

function session() {
  storage.data.set('songthaew.session', JSON.stringify({ token: 't', role: 'admin', driverId: 'd', vehicleId: null, expiresAt: Date.now() + 100000 }))
}

describe('shouldCountVisit', () => {
  const now = 10 * VISIT_GAP_MS
  it('counts a first visit', () => { expect(shouldCountVisit({ hasSession: false, lastVisitAt: null, now })).toBe(true) })
  it('never counts staff', () => { expect(shouldCountVisit({ hasSession: true, lastVisitAt: null, now })).toBe(false) })
  it('does not count within 30 minutes', () => { expect(shouldCountVisit({ hasSession: false, lastVisitAt: now - 29 * 60 * 1000, now })).toBe(false) })
  it('counts at exactly 30 minutes', () => { expect(shouldCountVisit({ hasSession: false, lastVisitAt: now - VISIT_GAP_MS, now })).toBe(true) })
  it('counts when the clock went backwards', () => { expect(shouldCountVisit({ hasSession: false, lastVisitAt: now + 1, now })).toBe(true) })
})

describe('getVisitorId', () => {
  it('creates an id once and reuses it', () => {
    const first = getVisitorId()
    expect(first).toMatch(UUID)
    expect(getVisitorId()).toBe(first)
    expect(storage.data.get('songthaew.visitor')).toBe(first)
  })

  it('replaces a corrupt stored value', () => {
    storage.data.set('songthaew.visitor', 'not-a-uuid')
    expect(getVisitorId()).toMatch(UUID)
  })

  it('builds a v4 uuid from getRandomValues when randomUUID is missing', () => {
    vi.stubGlobal('crypto', { getRandomValues: (a: Uint8Array) => { a.fill(255); return a } })
    expect(getVisitorId()).toMatch(UUID)
  })

  it('returns null when storage throws', () => {
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('x') }, setItem: () => { throw new Error('x') } })
    expect(getVisitorId()).toBeNull()
  })

  it('returns null when storage cannot be written', () => {
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => { throw new Error('quota') } })
    expect(getVisitorId()).toBeNull()
  })
})

describe('reportVisit', () => {
  it('sends one POST and remembers the time on 204', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 204 })
    vi.stubGlobal('fetch', fetchMock)
    await reportVisit(5000)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(String(url)).toMatch(/\/api\/visits$/)
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body)).toEqual({ visitor_id: storage.data.get('songthaew.visitor') })
    expect(storage.data.get('songthaew.visit_at')).toBe('5000')
  })

  it('sends nothing when a session exists', async () => {
    session()
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await reportVisit(5000)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('sends nothing within 30 minutes of the last visit', async () => {
    storage.data.set('songthaew.visit_at', '5000')
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await reportVisit(5000 + 60 * 1000)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('sends nothing when storage is unavailable', async () => {
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('x') }, setItem: () => { throw new Error('x') } })
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await reportVisit(5000)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each([429, 500])('does not remember the time on %i', async status => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status }))
    await reportVisit(5000)
    expect(storage.data.has('songthaew.visit_at')).toBe(false)
  })

  it('does not throw or remember the time when fetch rejects', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')))
    await expect(reportVisit(5000)).resolves.toBeUndefined()
    expect(storage.data.has('songthaew.visit_at')).toBe(false)
  })

  it('can retry after a failed send', async () => {
    const fetchMock = vi.fn().mockRejectedValueOnce(new TypeError('offline')).mockResolvedValue({ ok: true, status: 204 })
    vi.stubGlobal('fetch', fetchMock)
    await reportVisit(5000)
    await reportVisit(6000)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(storage.data.get('songthaew.visit_at')).toBe('6000')
  })

  it('sends once for two concurrent calls', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 204 })
    vi.stubGlobal('fetch', fetchMock)
    await Promise.all([reportVisit(5000), reportVisit(5000)])
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

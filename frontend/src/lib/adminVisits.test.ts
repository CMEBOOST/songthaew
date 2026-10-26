import { afterEach, describe, expect, it, vi } from 'vitest'
import { VisitError, barHeights, fetchVisitSummary } from './adminVisits'

afterEach(() => { vi.unstubAllGlobals() })

describe('barHeights', () => {
  const h = (values: number[]) => barHeights(values.map(visitors => ({ visitors })))
  it('handles empty', () => { expect(h([])).toEqual([]) })
  it('keeps all zeros at zero', () => { expect(h([0, 0])).toEqual([0, 0]) })
  it('scales to the largest value', () => { expect(h([10, 5, 0, 1])).toEqual([100, 50, 0, 10]) })
  it('gives small positive values at least 4 percent', () => { expect(h([1000, 1])).toEqual([100, 4]) })
})

describe('fetchVisitSummary', () => {
  const summary = { today: { visitors: 1, visits: 2 }, last7: { visitors: 3, visits: 4 }, last30: { visitors: 5, visits: 6 }, daily: [] }

  it('sends the bearer token and returns the JSON', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => summary })
    vi.stubGlobal('fetch', fetchMock)
    await expect(fetchVisitSummary('tok')).resolves.toEqual(summary)
    const [url, init] = fetchMock.mock.calls[0]
    expect(String(url)).toMatch(/\/api\/admin\/visits$/)
    expect(init.headers.Authorization).toBe('Bearer tok')
  })

  it('maps 401 to a VisitError with that status and the API detail', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 401, json: async () => ({ detail: 'หมดอายุ' }) }))
    const err = await fetchVisitSummary('tok').catch(e => e)
    expect(err).toBeInstanceOf(VisitError)
    expect(err.status).toBe(401)
    expect(err.message).toBe('หมดอายุ')
  })

  it('falls back to the generic message when there is no detail', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 500, json: async () => { throw new Error('x') } }))
    const err = await fetchVisitSummary('tok').catch(e => e)
    expect(err.message).toBe('โหลดข้อมูลผู้เข้าชมไม่สำเร็จ')
  })

  it('maps a rejected fetch to status 0', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')))
    const err = await fetchVisitSummary('tok').catch(e => e)
    expect(err).toBeInstanceOf(VisitError)
    expect(err.status).toBe(0)
  })
})

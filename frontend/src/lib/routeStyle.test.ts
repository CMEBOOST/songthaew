import { describe, expect, it } from 'vitest'
import { routeLineWeight } from './routeStyle'

describe('routeLineWeight', () => {
  it('is thin when zoomed far out and full width at street level', () => {
    expect(routeLineWeight(8)).toBe(2)
    expect(routeLineWeight(10)).toBe(2)
    expect(routeLineWeight(15)).toBe(5)
    expect(routeLineWeight(19)).toBe(5)
  })

  it('grows smoothly with the zoom and never shrinks when zooming in', () => {
    let last = 0
    for (let zoom = 8; zoom <= 18; zoom += 0.5) {
      const weight = routeLineWeight(zoom)
      expect(weight).toBeGreaterThanOrEqual(last)
      last = weight
    }
    expect(routeLineWeight(12)).toBe(3.2)
    expect(routeLineWeight(13)).toBe(3.8)
  })

  it('keeps the inbound line thinner than the outbound one but never below 1.5', () => {
    for (const zoom of [8, 10, 12, 14, 15, 18]) {
      expect(routeLineWeight(zoom, true)).toBeLessThanOrEqual(routeLineWeight(zoom))
      expect(routeLineWeight(zoom, true)).toBeGreaterThanOrEqual(1.5)
    }
    expect(routeLineWeight(15, true)).toBe(3)
    expect(routeLineWeight(8, true)).toBe(1.5)
  })

  it('falls back to the full width for an unusable zoom', () => {
    expect(routeLineWeight(Number.NaN)).toBe(5)
    expect(routeLineWeight(Number.POSITIVE_INFINITY)).toBe(5)
  })
})

import { describe, it, expect } from 'vitest'
import type { Point } from '../types'
import { interpolateByDistance, orientInbound, pathLengthMeters } from './geo'

const OUT: Point[] = [[15, 104.8], [15, 104.85], [15, 104.9]]

describe('orientInbound', () => {
  it('reverses an inbound path that runs the same way as outbound', () => {
    const same: Point[] = [[15.001, 104.8], [15.001, 104.85], [15.001, 104.9]]
    expect(orientInbound(OUT, same)).toEqual([...same].reverse())
  })

  it('keeps an inbound path that already runs the opposite way', () => {
    const opposite: Point[] = [[15.001, 104.9], [15.001, 104.85], [15.001, 104.8]]
    expect(orientInbound(OUT, opposite)).toEqual(opposite)
  })

  it('returns an empty inbound unchanged', () => {
    expect(orientInbound(OUT, [])).toEqual([])
  })

  it('returns inbound unchanged when outbound is empty', () => {
    const inbound: Point[] = [[15, 104.8], [15, 104.9]]
    expect(orientInbound([], inbound)).toEqual(inbound)
  })

  it('returns single-point arrays unchanged', () => {
    const one: Point[] = [[15, 104.8]]
    expect(orientInbound(OUT, one)).toEqual(one)
    expect(orientInbound(one, [[15, 104.8], [15, 104.9]])).toEqual([[15, 104.8], [15, 104.9]])
  })
})

describe('pathLengthMeters', () => {
  it('sums segment lengths in metres', () => {
    // 0.05 degrees of longitude at latitude 15 is about 5376 m; two such segments
    expect(Math.abs(pathLengthMeters(OUT) - 10752)).toBeLessThan(20)
  })
  it('is 0 for fewer than two points', () => {
    expect(pathLengthMeters([])).toBe(0)
    expect(pathLengthMeters([[15, 104.8]])).toBe(0)
  })
})

describe('interpolateByDistance', () => {
  // Uneven vertex spacing: 1/10 of the length in the first segment, 9/10 in the second
  const UNEVEN: Point[] = [[15, 104.8], [15, 104.81], [15, 104.9]]
  it('moves proportionally to distance, not to vertex index', () => {
    const p = interpolateByDistance(UNEVEN, 0.5)!
    expect(p[0]).toBeCloseTo(15, 6)
    expect(p[1]).toBeCloseTo(104.85, 4)
  })
  it('returns the ends for 0 and 1 and clamps outside', () => {
    expect(interpolateByDistance(UNEVEN, 0)).toEqual([15, 104.8])
    expect(interpolateByDistance(UNEVEN, 1)).toEqual([15, 104.9])
    expect(interpolateByDistance(UNEVEN, 2)).toEqual([15, 104.9])
    expect(interpolateByDistance(UNEVEN, -1)).toEqual([15, 104.8])
  })
  it('returns null for fewer than two points', () => {
    expect(interpolateByDistance([], 0.5)).toBeNull()
  })
})

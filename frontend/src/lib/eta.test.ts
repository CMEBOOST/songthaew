import { describe, it, expect } from 'vitest'
import type { Point } from '../types'
import { projectOnPath } from './eta'

export function pointAlong(meters: number, offMeters = 0): Point {
  return [15 + offMeters / 111320, 104.8 + meters / 107529]
}

export const LINE: Point[] = [pointAlong(0), pointAlong(10000)]

function hairpin(gapMeters: number): Point[] {
  return [
    pointAlong(0),
    pointAlong(5000),
    pointAlong(5000, gapMeters),
    pointAlong(0, gapMeters),
  ]
}

describe('projectOnPath', () => {
  it('projects a point on a straight path', () => {
    const r = projectOnPath(LINE, pointAlong(2500))!
    expect(Math.abs(r.alongMeters - 2500)).toBeLessThan(5)
    expect(r.offMeters).toBeLessThan(5)
    expect(r.ambiguous).toBe(false)
  })

  it('reports distance off the path', () => {
    const r = projectOnPath(LINE, pointAlong(2500, 80))!
    expect(Math.abs(r.offMeters - 80)).toBeLessThan(5)
  })

  it('clamps beyond the ends', () => {
    expect(projectOnPath(LINE, pointAlong(-500))!.alongMeters).toBe(0)
    expect(Math.abs(projectOnPath(LINE, pointAlong(12000))!.alongMeters - 10000)).toBeLessThan(5)
  })

  it('returns null for a path with fewer than two points', () => {
    expect(projectOnPath([], pointAlong(0))).toBeNull()
    expect(projectOnPath([pointAlong(0)], pointAlong(0))).toBeNull()
  })

  it('flags a loop that comes back near itself as ambiguous', () => {
    const r = projectOnPath(hairpin(20), pointAlong(2500, 10))!
    expect(r.offMeters).toBeLessThan(15)
    expect(r.ambiguous).toBe(true)
  })

  it('is not ambiguous when the two passes are far apart', () => {
    const r = projectOnPath(hairpin(400), pointAlong(2500, 10))!
    expect(r.offMeters).toBeLessThan(15)
    expect(r.ambiguous).toBe(false)
  })
})

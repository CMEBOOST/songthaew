import { describe, it, expect } from 'vitest'
import type { Point } from '../types'
import {
  projectOnPath,
  computeRouteEta,
  formatEtaRange,
  directionLabel,
  accuracyState,
  type EtaVehicle,
  type DirectionEta,
} from './eta'

export function pointAlong(meters: number, offMeters = 0): Point {
  return [15 + offMeters / 111320, 104.8 + meters / 107529]
}

export const LINE: Point[] = [pointAlong(0), pointAlong(10000)]

export function hairpin(gapMeters: number): Point[] {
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

const REVERSED: Point[] = [...LINE].reverse()
const GEOM = { outbound: LINE, inbound: REVERSED }

function veh(id: string, direction: 'outbound' | 'inbound', location: Point, simulated = false): EtaVehicle {
  return { id, direction, location, simulated }
}

function okDirections(r: ReturnType<typeof computeRouteEta>): DirectionEta[] {
  if (r.status !== 'ok') throw new Error(`expected ok, got ${r.status}`)
  return r.directions
}

describe('computeRouteEta', () => {
  it('eta for a vehicle 1000 m behind the user', () => {
    const r = computeRouteEta(GEOM, [veh('v1', 'outbound', pointAlong(4000))], pointAlong(5000))
    const out = okDirections(r)[0]
    expect(out.status).toBe('eta')
    if (out.status !== 'eta') return
    expect(out.minMinutes).toBe(3)
    expect(out.maxMinutes).toBe(4)
    expect(Math.abs(out.distanceMeters - 1000)).toBeLessThan(5)
    expect(out.vehicleId).toBe('v1')
  })

  it('uses the closest vehicle behind the user', () => {
    const r = computeRouteEta(
      GEOM,
      [veh('far', 'outbound', pointAlong(1000)), veh('near', 'outbound', pointAlong(3500))],
      pointAlong(5000),
    )
    const out = okDirections(r)[0]
    expect(out.status).toBe('eta')
    if (out.status !== 'eta') return
    expect(out.vehicleId).toBe('near')
    expect(Math.abs(out.distanceMeters - 1500)).toBeLessThan(5)
  })

  it('ignores a vehicle that already passed the user', () => {
    const r = computeRouteEta(GEOM, [veh('v', 'outbound', pointAlong(6000))], pointAlong(5000))
    expect(okDirections(r)[0].status).toBe('none')
  })

  it('ignores a vehicle heading the other way', () => {
    const r = computeRouteEta(GEOM, [veh('v', 'inbound', pointAlong(4000))], pointAlong(5000))
    expect(okDirections(r)[0].status).toBe('none')
  })

  it('ignores a vehicle off the path', () => {
    const r = computeRouteEta(GEOM, [veh('v', 'outbound', pointAlong(4000, 150))], pointAlong(5000))
    expect(okDirections(r)[0].status).toBe('none')
  })

  it('distance 0 gives one minute', () => {
    const r = computeRouteEta(GEOM, [veh('v', 'outbound', pointAlong(5000))], pointAlong(5000))
    const out = okDirections(r)[0]
    expect(out.status).toBe('eta')
    if (out.status !== 'eta') return
    expect(out.minMinutes).toBe(1)
    expect(out.maxMinutes).toBe(1)
  })

  it('both directions are reported in order', () => {
    // Inbound path runs from 10000 down to 0, so a vehicle at 6000 is behind a user at 5000.
    const r = computeRouteEta(GEOM, [veh('in', 'inbound', pointAlong(6000))], pointAlong(5000))
    const dirs = okDirections(r)
    expect(dirs.map((d) => d.direction)).toEqual(['outbound', 'inbound'])
    expect(dirs[0].status).toBe('none')
    expect(dirs[1].status).toBe('eta')
    if (dirs[1].status !== 'eta') return
    expect(dirs[1].vehicleId).toBe('in')
    expect(Math.abs(dirs[1].distanceMeters - 1000)).toBeLessThan(5)
  })

  it('not-nearby when the user is farther than 300 m from every path', () => {
    const r = computeRouteEta(GEOM, [veh('v', 'outbound', pointAlong(4000))], pointAlong(5000, 400))
    expect(r.status).toBe('not-nearby')
  })

  it('none for a direction whose path is farther than 300 m even when the route is near', () => {
    const shifted: Point[] = [pointAlong(10000, 500), pointAlong(0, 500)]
    const r = computeRouteEta(
      { outbound: LINE, inbound: shifted },
      [veh('out', 'outbound', pointAlong(4000)), veh('in', 'inbound', pointAlong(6000, 500))],
      pointAlong(5000),
    )
    const dirs = okDirections(r)
    expect(dirs[0].status).toBe('eta')
    expect(dirs[1].direction).toBe('inbound')
    expect(dirs[1].status).toBe('none')
  })

  it('route without inbound geometry reports only outbound', () => {
    const r = computeRouteEta(
      { outbound: LINE, inbound: [] },
      [veh('in', 'inbound', pointAlong(4000)), veh('out', 'outbound', pointAlong(4000))],
      pointAlong(5000),
    )
    const dirs = okDirections(r)
    expect(dirs.length).toBe(1)
    expect(dirs[0].direction).toBe('outbound')
  })

  it('unavailable when both paths are empty', () => {
    expect(computeRouteEta({ outbound: [], inbound: [] }, [], pointAlong(0)).status).toBe('unavailable')
  })

  it('ambiguous user position yields none', () => {
    const path = hairpin(20)
    const r = computeRouteEta(
      { outbound: path, inbound: [] },
      [veh('v', 'outbound', pointAlong(1000))],
      pointAlong(2500, 10),
    )
    expect(okDirections(r)[0].status).toBe('none')
  })

  it('simulated flag follows the chosen vehicle', () => {
    const vs = [veh('real', 'outbound', pointAlong(1000), false), veh('sim', 'outbound', pointAlong(4000), true)]
    const a = okDirections(computeRouteEta(GEOM, vs, pointAlong(5000)))[0]
    expect(a.status === 'eta' && a.simulated).toBe(true)
    const b = okDirections(computeRouteEta(GEOM, [vs[0]], pointAlong(5000)))[0]
    expect(b.status === 'eta' && b.simulated).toBe(false)
  })
})

describe('formatEtaRange', () => {
  it('formats a range', () => expect(formatEtaRange(3, 4, false)).toBe('ประมาณ 3–4 นาที'))
  it('collapses equal bounds', () => expect(formatEtaRange(2, 2, false)).toBe('ประมาณ 2 นาที'))
  it('marks simulated', () => expect(formatEtaRange(3, 4, true)).toBe('ประมาณ 3–4 นาที (จำลอง)'))
})

describe('directionLabel', () => {
  const base = { name: 'สาย 7', origin_name: 'ตลาดวารินฯ', destination_name: 'มหาวิทยาลัยอุบลราชธานี' }
  it('outbound uses destination', () => expect(directionLabel(base, 'outbound')).toBe('ไป มหาวิทยาลัยอุบลราชธานี'))
  it('inbound uses origin', () => expect(directionLabel(base, 'inbound')).toBe('ไป ตลาดวารินฯ'))
  it('falls back to route name (outbound)', () =>
    expect(directionLabel({ name: 'สาย 7', origin_name: null, destination_name: null }, 'outbound')).toBe('ไป สาย 7'))
  it('falls back to route name (inbound)', () =>
    expect(directionLabel({ name: 'สาย 7' }, 'inbound')).toBe('ไป สาย 7'))
})

describe('accuracyState', () => {
  it('has the documented boundaries', () => {
    expect(accuracyState(200)).toBe('ok')
    expect(accuracyState(201)).toBe('warn')
    expect(accuracyState(1000)).toBe('warn')
    expect(accuracyState(1001)).toBe('hidden')
    expect(accuracyState(NaN)).toBe('hidden')
  })
})

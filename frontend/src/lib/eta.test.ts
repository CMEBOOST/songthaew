import { describe, it, expect } from 'vitest'
import type { Point } from '../types'
import {
  projectOnPath,
  computeRouteEta,
  formatDistance,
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
  it('eta for a vehicle 900 m behind the user', () => {
    const r = computeRouteEta(GEOM, [veh('v1', 'outbound', pointAlong(4100))], pointAlong(5000))
    const out = okDirections(r)[0]
    expect(out.status).toBe('eta')
    if (out.status !== 'eta') return
    expect(out.minMinutes).toBe(3)
    expect(out.maxMinutes).toBe(4)
    expect(Math.abs(out.distanceMeters - 900)).toBeLessThan(5)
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

  it('rounds the range up to whole minutes', () => {
    // 900 m: fast 416.67 m/min -> 2.16 -> 3, slow 250 m/min -> 3.6 -> 4.
    const r = computeRouteEta(GEOM, [veh('v', 'outbound', pointAlong(4100))], pointAlong(5000))
    const out = okDirections(r)[0]
    expect(out.status).toBe('eta')
    if (out.status !== 'eta') return
    expect(out.minMinutes).toBe(3)
    expect(out.maxMinutes).toBe(4)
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
    if (r.status === 'not-nearby') expect(Math.abs(r.nearestMeters - 400)).toBeLessThan(5)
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
      [veh('in', 'inbound', pointAlong(4900)), veh('out', 'outbound', pointAlong(4000))],
      pointAlong(5000),
    )
    const dirs = okDirections(r)
    expect(dirs.length).toBe(1)
    expect(dirs[0].direction).toBe('outbound')
    expect(dirs[0].status).toBe('eta')
    if (dirs[0].status !== 'eta') return
    expect(dirs[0].vehicleId).toBe('out')
    expect(Math.abs(dirs[0].distanceMeters - 1000)).toBeLessThan(5)
  })

  it('unavailable when both paths are empty', () => {
    expect(computeRouteEta({ outbound: [], inbound: [] }, [], pointAlong(0)).status).toBe('unavailable')
  })

  describe('ambiguous user position', () => {
    // Only the stretch around 2500 m is near another pass; the vehicle at 1000 m is not.
    const path: Point[] = [
      pointAlong(0),
      pointAlong(5000),
      pointAlong(5000, 400),
      pointAlong(3000, 400),
      pointAlong(3000, 20),
      pointAlong(2000, 20),
    ]
    const vehicle = veh('v', 'outbound', pointAlong(1000))

    it('the fixture is ambiguous only for the user spot', () => {
      expect(projectOnPath(path, pointAlong(2500, 10))!.ambiguous).toBe(true)
      expect(projectOnPath(path, pointAlong(1000))!.ambiguous).toBe(false)
    })

    it('yields none even though a vehicle is behind', () => {
      const r = computeRouteEta({ outbound: path, inbound: [] }, [vehicle], pointAlong(2500, 10))
      expect(okDirections(r)[0].status).toBe('none')
    })

    it('control: an unambiguous user spot on the same path gives an eta', () => {
      const r = computeRouteEta({ outbound: path, inbound: [] }, [vehicle], pointAlong(4500))
      const out = okDirections(r)[0]
      expect(out.status).toBe('eta')
      if (out.status !== 'eta') return
      expect(out.vehicleId).toBe('v')
    })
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
  it('falls back to ขาไป without a destination name', () =>
    expect(directionLabel({ name: 'สาย 7', origin_name: null, destination_name: null }, 'outbound')).toBe('ขาไป'))
  it('falls back to ขากลับ without an origin name', () =>
    expect(directionLabel({ name: 'สาย 7' }, 'inbound')).toBe('ขากลับ'))
  it('treats an empty name as missing', () =>
    expect(directionLabel({ name: 'สาย 7', origin_name: '', destination_name: '' }, 'outbound')).toBe('ขาไป'))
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

describe('formatEtaRange with a stale vehicle', () => {
  it('marks a stale signal', () => expect(formatEtaRange(3, 4, false, true)).toBe('ประมาณ 3–4 นาที (สัญญาณขาดหาย)'))
  it('simulated wins over stale', () => expect(formatEtaRange(3, 4, true, true)).toBe('ประมาณ 3–4 นาที (จำลอง)'))
})

describe('formatDistance', () => {
  it('rounds under a kilometre to the nearest 50 m', () => {
    expect(formatDistance(449)).toBe('ประมาณ 450 ม.')
    expect(formatDistance(430)).toBe('ประมาณ 450 ม.')
    expect(formatDistance(420)).toBe('ประมาณ 400 ม.')
    expect(formatDistance(10)).toBe('ประมาณ 50 ม.')
  })
  it('uses kilometres from 1000 m', () => {
    expect(formatDistance(1000)).toBe('ประมาณ 1.0 กม.')
    expect(formatDistance(2340)).toBe('ประมาณ 2.3 กม.')
  })
})

describe('stale vehicles', () => {
  it('passes the stale flag of the chosen vehicle through', () => {
    const v = { ...veh('s', 'outbound', pointAlong(4000)), stale: true }
    const r = computeRouteEta(GEOM, [v], pointAlong(5000))
    expect(r.status).toBe('ok')
    if (r.status === 'ok' && r.directions[0].status === 'eta') expect(r.directions[0].stale).toBe(true)
    else throw new Error('expected an eta')
  })
  it('is false for a vehicle without the flag', () => {
    const r = computeRouteEta(GEOM, [veh('f', 'outbound', pointAlong(4000))], pointAlong(5000))
    if (r.status === 'ok' && r.directions[0].status === 'eta') expect(r.directions[0].stale).toBe(false)
    else throw new Error('expected an eta')
  })
})

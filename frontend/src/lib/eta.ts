import type { Point, RouteData } from '../types'

export const NEAR_ROUTE_METERS = 300
export const VEHICLE_ON_PATH_METERS = 100
export const AMBIGUITY_PERPENDICULAR_METERS = 30
export const AMBIGUITY_ALONG_METERS = 500
export const FAST_SPEED_KMH = 25
export const SLOW_SPEED_KMH = 15
export const ACCURACY_WARN_METERS = 200
export const ACCURACY_HIDE_METERS = 1000
// Demo vehicles move at the middle of the assumed speed range so simulated arrival times stay consistent.
export const SIMULATION_SPEED_KMH = 20

const METERS_PER_DEGREE_LAT = 111320

export type PathProjection = {
  alongMeters: number
  offMeters: number
  ambiguous: boolean
}

type Candidate = { along: number; off: number }

export function projectOnPath(path: Point[], point: Point): PathProjection | null {
  if (path.length < 2) return null

  const mx = METERS_PER_DEGREE_LAT * Math.cos((point[0] * Math.PI) / 180)
  // Local metres relative to the query point (x east, y north).
  const toXY = (p: Point): [number, number] => [(p[1] - point[1]) * mx, (p[0] - point[0]) * METERS_PER_DEGREE_LAT]

  const candidates: Candidate[] = []
  let cumulative = 0
  let prev = toXY(path[0])
  for (let i = 1; i < path.length; i++) {
    const cur = toXY(path[i])
    const dx = cur[0] - prev[0]
    const dy = cur[1] - prev[1]
    const len2 = dx * dx + dy * dy
    const len = Math.sqrt(len2)
    // The query point is the origin, so t is the projection of (origin - prev) onto the segment.
    const t = len2 === 0 ? 0 : Math.min(1, Math.max(0, (-prev[0] * dx - prev[1] * dy) / len2))
    const cx = prev[0] + t * dx
    const cy = prev[1] + t * dy
    candidates.push({ along: cumulative + t * len, off: Math.hypot(cx, cy) })
    cumulative += len
    prev = cur
  }

  let best = candidates[0]
  for (const c of candidates) if (c.off < best.off) best = c

  const ambiguous = candidates.some(
    (c) =>
      c !== best &&
      c.off - best.off <= AMBIGUITY_PERPENDICULAR_METERS &&
      Math.abs(c.along - best.along) > AMBIGUITY_ALONG_METERS,
  )

  return { alongMeters: best.along, offMeters: best.off, ambiguous }
}

export type DirectionKey = 'outbound' | 'inbound'
export type EtaVehicle = { id: string; direction: DirectionKey; location: Point; simulated: boolean; stale?: boolean }
export type DirectionEta =
  | {
      direction: DirectionKey
      status: 'eta'
      minMinutes: number
      maxMinutes: number
      vehicleId: string
      distanceMeters: number
      simulated: boolean
      stale: boolean
    }
  | { direction: DirectionKey; status: 'none' }
export type RouteEta =
  | { status: 'unavailable' }
  | { status: 'not-nearby'; nearestMeters: number }
  | { status: 'ok'; directions: DirectionEta[] }

const DIRECTIONS: DirectionKey[] = ['outbound', 'inbound']

export function computeRouteEta(
  geometry: { outbound: Point[]; inbound: Point[] },
  vehicles: EtaVehicle[],
  user: Point,
): RouteEta {
  const considered = DIRECTIONS.flatMap((direction) => {
    const path = geometry[direction]
    const projection = projectOnPath(path, user)
    return projection ? [{ direction, path, projection }] : []
  })
  if (considered.length === 0) return { status: 'unavailable' }
  const nearestMeters = Math.min(...considered.map((c) => c.projection.offMeters))
  if (nearestMeters > NEAR_ROUTE_METERS) return { status: 'not-nearby', nearestMeters }

  const fastMetersPerMin = (FAST_SPEED_KMH * 1000) / 60
  const slowMetersPerMin = (SLOW_SPEED_KMH * 1000) / 60

  const directions = considered.map(({ direction, path, projection }): DirectionEta => {
    if (projection.offMeters > NEAR_ROUTE_METERS || projection.ambiguous) return { direction, status: 'none' }
    let best: { vehicle: EtaVehicle; along: number } | null = null
    for (const vehicle of vehicles) {
      if (vehicle.direction !== direction) continue
      const p = projectOnPath(path, vehicle.location)
      if (!p || p.ambiguous || p.offMeters > VEHICLE_ON_PATH_METERS || p.alongMeters > projection.alongMeters) continue
      if (!best || p.alongMeters > best.along) best = { vehicle, along: p.alongMeters }
    }
    if (!best) return { direction, status: 'none' }
    const distanceMeters = projection.alongMeters - best.along
    return {
      direction,
      status: 'eta',
      minMinutes: Math.max(1, Math.ceil(distanceMeters / fastMetersPerMin)),
      maxMinutes: Math.max(1, Math.ceil(distanceMeters / slowMetersPerMin)),
      vehicleId: best.vehicle.id,
      distanceMeters,
      simulated: best.vehicle.simulated,
      stale: best.vehicle.stale === true,
    }
  })
  return { status: 'ok', directions }
}

export function formatEtaRange(minMinutes: number, maxMinutes: number, simulated: boolean, stale = false): string {
  const range = minMinutes === maxMinutes ? `${minMinutes}` : `${minMinutes}–${maxMinutes}`
  return `ประมาณ ${range} นาที${simulated ? ' (จำลอง)' : stale ? ' (สัญญาณขาดหาย)' : ''}`
}

/** Rough distance for display: nearest 50 m under a kilometre, otherwise one decimal of a kilometre. */
export function formatDistance(meters: number): string {
  if (meters >= 1000) return `ประมาณ ${(Math.floor(meters / 100) / 10).toFixed(1)} กม.`
  return `ประมาณ ${Math.max(50, Math.round(meters / 50) * 50)} ม.`
}

export function directionLabel(
  route: Pick<RouteData, 'name' | 'origin_name' | 'destination_name'>,
  direction: DirectionKey,
): string {
  const target = direction === 'outbound' ? route.destination_name : route.origin_name
  return target ? `ไป ${target}` : direction === 'outbound' ? 'ขาไป' : 'ขากลับ'
}

export type AccuracyState = 'ok' | 'warn' | 'hidden'

export function accuracyState(accuracyMeters: number): AccuracyState {
  if (!Number.isFinite(accuracyMeters)) return 'hidden'
  if (accuracyMeters <= ACCURACY_WARN_METERS) return 'ok'
  if (accuracyMeters <= ACCURACY_HIDE_METERS) return 'warn'
  return 'hidden'
}

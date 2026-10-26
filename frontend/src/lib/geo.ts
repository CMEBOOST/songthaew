import type { Point, RouteData, Stop } from '../types'

export function interpolate(points: Point[], progress: number): Point | null {
  if (points.length < 2) return null
  const scaled = Math.min(0.999999, Math.max(0, progress)) * (points.length - 1)
  const index = Math.floor(scaled)
  const ratio = scaled - index
  const start = points[index]
  const end = points[index + 1]
  return [start[0] + (end[0] - start[0]) * ratio, start[1] + (end[1] - start[1]) * ratio]
}

export function routeStops(route: RouteData, geometry: Point[]): Stop[] {
  if (geometry.length < 2) return []
  return [
    { name: `ต้นทาง • ${route.origin_name ?? route.name}`, position: geometry[0] },
    { name: `ปลายทาง • ${route.destination_name ?? route.name}`, position: geometry[geometry.length - 1] },
  ]
}

function squaredMeters(a: Point, b: Point): number {
  const mx = Math.cos((a[0] * Math.PI) / 180)
  const dx = (a[1] - b[1]) * mx
  const dy = a[0] - b[0]
  return dx * dx + dy * dy
}

/** Returns the inbound path ordered in its direction of travel (destination to origin). */
export function orientInbound(outbound: Point[], inbound: Point[]): Point[] {
  if (inbound.length < 2 || outbound.length < 2) return inbound
  const nearStart = squaredMeters(inbound[0], outbound[0])
  const nearEnd = squaredMeters(inbound[0], outbound[outbound.length - 1])
  return nearStart < nearEnd ? [...inbound].reverse() : inbound
}

const METERS_PER_DEGREE = 111320

function segmentMeters(a: Point, b: Point): number {
  const mx = METERS_PER_DEGREE * Math.cos((a[0] * Math.PI) / 180)
  return Math.hypot((b[1] - a[1]) * mx, (b[0] - a[0]) * METERS_PER_DEGREE)
}

export function pathLengthMeters(points: Point[]): number {
  let total = 0
  for (let i = 1; i < points.length; i++) total += segmentMeters(points[i - 1], points[i])
  return total
}

/** Point at `fraction` (0..1) of the path's length in metres, so speed does not depend on vertex spacing. */
export function interpolateByDistance(points: Point[], fraction: number): Point | null {
  if (points.length < 2) return null
  const clamped = Math.min(1, Math.max(0, fraction))
  let remaining = clamped * pathLengthMeters(points)
  for (let i = 1; i < points.length; i++) {
    const length = segmentMeters(points[i - 1], points[i])
    if (remaining <= length || i === points.length - 1) {
      const ratio = length === 0 ? 0 : Math.min(1, remaining / length)
      const a = points[i - 1]
      const b = points[i]
      return [a[0] + (b[0] - a[0]) * ratio, a[1] + (b[1] - a[1]) * ratio]
    }
    remaining -= length
  }
  return points[points.length - 1]
}

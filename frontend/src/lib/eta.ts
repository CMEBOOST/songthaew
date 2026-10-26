import type { Point } from '../types'

export const NEAR_ROUTE_METERS = 300
export const VEHICLE_ON_PATH_METERS = 100
export const AMBIGUITY_PERPENDICULAR_METERS = 30
export const AMBIGUITY_ALONG_METERS = 500
export const FAST_SPEED_KMH = 25
export const SLOW_SPEED_KMH = 15
export const ACCURACY_WARN_METERS = 200
export const ACCURACY_HIDE_METERS = 1000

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

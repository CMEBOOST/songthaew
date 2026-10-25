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
    { name: `ต้นทาง • ${route.id === 'M' ? 'ขนส่งอุบลราชธานี' : route.name}`, position: geometry[0] },
    { name: `ปลายทาง • ${route.id === 'M' ? 'มหาวิทยาลัยอุบลราชธานี' : route.name}`, position: geometry[geometry.length - 1] },
  ]
}

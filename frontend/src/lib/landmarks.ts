import { getJson } from './api'

export type Landmark = { name: string; priority: number; latitude: number; longitude: number }

export function fetchLandmarks(): Promise<Landmark[]> {
  return getJson<Landmark[]>('/api/landmarks')
}

type LabelCandidate = { x: number; y: number; priority: number }

// Decides which landmarks get a name label (markers are always drawn). Labels are hidden below minZoom;
// otherwise the most important points (priority 1 first, then input order) win, and a label is skipped
// when it would sit closer than minGapPx to an already accepted one.
export function visibleLabelIndexes(
  points: LabelCandidate[],
  zoom: number,
  options: { minZoom?: number; minGapPx?: number } = {},
): Set<number> {
  const { minZoom = 14, minGapPx = 90 } = options
  const accepted = new Set<number>()
  if (zoom < minZoom) return accepted
  const order = points.map((_, index) => index).sort((a, b) => points[a].priority - points[b].priority || a - b)
  for (const index of order) {
    const point = points[index]
    let free = true
    for (const other of accepted) {
      if (Math.hypot(point.x - points[other].x, point.y - points[other].y) < minGapPx) { free = false; break }
    }
    if (free) accepted.add(index)
  }
  return accepted
}

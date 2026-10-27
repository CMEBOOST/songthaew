// Route lines get thinner when the map is zoomed out so overlapping routes stay readable,
// and reach their full width at street level.
const OUTBOUND_MIN = 2
const OUTBOUND_MAX = 5
const FULL_WIDTH_ZOOM = 15
const THIN_ZOOM = 10
const INBOUND_RATIO = 0.6
const INBOUND_MIN = 1.5

function round1(value: number): number {
  return Math.round(value * 10) / 10
}

export function routeLineWeight(zoom: number, inbound = false): number {
  const z = Number.isFinite(zoom) ? zoom : FULL_WIDTH_ZOOM
  const t = Math.min(1, Math.max(0, (z - THIN_ZOOM) / (FULL_WIDTH_ZOOM - THIN_ZOOM)))
  const outbound = OUTBOUND_MIN + t * (OUTBOUND_MAX - OUTBOUND_MIN)
  return round1(inbound ? Math.max(INBOUND_MIN, outbound * INBOUND_RATIO) : outbound)
}

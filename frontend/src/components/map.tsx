import { useEffect, useMemo, useRef, useState } from 'react'
import { Polyline, useMap, useMapEvents } from 'react-leaflet'
import { routeLineWeight } from '../lib/routeStyle'
import type { Point, RouteData } from '../types'

export function RouteGeometry({ route, inbound = false, points }: { route: RouteData; inbound?: boolean; points: Point[] }) {
  const map = useMap()
  const [zoom, setZoom] = useState(() => map.getZoom())
  const handlers = useMemo(() => ({ zoomend: () => setZoom(map.getZoom()) }), [map])
  useMapEvents(handlers)
  if (points.length < 2) return null
  const weight = routeLineWeight(zoom, inbound)
  return <Polyline positions={points} pathOptions={{ color: route.color, weight, opacity: inbound ? .65 : .95, dashArray: inbound ? `2 ${Math.round(weight * 3)}` : undefined }} />
}

export function MapViewport({ points, userPosition, zoomIn, zoomOut }: { points: Point[]; userPosition: Point | null; zoomIn: number; zoomOut: number }) {
  const map = useMap()
  const hasFitted = useRef(false)
  const previousPointsKey = useRef('')
  const pointsKey = points.length ? `${points[0].join(',')}|${points[points.length - 1].join(',')}|${points.length}` : ''
  useEffect(() => {
    if (points.length > 1 && !userPosition && (!hasFitted.current || previousPointsKey.current !== pointsKey)) {
      map.fitBounds(points, { padding: [28, 28] })
      hasFitted.current = true
      previousPointsKey.current = pointsKey
    }
  }, [map, points, pointsKey, userPosition])
  useEffect(() => { if (zoomIn) map.setZoom(map.getZoom() + 1) }, [map, zoomIn])
  useEffect(() => { if (zoomOut) map.setZoom(map.getZoom() - 1) }, [map, zoomOut])
  useEffect(() => {
    if (userPosition) map.setView(userPosition, Math.max(map.getZoom(), 15), { animate: true })
  }, [map, userPosition])
  return null
}

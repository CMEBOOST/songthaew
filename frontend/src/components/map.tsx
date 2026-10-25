import { useEffect, useRef } from 'react'
import { Polyline, useMap } from 'react-leaflet'
import type { Point, RouteData } from '../types'

export function RouteGeometry({ route, inbound = false, points }: { route: RouteData; inbound?: boolean; points: Point[] }) {
  if (points.length < 2) return null
  return <Polyline positions={points} pathOptions={{ color: route.color, weight: inbound ? 3 : 5, opacity: inbound ? .65 : .95, dashArray: inbound ? '2 9' : undefined }} />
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

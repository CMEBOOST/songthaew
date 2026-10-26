import { useEffect, useState } from 'react'
import { API } from '../lib/api'
import { orientInbound } from '../lib/geo'
import type { Point, RouteData } from '../types'

export function useRouteGeometries(routes: RouteData[]) {
  const [geometries, setGeometries] = useState<Record<string, { outbound: Point[]; inbound: Point[] }>>({})
  useEffect(() => {
    let cancelled = false
    Promise.all(routes.map(async route => {
      const load = async (direction: 'outbound' | 'inbound') => {
        const response = await fetch(`${API}/api/routes/${encodeURIComponent(route.id)}/geometry/${direction}`)
        if (!response.ok) return []
        const data = await response.json()
        const coordinates = data.geometry?.coordinates || data.features?.[0]?.geometry?.coordinates || []
        return coordinates.map(([lon, lat]: [number, number]) => [lat, lon] as Point)
      }
      const outbound = await load('outbound')
      const inbound = route.inbound_file === null ? [] : await load('inbound')
      return [route.id, { outbound, inbound: orientInbound(outbound, inbound) }] as const
    })).then(entries => {
      if (!cancelled) setGeometries(Object.fromEntries(entries))
    }).catch(() => undefined)
    return () => { cancelled = true }
  }, [routes])
  return geometries
}

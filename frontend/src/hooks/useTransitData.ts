import { useEffect, useState } from 'react'
import { getJson, wsUrl } from '../lib/api'
import { demoRoutes, demoVehicles } from '../lib/demoData'
import type { RouteData, Vehicle } from '../types'

export function useTransitData() {
  const [routes, setRoutes] = useState<RouteData[]>(demoRoutes)
  const [vehicles, setVehicles] = useState<Vehicle[]>(demoVehicles)
  const [error, setError] = useState('')
  useEffect(() => {
    Promise.all([getJson<RouteData[]>('/api/routes'), getJson<Vehicle[]>('/api/vehicles')])
      .then(([nextRoutes, nextVehicles]) => { setRoutes(nextRoutes); setVehicles(nextVehicles); setError('') })
      .catch((reason: Error) => setError(reason.message))
    const socket = new WebSocket(wsUrl())
    socket.onopen = () => setError('')
    socket.onmessage = event => {
      const message = JSON.parse(event.data)
      if ((message.type === 'vehicle.location_updated' || message.type === 'vehicle.status_updated') && message.vehicle) setVehicles(current => current.map(vehicle => vehicle.id === message.vehicle.id ? { ...vehicle, ...message.vehicle, location: message.vehicle.location || vehicle.location } : vehicle))
    }
    socket.onerror = () => setError('Realtime เชื่อมต่อไม่ได้')
    socket.onclose = () => setError('Backend ขาดการเชื่อมต่อ')
    const refresh = window.setInterval(() => {
      getJson<Vehicle[]>('/api/vehicles').then(setVehicles).catch(() => undefined)
    }, 5000)
    return () => { socket.close(); window.clearInterval(refresh) }
  }, [])
  return { routes, vehicles, error }
}

import { useEffect, useState } from 'react'
import { getJson, wsUrl } from '../lib/api'
import { demoRoutes, demoVehicles } from '../lib/demoData'
import { openReconnectingSocket } from '../lib/reconnectingSocket'
import type { RouteData, Vehicle } from '../types'

export function useTransitData() {
  const [routes, setRoutes] = useState<RouteData[]>(demoRoutes)
  const [vehicles, setVehicles] = useState<Vehicle[]>(demoVehicles)
  const [httpError, setHttpError] = useState('')
  const [socketDropped, setSocketDropped] = useState(false)
  useEffect(() => {
    let cancelled = false
    const loadVehicles = () => getJson<Vehicle[]>('/api/vehicles')
      .then(next => { if (!cancelled) { setVehicles(next); setHttpError('') } })
      .catch((reason: Error) => { if (!cancelled) setHttpError(reason.message) })
    Promise.all([getJson<RouteData[]>('/api/routes'), getJson<Vehicle[]>('/api/vehicles')])
      .then(([nextRoutes, nextVehicles]) => { if (!cancelled) { setRoutes(nextRoutes); setVehicles(nextVehicles); setHttpError('') } })
      .catch((reason: Error) => { if (!cancelled) setHttpError(reason.message) })
    const socket = openReconnectingSocket({
      url: wsUrl(),
      onMessage: data => {
        let message
        try { message = JSON.parse(data) } catch { return }
        if ((message.type === 'vehicle.location_updated' || message.type === 'vehicle.status_updated') && message.vehicle) setVehicles(current => current.map(vehicle => vehicle.id === message.vehicle.id ? { ...vehicle, ...message.vehicle, location: message.vehicle.location || vehicle.location } : vehicle))
      },
      // Updates sent while the socket was down are lost, so fetch the full list again once it is back.
      onOpen: () => { setSocketDropped(false); void loadVehicles() },
      onClose: () => setSocketDropped(true),
    })
    const refresh = window.setInterval(() => { void loadVehicles() }, 5000)
    const wake = () => { if (!socket.isOpen()) socket.reconnectNow() }
    const onVisible = () => { if (document.visibilityState === 'visible') wake() }
    window.addEventListener('online', wake)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      cancelled = true
      socket.close()
      window.clearInterval(refresh)
      window.removeEventListener('online', wake)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])
  const error = httpError || (socketDropped ? 'Realtime หลุด กำลังเชื่อมต่อใหม่...' : '')
  return { routes, vehicles, error }
}

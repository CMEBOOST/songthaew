import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Navigate } from 'react-router-dom'
import { API, getJson } from '../lib/api'
import { createLatestSender } from '../lib/latestSender'
import { describeLocationFailure, readPermissionState } from '../lib/locationFailure'
import { clearActiveTrip, decideResume, loadActiveTrip, saveActiveTrip } from '../lib/tripMemory'
import { loadSession } from '../lib/session'
import { useLogout } from '../hooks/useLogout'
import { useTransitData } from '../hooks/useTransitData'
import { useWakeLock } from '../hooks/useWakeLock'
import { SimplePage } from '../components/SimplePage'
import type { Vehicle } from '../types'

export default function DriverPage() {
  const session = loadSession()
  const accessToken = session?.token ?? ''
  const assignedVehicle = session?.vehicleId ?? ''
  const logout = useLogout()
  const [message, setMessage] = useState('ยังไม่ได้เริ่มงาน')
  const [error, setError] = useState('')
  const [sendFailed, setSendFailed] = useState(false)
  const [assignedRouteId, setAssignedRouteId] = useState('')
  const [watchId, setWatchId] = useState<number | null>(null)
  const watchIdRef = useRef<number | null>(null)
  const latestPosition = useRef<{ latitude: number; longitude: number; accuracy: number } | null>(null)
  const { routes } = useTransitData()
  const assignedRoute = routes.find(route => route.id === assignedRouteId) || null
  const isRunning = watchId !== null
  const screenKeptOn = useWakeLock(isRunning)

  const postVehicle = useCallback((path: 'status' | 'location', body: unknown, signal?: AbortSignal) => fetch(`${API}/api/vehicles/${encodeURIComponent(assignedVehicle)}/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
    body: JSON.stringify(body),
    signal,
  }), [assignedVehicle, accessToken])

  const endSession = useCallback(() => {
    if (watchIdRef.current !== null) navigator.geolocation.clearWatch(watchIdRef.current)
    watchIdRef.current = null
    setWatchId(null)
    latestPosition.current = null
    clearActiveTrip()
    logout('เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่')
  }, [logout])
  type Fix = { latitude: number; longitude: number; accuracy: number }
  const locationSender = useMemo(() => createLatestSender<Fix, { unauthorized: true } | { vehicle: Vehicle }>({
    send: async (fix, signal) => {
      const response = await postVehicle('location', fix, signal)
      if (response.status === 401) return { unauthorized: true }
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return { vehicle: await response.json() as Vehicle }
    },
    onResult: (result, fix) => {
      if ('unauthorized' in result) return endSession()
      setSendFailed(false)
      setMessage(`${result.vehicle.direction === 'outbound' ? 'ขาไป' : 'ขากลับ'} • GPS ±${Math.round(fix.accuracy)} ม.`)
    },
    onError: () => setSendFailed(true),
  }), [postVehicle, endSession])

  useEffect(() => () => locationSender.cancel(), [locationSender])

  useEffect(() => {
    if (!assignedVehicle) return
    let cancelled = false
    getJson<Vehicle[]>('/api/vehicles').then(vehicles => { if (!cancelled) setAssignedRouteId(vehicles.find(item => item.id === assignedVehicle)?.route_id || '') }).catch(() => undefined)
    return () => { cancelled = true }
  }, [assignedVehicle])

  const sendStatus = async (status: 'running' | 'offline') => {
    const response = await postVehicle('status', { status })
    if (response.status === 401) return endSession()
    if (!response.ok) throw new Error()
  }

  const stopTrip = async () => {
    locationSender.cancel()
    if (watchId !== null) navigator.geolocation.clearWatch(watchId)
    watchIdRef.current = null
    setWatchId(null)
    latestPosition.current = null
    clearActiveTrip()
    try { await sendStatus('offline'); setMessage('หยุดเดินรถแล้ว') } catch { setError('หยุดรถไม่สำเร็จ กรุณาลองใหม่') }
  }

  // Starts reading GPS; also used to start over when the page comes back (a locked phone can leave the old watch dead).
  const beginWatching = (note = 'กำลังรอตำแหน่ง GPS ระบบจะเริ่มเดินรถเมื่อได้รับพิกัด') => {
      const id = navigator.geolocation.watchPosition(position => {
        const fix = { latitude: position.coords.latitude, longitude: position.coords.longitude, accuracy: position.coords.accuracy }
        latestPosition.current = fix
        locationSender.push(fix)
      }, gpsError => {
        if (gpsError.code !== 1) return setError('ไม่สามารถอ่านตำแหน่ง GPS ได้')
        navigator.geolocation.clearWatch(id)
        locationSender.cancel()
        watchIdRef.current = null
        setWatchId(null)
        const hadFix = latestPosition.current !== null
        latestPosition.current = null
        clearActiveTrip()
        void describeLocationFailure(gpsError.code).then(text => setError(`${text} แล้วกดเริ่มใหม่`))
        setMessage('ยังไม่ได้เริ่มงาน')
        if (hadFix) sendStatus('offline').catch(() => undefined)
      }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 10000 })
      watchIdRef.current = id
      setWatchId(id)
      setMessage(note)
  }

  const startTrip = async (note?: string) => {
    setError('')
    setSendFailed(false)
    if (!navigator.geolocation) return setError('เบราว์เซอร์ไม่รองรับ GPS')
    try {
      beginWatching(note)
      saveActiveTrip(assignedVehicle)
    } catch { setError('เริ่มเดินรถไม่สำเร็จ') }
  }

  // The phone may reload or discard this page while it is locked. If a trip was running and location is already allowed,
  // carry on by itself; otherwise tell the driver to tap start again.
  const resumeTried = useRef(false)
  useEffect(() => {
    if (!assignedVehicle || resumeTried.current) return
    resumeTried.current = true
    if (!loadActiveTrip(assignedVehicle)) return
    void readPermissionState().then(permission => {
      const decision = decideResume({ remembered: true, permission })
      // Runs once per vehicle (resumeTried guards a second run), so it must not depend on startTrip.
      if (decision === 'resume') void startTrip('กลับมาส่งตำแหน่งต่ออัตโนมัติ กำลังรอตำแหน่ง GPS')
      else if (decision === 'ask') setMessage('งานก่อนหน้าหยุดลงเพราะหน้าถูกปิดหรือรีเฟรช กดเริ่มวิ่งอีกครั้ง')
      else clearActiveTrip()
    })
  }, [assignedVehicle])

  // Coming back from another app or an unlocked screen: read GPS again and send the last position straight away.
  useEffect(() => {
    if (watchId === null) return
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return
      if (watchIdRef.current !== null) navigator.geolocation.clearWatch(watchIdRef.current)
      beginWatching('กลับมาที่หน้านี้ กำลังหาตำแหน่งใหม่')
      if (latestPosition.current) locationSender.push(latestPosition.current)
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [watchId])

  useEffect(() => {
    if (watchId === null || !assignedVehicle) return
    const heartbeat = window.setInterval(() => {
      const position = latestPosition.current
      if (position) locationSender.push(position)
    }, 10000)
    return () => window.clearInterval(heartbeat)
  }, [assignedVehicle, locationSender, watchId])

  const noVehicle = session !== null && !assignedVehicle
  useEffect(() => { if (noVehicle) logout('บัญชีนี้ยังไม่มีรถประจำตัว') }, [noVehicle, logout])

  useEffect(() => () => { if (watchId !== null) navigator.geolocation.clearWatch(watchId) }, [watchId])

  if (!session) return <Navigate to="/login" replace />
  if (!assignedVehicle) return null
  return <SimplePage title="ศูนย์ควบคุมคนขับ" subtitle="ส่งตำแหน่งรถให้ผู้โดยสารแบบเรียลไทม์" onLogout={() => { void stopTrip(); logout() }}><section className="driver-panel panel">
    <div className="driver-heading"><div><p className="eyebrow">รถประจำตัว</p><h2>{assignedVehicle}</h2></div><span className={`status-badge ${isRunning ? 'status-running' : 'status-idle'}`}>{isRunning ? 'กำลังเชื่อมต่อ GPS' : 'ยังไม่เริ่มงาน'}</span></div><p className="muted">{assignedRoute?.name} • {assignedRoute?.label}</p><div className={`gps-status ${isRunning ? 'gps-active' : ''}`}><b>{isRunning ? 'กำลังรอ/ส่ง GPS' : 'ยังไม่เริ่มงาน'}</b><span>{message}</span></div>{isRunning && <p className="muted">{screenKeptOn ? 'กันหน้าจอดับอยู่ระหว่างเดินรถ' : 'กันหน้าจอดับไม่ได้ กรุณาเปิดหน้านี้ค้างไว้และอย่าล็อกจอ'}</p>}{isRunning ? <button className="danger primary-action" onClick={stopTrip}>หยุดเดินรถ</button> : <button className="primary-action" onClick={() => void startTrip()}>เริ่มวิ่งวันนี้และแชร์ GPS</button>}<button className="secondary full-action" onClick={() => { void stopTrip(); logout() }}>ออกจากระบบ</button><p className="error">{error || (sendFailed ? 'ส่งตำแหน่ง GPS ไม่สำเร็จ ระบบจะลองส่งใหม่อัตโนมัติ' : '')}</p>
  </section></SimplePage>
}

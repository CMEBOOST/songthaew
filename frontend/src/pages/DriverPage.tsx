import { useCallback, useEffect, useRef, useState } from 'react'
import { API, getJson } from '../lib/api'
import { useTransitData } from '../hooks/useTransitData'
import { useWakeLock } from '../hooks/useWakeLock'
import { SimplePage } from '../components/SimplePage'
import type { RouteData, Vehicle } from '../types'

export default function DriverPage() {
  const [mode, setMode] = useState<'login' | 'register'>('login')
  const [loggedIn, setLoggedIn] = useState(false)
  const [message, setMessage] = useState('ยังไม่ได้เข้าสู่ระบบ')
  const [error, setError] = useState('')
  const [username, setUsername] = useState('driver')
  const [pin, setPin] = useState('1234')
  const [registerPin, setRegisterPin] = useState('')
  const [confirmPin, setConfirmPin] = useState('')
  const [vehicleId, setVehicleId] = useState('')
  const [routeId, setRouteId] = useState('M')
  const [assignedVehicle, setAssignedVehicle] = useState('')
  const [assignedRoute, setAssignedRoute] = useState<RouteData | null>(null)
  const [accessToken, setAccessToken] = useState('')
  const [watchId, setWatchId] = useState<number | null>(null)
  const watchIdRef = useRef<number | null>(null)
  const latestPosition = useRef<{ latitude: number; longitude: number; accuracy: number } | null>(null)
  const { routes } = useTransitData()
  const isRunning = watchId !== null
  const screenKeptOn = useWakeLock(isRunning)

  const postVehicle = useCallback((path: 'status' | 'location', body: unknown) => fetch(`${API}/api/vehicles/${encodeURIComponent(assignedVehicle)}/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
    body: JSON.stringify(body),
  }), [assignedVehicle, accessToken])

  const endSession = () => {
    if (watchIdRef.current !== null) navigator.geolocation.clearWatch(watchIdRef.current)
    watchIdRef.current = null
    setWatchId(null)
    latestPosition.current = null
    setLoggedIn(false)
    setAssignedVehicle('')
    setAccessToken('')
    setMessage('ยังไม่ได้เข้าสู่ระบบ')
    setError('เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่')
  }

  const submitLogin = async () => {
    setError('')
    try {
      const response = await fetch(`${API}/api/auth/driver`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, pin }) })
      if (response.status === 429) return setError((await response.json()).detail)
      if (!response.ok) throw new Error()
      const result: { access_token: string; driver_id: string; vehicle_id: string } = await response.json()
      setAssignedVehicle(result.vehicle_id)
      setAccessToken(result.access_token)
      const vehicles = await getJson<Vehicle[]>('/api/vehicles')
      const vehicle = vehicles.find(item => item.id === result.vehicle_id)
      setAssignedRoute(routes.find(route => route.id === vehicle?.route_id) || null)
      setLoggedIn(true)
      setMessage(`เข้าสู่ระบบสำเร็จ • ${result.driver_id}`)
    } catch {
      setError('Login ไม่สำเร็จ กรุณาตรวจสอบ Username และ PIN')
    }
  }

  const submitRegister = async () => {
    setError('')
    if (registerPin !== confirmPin) return setError('PIN ไม่ตรงกัน')
    try {
      const response = await fetch(`${API}/api/auth/driver/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, pin: registerPin, vehicle_id: vehicleId.trim(), route_id: routeId }) })
      if (response.status === 429) return setError((await response.json()).detail)
      if (!response.ok) throw new Error()
      setMode('login')
      setPin(registerPin)
      setMessage('ลงทะเบียนสำเร็จ กรุณาเข้าสู่ระบบ')
    } catch {
      setError('ลงทะเบียนไม่สำเร็จ กรุณาตรวจสอบข้อมูลหรือรหัสรถซ้ำ')
    }
  }

  const sendStatus = async (status: 'running' | 'offline') => {
    const response = await postVehicle('status', { status })
    if (response.status === 401) return endSession()
    if (!response.ok) throw new Error()
  }

  const stopTrip = async () => {
    if (watchId !== null) navigator.geolocation.clearWatch(watchId)
    watchIdRef.current = null
    setWatchId(null)
    latestPosition.current = null
    try { await sendStatus('offline'); setMessage('หยุดเดินรถแล้ว') } catch { setError('หยุดรถไม่สำเร็จ กรุณาลองใหม่') }
  }

  const startTrip = async () => {
    setError('')
    if (!navigator.geolocation) return setError('เบราว์เซอร์ไม่รองรับ GPS')
    try {
      const id = navigator.geolocation.watchPosition(async position => {
        latestPosition.current = { latitude: position.coords.latitude, longitude: position.coords.longitude, accuracy: position.coords.accuracy }
        try {
          const response = await postVehicle('location', { latitude: position.coords.latitude, longitude: position.coords.longitude, accuracy: position.coords.accuracy })
          if (response.status === 401) return endSession()
          if (!response.ok) throw new Error()
          const vehicle: Vehicle = await response.json()
          setMessage(`${vehicle.direction === 'outbound' ? 'ขาไป' : 'ขากลับ'} • GPS ±${Math.round(position.coords.accuracy)} ม.`)
        } catch { setError('ส่งตำแหน่ง GPS ไม่สำเร็จ') }
      }, gpsError => {
        if (gpsError.code !== 1) return setError('ไม่สามารถอ่านตำแหน่ง GPS ได้')
        navigator.geolocation.clearWatch(id)
        watchIdRef.current = null
        setWatchId(null)
        const hadFix = latestPosition.current !== null
        latestPosition.current = null
        setError('กรุณาอนุญาต Location แล้วกดเริ่มใหม่')
        setMessage('ยังไม่ได้เริ่มงาน')
        if (hadFix) sendStatus('offline').catch(() => undefined)
      }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 10000 })
      watchIdRef.current = id
      setWatchId(id)
      setMessage('กำลังรอตำแหน่ง GPS ระบบจะเริ่มเดินรถเมื่อได้รับพิกัด')
    } catch { setError('เริ่มเดินรถไม่สำเร็จ') }
  }

  useEffect(() => {
    if (watchId === null || !assignedVehicle) return
    const heartbeat = window.setInterval(async () => {
      const position = latestPosition.current
      if (!position) return
      try {
        const response = await postVehicle('location', position)
        if (response.status === 401) return endSession()
        if (!response.ok) throw new Error()
      } catch {
        setError('ส่งตำแหน่ง GPS ไม่สำเร็จ')
      }
    }, 10000)
    return () => window.clearInterval(heartbeat)
  }, [assignedVehicle, postVehicle, watchId])

  useEffect(() => () => { if (watchId !== null) navigator.geolocation.clearWatch(watchId) }, [watchId])

  return <SimplePage title="ศูนย์ควบคุมคนขับ" subtitle="ส่งตำแหน่งรถให้ผู้โดยสารแบบเรียลไทม์"><section className="driver-panel panel">
    {!loggedIn ? <><div className="tabs"><button className={mode === 'login' ? 'tab active' : 'tab'} onClick={() => setMode('login')}>เข้าสู่ระบบ</button><button className={mode === 'register' ? 'tab active' : 'tab'} onClick={() => setMode('register')}>ลงทะเบียนครั้งแรก</button></div>
      <h2>{mode === 'login' ? 'เข้าสู่ระบบคนขับ' : 'ลงทะเบียนคนขับ'}</h2>
      <input placeholder="Username" value={username} onChange={event => setUsername(event.target.value)} />
      {mode === 'login' ? <input placeholder="PIN 4-6 หลัก" type="password" value={pin} onChange={event => setPin(event.target.value)} /> : <><input placeholder="ตั้ง PIN 4-6 หลัก" type="password" value={registerPin} onChange={event => setRegisterPin(event.target.value)} /><input placeholder="ยืนยัน PIN อีกครั้ง" type="password" value={confirmPin} onChange={event => setConfirmPin(event.target.value)} /><input placeholder="เลขรถ/ทะเบียนรถที่ขับประจำ" value={vehicleId} onChange={event => setVehicleId(event.target.value)} /><select value={routeId} onChange={event => setRouteId(event.target.value)}>{routes.map(route => <option key={route.id} value={route.id}>{route.name}</option>)}</select></>}
      <button className="primary-action" onClick={mode === 'login' ? submitLogin : submitRegister}>{mode === 'login' ? 'เข้าสู่ระบบ' : 'ลงทะเบียน'}</button><p className={error ? 'error' : 'muted'}>{error || message}</p>
    </> : <><div className="driver-heading"><div><p className="eyebrow">รถประจำตัว</p><h2>{assignedVehicle}</h2></div><span className={`status-badge ${isRunning ? 'status-running' : 'status-idle'}`}>{isRunning ? 'กำลังเชื่อมต่อ GPS' : 'ยังไม่เริ่มงาน'}</span></div><p className="muted">{assignedRoute?.name} • {assignedRoute?.label}</p><div className={`gps-status ${isRunning ? 'gps-active' : ''}`}><b>{isRunning ? 'กำลังรอ/ส่ง GPS' : 'ยังไม่เริ่มงาน'}</b><span>{message}</span></div>{isRunning && <p className="muted">{screenKeptOn ? 'กันหน้าจอดับอยู่ระหว่างเดินรถ' : 'กันหน้าจอดับไม่ได้ กรุณาเปิดหน้านี้ค้างไว้และอย่าล็อกจอ'}</p>}{isRunning ? <button className="danger primary-action" onClick={stopTrip}>หยุดเดินรถ</button> : <button className="primary-action" onClick={startTrip}>เริ่มวิ่งวันนี้และแชร์ GPS</button>}<button className="secondary full-action" onClick={() => { void stopTrip(); setLoggedIn(false); setAssignedVehicle(''); setAccessToken('') }}>ออกจากระบบ</button><p className="error">{error}</p></>}
  </section></SimplePage>
}

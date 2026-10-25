import { useEffect, useState } from 'react'
import { BrowserRouter, Link, Route, Routes } from 'react-router-dom'
import { CircleMarker, MapContainer, Polyline, TileLayer, useMap } from 'react-leaflet'
import 'leaflet/dist/leaflet.css'
import './App.css'

const API = 'http://127.0.0.1:8001'
type Point = [number, number]
type RouteData = { id: string; name: string; label: string; color: string; outbound_file: string; inbound_file?: string | null }
type Vehicle = { id: string; route_id: string; direction: 'outbound' | 'inbound'; status: string; location?: { latitude: number; longitude: number; accuracy?: number } | null; connection_state?: string; last_updated?: string | null }

const demoRoutes: RouteData[] = [
  { id: 'M', name: 'สาย มอ แดง', label: 'ขนส่งอุบลราชธานี - มหาวิทยาลัยอุบลราชธานี', color: '#f20d1b', outbound_file: 'ไฟล์เส้นทาง/route-mor-daeng-outbound.geojson', inbound_file: 'ไฟล์เส้นทาง/route-mor-daeng-inbound.geojson' },
  { id: '7', name: 'สาย 7', label: 'เส้นทางสาย 7', color: '#70269a', outbound_file: 'ไฟล์เส้นทาง/route-7-outbound.geojson' },
]
const demoVehicles: Vehicle[] = [
  { id: 'M-01', route_id: 'M', direction: 'outbound', status: 'running', connection_state: 'demo' },
  { id: 'M-02', route_id: 'M', direction: 'inbound', status: 'running', connection_state: 'demo' },
  { id: '7-01', route_id: '7', direction: 'outbound', status: 'running', connection_state: 'demo' },
  { id: '7-02', route_id: '7', direction: 'inbound', status: 'running', connection_state: 'demo' },
]
const fallbackPoints: Point[] = [[15.228, 104.858], [15.2, 104.85], [15.17, 104.858], [15.115, 104.876]]

async function getJson<T>(path: string): Promise<T> {
  const response = await fetch(`${API}${path}`)
  if (!response.ok) throw new Error(`Backend HTTP ${response.status}`)
  return response.json()
}

function useTransitData() {
  const [routes, setRoutes] = useState<RouteData[]>(demoRoutes)
  const [vehicles, setVehicles] = useState<Vehicle[]>(demoVehicles)
  const [error, setError] = useState('')
  useEffect(() => {
    Promise.all([getJson<RouteData[]>('/api/routes'), getJson<Vehicle[]>('/api/vehicles')])
      .then(([nextRoutes, nextVehicles]) => { setRoutes(nextRoutes); setVehicles(nextVehicles) })
      .catch((reason: Error) => setError(reason.message))
    const socket = new WebSocket(`${API.replace('http', 'ws')}/ws`)
    socket.onmessage = event => {
      const message = JSON.parse(event.data)
      if (message.vehicle) setVehicles(current => current.map(vehicle => vehicle.id === message.vehicle.id ? message.vehicle : vehicle))
    }
    socket.onerror = () => setError('Realtime เชื่อมต่อไม่ได้')
    return () => socket.close()
  }, [])
  return { routes, vehicles, error }
}

function RouteGeometry({ route, inbound = false }: { route: RouteData; inbound?: boolean }) {
  const [points, setPoints] = useState<Point[]>(fallbackPoints)
  const file = inbound ? route.inbound_file : route.outbound_file
  useEffect(() => {
    if (!file) return
    fetch(`/${file}`).then(response => response.json()).then(data => {
      const coordinates = data.geometry?.coordinates || data.features?.[0]?.geometry?.coordinates
      if (coordinates) setPoints(coordinates.map(([lon, lat]: [number, number]) => [lat, lon]))
    }).catch(() => undefined)
  }, [file])
  return <Polyline positions={points} pathOptions={{ color: route.color, weight: inbound ? 3 : 5, opacity: inbound ? .65 : .95, dashArray: inbound ? '2 9' : undefined }} />
}

function FitMap({ points }: { points: Point[] }) {
  const map = useMap()
  useEffect(() => { if (points.length) map.fitBounds(points, { padding: [30, 30] }) }, [map, points])
  return null
}

function UserPage() {
  const { routes, vehicles, error } = useTransitData()
  const [selected, setSelected] = useState<string | null>(null)
  const visibleRoutes = routes.filter(route => !selected || route.id === selected)
  const activeVehicles = vehicles.filter(vehicle => vehicle.status !== 'offline' && vehicle.connection_state !== 'stopped')
  return <div className="app-shell">
    <header className="topbar"><div className="brand">🚐 <span>Songthaew <b>Live</b></span></div><nav><Link to="/driver">คนขับ</Link><Link to="/admin">หลังบ้าน</Link></nav><span className="connection">{error ? error : '● Realtime'}</span></header>
    <main className="user-layout">
      <aside className="sidebar"><p className="eyebrow">REAL-TIME TRANSIT</p><h1>ติดตามรถของคุณ</h1><p className="muted">ติดตามรถสองแถวทั่วเมืองอุบลราชธานี</p><div className="stats"><strong>{activeVehicles.length}</strong><span>รถที่กำลังวิ่ง</span></div><div className="route-heading"><h2>สายรถทั้งหมด</h2><button onClick={() => setSelected(null)}>แสดงทุกสาย</button></div>
        {routes.map(route => <button key={route.id} className={`route-card ${selected === route.id ? 'selected' : ''}`} onClick={() => setSelected(selected === route.id ? null : route.id)}><span className="route-name"><i style={{ background: route.color }} />{route.name}</span><small>{route.label}</small><small>รถ {vehicles.filter(vehicle => vehicle.route_id === route.id).length} คัน</small></button>)}
      </aside>
      <section className="map-wrap"><MapContainer center={[15.22, 104.875]} zoom={12} zoomControl><TileLayer attribution='&copy; OpenStreetMap' url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />{visibleRoutes.map(route => <span key={route.id}><RouteGeometry route={route} /><RouteGeometry route={route} inbound /></span>)}{activeVehicles.filter(vehicle => !selected || vehicle.route_id === selected).map((vehicle, index) => { const position = vehicle.location ? [vehicle.location.latitude, vehicle.location.longitude] as Point : fallbackPoints[index % fallbackPoints.length]; return <CircleMarker key={vehicle.id} center={position} radius={9} pathOptions={{ color: '#fff', weight: 3, fillColor: '#3366ed', fillOpacity: vehicle.connection_state === 'stale' ? .55 : 1 }} /> })}<FitMap points={fallbackPoints} /></MapContainer></section>
    </main>
  </div>
}

function DriverPage() {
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
  const [watchId, setWatchId] = useState<number | null>(null)
  const { routes } = useTransitData()
  const isRunning = watchId !== null

  const submitLogin = async () => {
    setError('')
    try {
      const response = await fetch(`${API}/api/auth/driver`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, pin }) })
      if (!response.ok) throw new Error()
      const result: { access_token: string; driver_id: string; vehicle_id: string } = await response.json()
      setAssignedVehicle(result.vehicle_id)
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
      if (!response.ok) throw new Error()
      setMode('login')
      setPin(registerPin)
      setMessage('ลงทะเบียนสำเร็จ กรุณาเข้าสู่ระบบ')
    } catch {
      setError('ลงทะเบียนไม่สำเร็จ กรุณาตรวจสอบข้อมูลหรือรหัสรถซ้ำ')
    }
  }

  const sendStatus = async (status: 'running' | 'offline') => {
    const response = await fetch(`${API}/api/vehicles/${encodeURIComponent(assignedVehicle)}/status`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status }) })
    if (!response.ok) throw new Error()
  }

  const stopTrip = async () => {
    if (watchId !== null) navigator.geolocation.clearWatch(watchId)
    setWatchId(null)
    try { await sendStatus('offline'); setMessage('หยุดเดินรถแล้ว') } catch { setError('หยุดรถไม่สำเร็จ กรุณาลองใหม่') }
  }

  const startTrip = async () => {
    setError('')
    if (!navigator.geolocation) return setError('เบราว์เซอร์ไม่รองรับ GPS')
    try {
      await sendStatus('running')
      const id = navigator.geolocation.watchPosition(async position => {
        try {
          const response = await fetch(`${API}/api/vehicles/${encodeURIComponent(assignedVehicle)}/location`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ latitude: position.coords.latitude, longitude: position.coords.longitude, accuracy: position.coords.accuracy }) })
          if (!response.ok) throw new Error()
          const vehicle: Vehicle = await response.json()
          setMessage(`${vehicle.direction === 'outbound' ? 'ขาไป' : 'ขากลับ'} • GPS ±${Math.round(position.coords.accuracy)} ม.`)
        } catch { setError('ส่งตำแหน่ง GPS ไม่สำเร็จ') }
      }, gpsError => setError(gpsError.code === 1 ? 'กรุณาอนุญาต Location' : 'ไม่สามารถอ่านตำแหน่ง GPS ได้'), { enableHighAccuracy: true, maximumAge: 5000, timeout: 10000 })
      setWatchId(id)
      setMessage('กำลังรอตำแหน่ง GPS ระบบจะตรวจทิศทางให้เอง')
    } catch { setError('เริ่มเดินรถไม่สำเร็จ') }
  }

  useEffect(() => () => { if (watchId !== null) navigator.geolocation.clearWatch(watchId) }, [watchId])

  return <SimplePage title="ศูนย์ควบคุมคนขับ" subtitle="ส่งตำแหน่งรถให้ผู้โดยสารแบบเรียลไทม์"><section className="panel">
    {!loggedIn ? <><div className="tabs"><button className={mode === 'login' ? 'tab active' : 'tab'} onClick={() => setMode('login')}>เข้าสู่ระบบ</button><button className={mode === 'register' ? 'tab active' : 'tab'} onClick={() => setMode('register')}>ลงทะเบียนครั้งแรก</button></div>
      <h2>{mode === 'login' ? 'เข้าสู่ระบบคนขับ' : 'ลงทะเบียนคนขับ'}</h2>
      <input placeholder="Username" value={username} onChange={event => setUsername(event.target.value)} />
      {mode === 'login' ? <input placeholder="PIN 4-6 หลัก" type="password" value={pin} onChange={event => setPin(event.target.value)} /> : <><input placeholder="ตั้ง PIN 4-6 หลัก" type="password" value={registerPin} onChange={event => setRegisterPin(event.target.value)} /><input placeholder="ยืนยัน PIN อีกครั้ง" type="password" value={confirmPin} onChange={event => setConfirmPin(event.target.value)} /><input placeholder="เลขรถ/ทะเบียนรถที่ขับประจำ" value={vehicleId} onChange={event => setVehicleId(event.target.value)} /><select value={routeId} onChange={event => setRouteId(event.target.value)}>{routes.map(route => <option key={route.id} value={route.id}>{route.name}</option>)}</select></>}
      <button onClick={mode === 'login' ? submitLogin : submitRegister}>{mode === 'login' ? 'เข้าสู่ระบบ' : 'ลงทะเบียน'}</button><p className={error ? 'error' : 'muted'}>{error || message}</p>
    </> : <><h2>รถประจำตัว</h2><p className="assigned">{assignedVehicle}</p><p className="muted">{assignedRoute?.name} • {assignedRoute?.label}</p><div className="gps-status"><b>{isRunning ? 'กำลังส่ง GPS' : 'ยังไม่เริ่มงาน'}</b><span>{message}</span></div>{isRunning ? <button className="danger" onClick={stopTrip}>หยุดเดินรถ</button> : <button onClick={startTrip}>เริ่มวิ่งวันนี้และแชร์ GPS</button>}<button className="secondary" onClick={() => { void stopTrip(); setLoggedIn(false); setAssignedVehicle('') }}>ออกจากระบบ</button><p className="error">{error}</p></>}
  </section></SimplePage>
}

function AdminPage() {
  const { routes, vehicles, error } = useTransitData()
  return <SimplePage title="หลังบ้านระบบขนส่ง" subtitle="ตรวจสอบสายรถและสถานะรถจาก Backend"><section className="stats-row"><div><strong>{routes.length}</strong><span>สายรถ</span></div><div><strong>{vehicles.length}</strong><span>รถทั้งหมด</span></div><div><strong>{vehicles.filter(vehicle => vehicle.status === 'running').length}</strong><span>กำลังวิ่ง</span></div></section><section className="panel"><h2>สถานะรถ</h2>{error && <p className="error">{error}</p>}{vehicles.map(vehicle => <div className="vehicle-row" key={vehicle.id}><b>{vehicle.id}</b><span>{vehicle.status} / {vehicle.connection_state || 'demo'}</span><span>{vehicle.direction === 'outbound' ? 'ขาไป' : 'ขากลับ'}</span></div>)}</section></SimplePage>
}

function SimplePage({ title, subtitle, children }: { title: string; subtitle: string; children: React.ReactNode }) {
  return <div className="simple-page"><header className="topbar"><div className="brand">🚐 <span>Songthaew <b>Live</b></span></div><nav><Link to="/">ผู้โดยสาร</Link><Link to="/driver">คนขับ</Link><Link to="/admin">หลังบ้าน</Link></nav></header><main><p className="eyebrow">SONGTHAEW LIVE</p><h1>{title}</h1><p className="muted">{subtitle}</p>{children}</main></div>
}

export default function App() {
  return <BrowserRouter><Routes><Route path="/" element={<UserPage />} /><Route path="/driver" element={<DriverPage />} /><Route path="/admin" element={<AdminPage />} /></Routes></BrowserRouter>
}

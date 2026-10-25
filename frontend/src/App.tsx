import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { BrowserRouter, Link, Route, Routes } from 'react-router-dom'
import { Circle, CircleMarker, MapContainer, Marker, Polyline, TileLayer, Tooltip, useMap } from 'react-leaflet'
import { divIcon } from 'leaflet'
import 'leaflet/dist/leaflet.css'
import './App.css'

const API = 'http://127.0.0.1:8001'
type Point = [number, number]
type RouteData = { id: string; name: string; label: string; color: string; outbound_file: string; inbound_file?: string | null }
type Vehicle = { id: string; route_id: string; direction: 'outbound' | 'inbound'; status: string; location?: { latitude: number; longitude: number; accuracy?: number } | null; connection_state?: string; last_updated?: string | null }
type Stop = { name: string; position: Point }

const demoRoutes: RouteData[] = [
  { id: 'M', name: 'สาย มอ แดง', label: 'ขนส่งอุบลราชธานี - มหาวิทยาลัยอุบลราชธานี', color: '#f20d1b', outbound_file: 'route-mor-daeng-outbound.geojson', inbound_file: 'route-mor-daeng-inbound.geojson' },
  { id: '7', name: 'สาย 7', label: 'เส้นทางสาย 7', color: '#70269a', outbound_file: 'route-7-outbound.geojson' },
]
const demoVehicles: Vehicle[] = [
  { id: 'M-01', route_id: 'M', direction: 'outbound', status: 'running', connection_state: 'demo' },
  { id: 'M-02', route_id: 'M', direction: 'inbound', status: 'running', connection_state: 'demo' },
  { id: '7-01', route_id: '7', direction: 'outbound', status: 'running', connection_state: 'demo' },
  { id: '7-02', route_id: '7', direction: 'inbound', status: 'running', connection_state: 'demo' },
]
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
      .then(([nextRoutes, nextVehicles]) => { setRoutes(nextRoutes); setVehicles(nextVehicles); setError('') })
      .catch((reason: Error) => setError(reason.message))
    const socket = new WebSocket(`${API.replace('http', 'ws')}/ws`)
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

function useRouteGeometries(routes: RouteData[]) {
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
      const inbound = route.inbound_file ? await load('inbound') : []
      return [route.id, { outbound, inbound }] as const
    })).then(entries => {
      if (!cancelled) setGeometries(Object.fromEntries(entries))
    }).catch(() => undefined)
    return () => { cancelled = true }
  }, [routes])
  return geometries
}

function interpolate(points: Point[], progress: number): Point | null {
  if (points.length < 2) return null
  const scaled = Math.min(0.999999, Math.max(0, progress)) * (points.length - 1)
  const index = Math.floor(scaled)
  const ratio = scaled - index
  const start = points[index]
  const end = points[index + 1]
  return [start[0] + (end[0] - start[0]) * ratio, start[1] + (end[1] - start[1]) * ratio]
}

function vehicleIcon(color: string) {
  return divIcon({
    className: 'bus-marker',
    html: `<span style="background:${color}">🚐</span>`,
    iconSize: [34, 34],
    iconAnchor: [17, 17],
  })
}

function endpointIcon(color: string, label: string) {
  return divIcon({
    className: 'endpoint-marker',
    html: `<span style="background:${color}">${label}</span>`,
    iconSize: [30, 30],
    iconAnchor: [15, 15],
  })
}

function RouteGeometry({ route, inbound = false, points }: { route: RouteData; inbound?: boolean; points: Point[] }) {
  if (points.length < 2) return null
  return <Polyline positions={points} pathOptions={{ color: route.color, weight: inbound ? 3 : 5, opacity: inbound ? .65 : .95, dashArray: inbound ? '2 9' : undefined }} />
}

function MapViewport({ points, userPosition, zoomIn, zoomOut }: { points: Point[]; userPosition: Point | null; zoomIn: number; zoomOut: number }) {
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

function routeStops(route: RouteData, geometry: Point[]): Stop[] {
  if (geometry.length < 2) return []
  return [
    { name: `ต้นทาง • ${route.id === 'M' ? 'ขนส่งอุบลราชธานี' : route.name}`, position: geometry[0] },
    { name: `ปลายทาง • ${route.id === 'M' ? 'มหาวิทยาลัยอุบลราชธานี' : route.name}`, position: geometry[geometry.length - 1] },
  ]
}

function UserPage() {
  const { routes, vehicles, error } = useTransitData()
  const [selected, setSelected] = useState<string | null>(null)
  const [simulation, setSimulation] = useState<Record<string, { progress: number; direction: Vehicle['direction'] }>>({})
  const [simulationOn, setSimulationOn] = useState(true)
  const [selectedStop, setSelectedStop] = useState<{ route: RouteData; stop: Stop } | null>(null)
  const [userPosition, setUserPosition] = useState<Point | null>(null)
  const [accuracy, setAccuracy] = useState(0)
  const [locationStatus, setLocationStatus] = useState('กำลังขอสิทธิ์ตำแหน่ง...')
  const [locationLoading, setLocationLoading] = useState(false)
  const [search, setSearch] = useState('')
  const [zoomIn, setZoomIn] = useState(0)
  const [zoomOut, setZoomOut] = useState(0)
  const geometries = useRouteGeometries(routes)
  const visibleRoutes = useMemo(() => routes.filter(route => !selected || route.id === selected).filter(route => !search || `${route.name} ${route.label}`.toLowerCase().includes(search.toLowerCase())), [routes, search, selected])
  const allPoints = useMemo(() => visibleRoutes.flatMap(route => {
    const geometry = geometries[route.id]
    return [...(geometry?.outbound || []), ...(geometry?.inbound || [])]
  }), [geometries, visibleRoutes])
  const requestLocation = () => {
    if (userPosition) return setLocationStatus('กำลังแสดงตำแหน่งปัจจุบันของคุณ')
    if (!('geolocation' in navigator)) return setLocationStatus('เบราว์เซอร์ไม่รองรับ Location')
    setLocationLoading(true)
    setLocationStatus('กรุณาอนุญาต Location ใน Browser...')
    navigator.geolocation.getCurrentPosition(position => {
      const next: Point = [position.coords.latitude, position.coords.longitude]
      setUserPosition(next)
      setAccuracy(position.coords.accuracy)
      setLocationStatus(`พบตำแหน่งแล้ว (คลาดเคลื่อน ±${Math.round(position.coords.accuracy)} ม.)`)
      setLocationLoading(false)
    }, locationError => {
      setLocationStatus(({ 1: 'ไม่ได้รับอนุญาตให้ใช้ตำแหน่ง', 2: 'ไม่สามารถระบุตำแหน่งได้', 3: 'ค้นหาตำแหน่งใช้เวลานานเกินไป' } as Record<number, string>)[locationError.code] || 'เกิดข้อผิดพลาดในการค้นหา')
      setLocationLoading(false)
    }, { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 })
  }
  useEffect(() => {
    setSimulation(current => {
      const next = { ...current }
      vehicles.forEach((vehicle, index) => {
        if (!next[vehicle.id]) next[vehicle.id] = { progress: vehicle.id.endsWith('02') ? .58 : .12 + index * .03, direction: vehicle.direction }
      })
      return next
    })
  }, [vehicles])
  useEffect(() => {
    const timer = window.setInterval(() => {
      setSimulation(current => {
        const next = { ...current }
        vehicles.forEach(vehicle => {
          if (!simulationOn || vehicle.location || vehicle.status === 'offline' || vehicle.connection_state === 'stopped') return
          const state = next[vehicle.id]
          if (!state) return
          const progress = state.progress + .0035
          if (progress >= 1) {
            next[vehicle.id] = { progress: 0, direction: state.direction === 'outbound' ? 'inbound' : 'outbound' }
          } else next[vehicle.id] = { ...state, progress }
        })
        return next
      })
    }, 1500)
    return () => window.clearInterval(timer)
  }, [simulationOn, vehicles])
  const displayVehicles = vehicles.map(vehicle => {
    if (vehicle.location || vehicle.status === 'offline' || vehicle.connection_state === 'stopped') return vehicle
    const state = simulation[vehicle.id]
    const routeGeometry = geometries[vehicle.route_id]
    const points = state?.direction === 'inbound'
      ? routeGeometry?.inbound.length ? routeGeometry.inbound : [...(routeGeometry?.outbound || [])].reverse()
      : routeGeometry?.outbound || []
    const position = state ? interpolate(points, state.progress) : null
    return position ? { ...vehicle, direction: state.direction, connection_state: 'demo', location: { latitude: position[0], longitude: position[1] } } : vehicle
  })
  const activeVehicles = displayVehicles.filter(vehicle => vehicle.status !== 'offline' && vehicle.connection_state !== 'stopped')
  const eta = selectedStop ? activeVehicles.map(vehicle => {
    const state = simulation[vehicle.id]
    const progress = state?.progress ?? .5
    return { id: vehicle.id, minutes: Math.max(1, Math.round(Math.abs((selectedStop.stop.position[0] - (vehicle.location?.latitude || 0)) + (selectedStop.stop.position[1] - (vehicle.location?.longitude || 0))) * 800)) + Math.round(progress * 2) }
  }).sort((a, b) => a.minutes - b.minutes) : []
  return <div className="app-shell">
    <header className="topbar"><div className="brand">🚐 <span>Songthaew Ubon <b>Live</b></span></div><nav><Link to="/driver">คนขับ</Link><Link to="/admin">หลังบ้าน</Link></nav><span className={`connection ${error ? 'error' : ''}`}>{error ? error : '● Realtime'}</span><button className="icon-button" onClick={requestLocation} title="ขอตำแหน่งปัจจุบันของฉัน">⌖</button><span className="profile">👤 ผู้โดยสาร</span></header>
    <main className="user-layout">
      <aside className="sidebar"><p className="eyebrow">REAL-TIME TRANSIT</p><h1>ติดตามรถของคุณ</h1><p className="muted">ติดตามรถสองแถวทั่วเมืองอุบลราชธานีแบบเรียลไทม์</p><div className="stats-row"><div><strong>{activeVehicles.length}</strong><span>รถที่กำลังวิ่ง</span></div><div><strong>{visibleRoutes.reduce((count, route) => count + routeStops(route, geometries[route.id]?.outbound || []).length, 0)}</strong><span>ต้นทาง / ปลายทาง</span></div></div>
        <div className="location-card"><strong>⌖ ตำแหน่งของฉัน</strong><p>{locationStatus}</p><button onClick={requestLocation} disabled={locationLoading}>{locationLoading ? 'กำลังค้นหา...' : userPosition ? 'อัปเดตอีกครั้ง' : 'ใช้ตำแหน่ง'}</button></div>
        <div className="route-heading"><h2>สายรถทั้งหมด <small>{routes.length} สาย</small></h2><button onClick={() => setSelected(null)}>แสดงทุกสาย</button></div><input className="search-input" value={search} onChange={event => setSearch(event.target.value)} placeholder="ค้นหาจุดจอดหรือสายรถ..." />
        {routes.map(route => <button key={route.id} className={`route-card ${selected === route.id ? 'selected' : ''}`} onClick={() => setSelected(selected === route.id ? null : route.id)}><span className="route-name"><i style={{ background: route.color }} />{route.name}</span><small>{route.label}</small><small>รถ {vehicles.filter(vehicle => vehicle.route_id === route.id).length} คัน</small></button>)}
        {selectedStop && <section className="selected-stop"><div className="route-heading"><h2>จุดจอดที่เลือก</h2><button onClick={() => setSelectedStop(null)}>×</button></div><strong>{selectedStop.stop.name}</strong><small>{selectedStop.route.name} • {selectedStop.route.label}</small><div className="arrival-list">{eta.map(item => <div className="arrival" key={item.id}><span>🚐 รถ {item.id}</span><strong>{item.minutes} นาที</strong></div>)}</div></section>}
        <div className="simulation-control"><span><i className={`pulse-dot ${simulationOn ? 'on' : ''}`} /> จำลองการเดินรถ</span><button className={`switch ${simulationOn ? 'active' : ''}`} onClick={() => setSimulationOn(value => !value)}><span /></button></div><p className="last-update">อัปเดตล่าสุด <strong>เมื่อสักครู่</strong></p>
      </aside>
      <section className="map-wrap"><MapContainer center={[15.22, 104.875]} zoom={12} zoomControl={false}><TileLayer attribution='&copy; OpenStreetMap' url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />{visibleRoutes.map(route => { const geometry = geometries[route.id]; const stops = routeStops(route, geometry?.outbound || []); return <span key={route.id}><RouteGeometry route={route} points={geometry?.outbound || []} /><RouteGeometry route={route} inbound points={geometry?.inbound || (geometry?.outbound || []).slice().reverse()} />{stops.map((stop, index) => <Marker key={`${route.id}-${index}`} position={stop.position} icon={endpointIcon(route.color, index === 0 ? 'ต้นทาง' : 'ปลายทาง')} eventHandlers={{ click: () => setSelectedStop({ route, stop }) }}><Tooltip direction="top">{route.name} • {stop.name}</Tooltip></Marker>)}</span> })}{activeVehicles.filter(vehicle => (!selected || vehicle.route_id === selected) && vehicle.location).map(vehicle => { const route = routes.find(item => item.id === vehicle.route_id); const position = [vehicle.location!.latitude, vehicle.location!.longitude] as Point; const stale = vehicle.connection_state === 'stale'; return <Marker key={vehicle.id} position={position} icon={vehicleIcon(route?.color || '#3366ed')} opacity={stale ? .55 : 1}><Tooltip direction="top" offset={[0, -16]}><strong>รถ {vehicle.id}</strong><br />{route?.name}<br />{vehicle.connection_state === 'demo' ? 'โหมดจำลองการเดินรถ' : stale ? 'สัญญาณขาดหาย • ตำแหน่งล่าสุด' : route?.label}</Tooltip></Marker> })}{userPosition && <><CircleMarker center={userPosition} radius={8} pathOptions={{ color: '#fff', weight: 3, fillColor: '#3366ed', fillOpacity: 1 }}><Tooltip direction="top">ตำแหน่งปัจจุบันของฉัน</Tooltip></CircleMarker><Circle center={userPosition} radius={accuracy} pathOptions={{ color: '#3366ed', weight: 1, fillColor: '#3366ed', fillOpacity: .12 }} /></>}<MapViewport points={allPoints} userPosition={userPosition} zoomIn={zoomIn} zoomOut={zoomOut} /></MapContainer><div className="map-overlay top-left"><input className="map-search" value={search} onChange={event => setSearch(event.target.value)} placeholder="ค้นหาจุดจอดหรือสายรถ..." /></div><div className="map-overlay top-right map-legend"><span className="legend-line route-one" /> ขาไป <span className="legend-line route-two" /> ขากลับ</div><div className="map-overlay bottom-left">💡 แตะที่ป้ายจอดเพื่อดูรถที่กำลังจะมาถึง</div><div className="map-overlay bottom-right"><div className="map-controls"><button onClick={() => setZoomIn(value => value + 1)}>+</button><button onClick={() => setZoomOut(value => value + 1)}>−</button></div></div></section>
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
  const [accessToken, setAccessToken] = useState('')
  const [watchId, setWatchId] = useState<number | null>(null)
  const watchIdRef = useRef<number | null>(null)
  const latestPosition = useRef<{ latitude: number; longitude: number; accuracy: number } | null>(null)
  const { routes } = useTransitData()
  const isRunning = watchId !== null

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
    </> : <><div className="driver-heading"><div><p className="eyebrow">รถประจำตัว</p><h2>{assignedVehicle}</h2></div><span className={`status-badge ${isRunning ? 'status-running' : 'status-idle'}`}>{isRunning ? 'กำลังเชื่อมต่อ GPS' : 'ยังไม่เริ่มงาน'}</span></div><p className="muted">{assignedRoute?.name} • {assignedRoute?.label}</p><div className={`gps-status ${isRunning ? 'gps-active' : ''}`}><b>{isRunning ? 'กำลังรอ/ส่ง GPS' : 'ยังไม่เริ่มงาน'}</b><span>{message}</span></div>{isRunning ? <button className="danger primary-action" onClick={stopTrip}>หยุดเดินรถ</button> : <button className="primary-action" onClick={startTrip}>เริ่มวิ่งวันนี้และแชร์ GPS</button>}<button className="secondary full-action" onClick={() => { void stopTrip(); setLoggedIn(false); setAssignedVehicle(''); setAccessToken('') }}>ออกจากระบบ</button><p className="error">{error}</p></>}
  </section></SimplePage>
}

function AdminPage() {
  const { routes, vehicles, error } = useTransitData()
  return <SimplePage title="หลังบ้านระบบขนส่ง" subtitle="ตรวจสอบสายรถและสถานะรถจาก Backend"><section className="admin-stats stats-row"><div><strong>{routes.length}</strong><span>สายรถ</span></div><div><strong>{vehicles.length}</strong><span>รถทั้งหมด</span></div><div><strong>{vehicles.filter(vehicle => vehicle.status === 'running').length}</strong><span>กำลังวิ่ง</span></div></section><section className="admin-panel panel"><div className="panel-heading"><div><p className="eyebrow">LIVE MONITOR</p><h2>สถานะรถ</h2></div><span className={`status-badge ${error ? 'status-error' : 'status-running'}`}>{error ? 'ขัดข้อง' : 'เชื่อมต่อแล้ว'}</span></div>{error && <p className="error">{error}</p>}<div className="vehicle-list">{vehicles.map(vehicle => { const state = vehicle.connection_state || 'demo'; const label = state === 'online' ? 'ออนไลน์' : state === 'stale' ? 'สัญญาณล่าสุด' : state === 'stopped' ? 'หยุดเดินรถ' : vehicle.status === 'offline' ? 'ออฟไลน์' : 'จำลอง'; return <div className="vehicle-row" key={vehicle.id}><div><b>{vehicle.id}</b><small>{routes.find(route => route.id === vehicle.route_id)?.name || 'ไม่ทราบสาย'}</small></div><span className={`status-badge status-${state}`}>{label}</span><span className="direction-label">{vehicle.direction === 'outbound' ? 'ขาไป' : 'ขากลับ'}</span></div> })}</div></section></SimplePage>
}

function SimplePage({ title, subtitle, children }: { title: string; subtitle: string; children: React.ReactNode }) {
  return <div className="simple-page"><header className="topbar"><div className="brand">🚐 <span>Songthaew Ubon <b>Live</b></span></div><nav><Link to="/">ผู้โดยสาร</Link><Link to="/driver">คนขับ</Link><Link to="/admin">หลังบ้าน</Link></nav></header><main><p className="eyebrow">SONGTHAEW UBON LIVE</p><h1>{title}</h1><p className="muted">{subtitle}</p>{children}</main></div>
}

export default function App() {
  return <BrowserRouter><Routes><Route path="/" element={<UserPage />} /><Route path="/driver" element={<DriverPage />} /><Route path="/admin" element={<AdminPage />} /></Routes></BrowserRouter>
}

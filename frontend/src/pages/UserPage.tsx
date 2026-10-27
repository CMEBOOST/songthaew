import { useEffect, useMemo, useState } from 'react'
import { SessionNav } from '../components/SessionNav'
import { ReportDialog } from '../components/ReportDialog'
import { FlagIcon, LocateIcon } from '../components/icons'
import { Circle, CircleMarker, MapContainer, Marker, Tooltip, TileLayer } from 'react-leaflet'
import { useTransitData } from '../hooks/useTransitData'
import { useRouteGeometries } from '../hooks/useRouteGeometries'
import { useLandmarks } from '../hooks/useLandmarks'
import { LandmarkLayer } from '../components/LandmarkLayer'
import { interpolateByDistance, pathLengthMeters, routeStops } from '../lib/geo'
import { SIMULATION_SPEED_KMH } from '../lib/eta'
import { RouteEta } from '../components/RouteEta'
import { describeLocationFailure } from '../lib/locationFailure'
import { accuracyState } from '../lib/eta'
import type { EtaVehicle } from '../lib/eta'
import { reportVisit } from '../lib/visits'
import { MapViewport, RouteGeometry } from '../components/map'
import { endpointIcon, vehicleIcon } from '../lib/mapIcons'
import type { Point, Vehicle } from '../types'

type RoutePaths = { outbound: Point[]; inbound: Point[] }

// Path a simulated vehicle follows in its direction of travel; routes without an inbound path run outbound backwards.
function simulationPath(geometry: RoutePaths | undefined, direction: Vehicle['direction'] | undefined): Point[] {
  if (!geometry) return []
  if (direction !== 'inbound') return geometry.outbound
  return geometry.inbound.length ? geometry.inbound : [...geometry.outbound].reverse()
}

export default function UserPage() {
  const { routes, vehicles, error } = useTransitData()
  const [selected, setSelected] = useState<string | null>(null)
  const [simulation, setSimulation] = useState<Record<string, { progress: number; direction: Vehicle['direction'] }>>({})
  const [simulationOn, setSimulationOn] = useState(true)
  const [userPosition, setUserPosition] = useState<Point | null>(null)
  const [accuracy, setAccuracy] = useState(0)
  const [locationStatus, setLocationStatus] = useState('แตะ "ใช้ตำแหน่ง" เพื่อดูเวลารถมาถึง')
  const [locationLoading, setLocationLoading] = useState(false)
  const [search, setSearch] = useState('')
  const [zoomIn, setZoomIn] = useState(0)
  const [zoomOut, setZoomOut] = useState(0)
  const [reportOpen, setReportOpen] = useState(false)
  const geometries = useRouteGeometries(routes)
  const landmarks = useLandmarks()
  const [landmarksOn, setLandmarksOn] = useState(true)
  const visibleRoutes = useMemo(() => routes.filter(route => !selected || route.id === selected).filter(route => !search || `${route.name} ${route.label}`.toLowerCase().includes(search.toLowerCase())), [routes, search, selected])
  const allPoints = useMemo(() => visibleRoutes.flatMap(route => {
    const geometry = geometries[route.id]
    return [...(geometry?.outbound || []), ...(geometry?.inbound || [])]
  }), [geometries, visibleRoutes])
  const requestLocation = (allowCached = false) => {
    if (!('geolocation' in navigator)) return setLocationStatus('เบราว์เซอร์ไม่รองรับ Location')
    setLocationLoading(true)
    setLocationStatus('กรุณาอนุญาต Location ใน Browser...')
    navigator.geolocation.getCurrentPosition(position => {
      const next: Point = [position.coords.latitude, position.coords.longitude]
      setUserPosition(next)
      setAccuracy(position.coords.accuracy)
      setLocationStatus(accuracyState(position.coords.accuracy) === 'hidden' ? 'ตำแหน่งของคุณคลาดเคลื่อนมาก ลองอัปเดตอีกครั้ง' : `พบตำแหน่งแล้ว (คลาดเคลื่อน ±${Math.round(position.coords.accuracy)} ม.)`)
      setLocationLoading(false)
    }, locationError => {
      setLocationLoading(false)
      void describeLocationFailure(locationError.code).then(setLocationStatus)
    }, { enableHighAccuracy: true, timeout: 10000, maximumAge: allowCached ? 30000 : 0 })
  }
  useEffect(() => { void reportVisit() }, [])
  useEffect(() => {
    if (!navigator.permissions?.query) return
    navigator.permissions.query({ name: 'geolocation' }).then(result => { if (result.state === 'granted') requestLocation(true) }).catch(() => {})
  }, [])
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
          const length = pathLengthMeters(simulationPath(geometries[vehicle.route_id], state.direction))
          if (length === 0) return
          const progress = state.progress + (SIMULATION_SPEED_KMH * 1000 / 3600 * 1.5) / length
          if (progress >= 1) {
            next[vehicle.id] = { progress: 0, direction: state.direction === 'outbound' ? 'inbound' : 'outbound' }
          } else next[vehicle.id] = { ...state, progress }
        })
        return next
      })
    }, 1500)
    return () => window.clearInterval(timer)
  }, [simulationOn, vehicles, geometries])
  const displayVehicles = vehicles.map(vehicle => {
    if (vehicle.location || vehicle.status === 'offline' || vehicle.connection_state === 'stopped') return vehicle
    const state = simulation[vehicle.id]
    const points = simulationPath(geometries[vehicle.route_id], state?.direction)
    const position = state ? interpolateByDistance(points, state.progress) : null
    return position ? { ...vehicle, direction: state.direction, connection_state: 'demo', location: { latitude: position[0], longitude: position[1] } } : vehicle
  })
  const activeVehicles = displayVehicles.filter(vehicle => vehicle.status !== 'offline' && vehicle.connection_state !== 'stopped')
  const etaVehicles = (routeId: string): EtaVehicle[] => activeVehicles.flatMap(vehicle => vehicle.route_id === routeId && vehicle.location ? [{ id: vehicle.id, direction: vehicle.direction, location: [vehicle.location.latitude, vehicle.location.longitude] as Point, simulated: vehicle.connection_state === 'demo', stale: vehicle.connection_state === 'stale' }] : [])
  return <div className="app-shell">
    <header className="topbar"><div className="brand">🚐 <span>Songthaew Ubon <b>Live</b></span></div><nav><SessionNav /></nav><span className={`connection ${error ? 'error' : ''}`}>{error ? error : <><span className="live-dot" aria-hidden="true" />Realtime</>}</span><button className="report-button" aria-label="แจ้งปัญหา" onClick={() => setReportOpen(true)}><FlagIcon /><span className="report-button-label">แจ้งปัญหา</span></button><button className="icon-button" onClick={() => requestLocation()} title="ขอตำแหน่งปัจจุบันของฉัน" aria-label="ขอตำแหน่งปัจจุบันของฉัน"><LocateIcon /></button><span className="profile">👤 ผู้โดยสาร</span></header>
    <main className="user-layout">
      <aside className="sidebar"><p className="eyebrow">REAL-TIME TRANSIT</p><h1>ติดตามรถของคุณ</h1><p className="muted">ติดตามรถสองแถวทั่วเมืองอุบลราชธานีแบบเรียลไทม์</p><div className="stats-row"><div><strong>{activeVehicles.length}</strong><span>รถที่กำลังวิ่ง</span></div></div>
        <div className="location-card"><strong>⌖ ตำแหน่งของฉัน</strong><p>{locationStatus}</p><button onClick={() => requestLocation()} disabled={locationLoading}>{locationLoading ? 'กำลังค้นหา...' : userPosition ? 'อัปเดตอีกครั้ง' : 'ใช้ตำแหน่ง'}</button></div>
        <div className="route-heading"><h2>สายรถทั้งหมด <small>{routes.length} สาย</small></h2><button onClick={() => setSelected(null)}>แสดงทุกสาย</button></div><input className="search-input" value={search} onChange={event => setSearch(event.target.value)} placeholder="ค้นหาจุดจอดหรือสายรถ..." />
        {routes.map(route => <button key={route.id} className={`route-card ${selected === route.id ? 'selected' : ''}`} onClick={() => setSelected(selected === route.id ? null : route.id)}><span className="route-name"><i style={{ background: route.color }} />{route.name}</span><small>{route.label}</small><small>รถ {vehicles.filter(vehicle => vehicle.route_id === route.id).length} คัน</small><RouteEta route={route} geometry={geometries[route.id]} vehicles={etaVehicles(route.id)} user={userPosition} accuracy={accuracy} detailed={selected === route.id} /></button>)}
        <div className="simulation-control"><span><i className={`pulse-dot ${simulationOn ? 'on' : ''}`} /> จำลองการเดินรถ</span><button className={`switch ${simulationOn ? 'active' : ''}`} onClick={() => setSimulationOn(value => !value)}><span /></button></div><p className="last-update">อัปเดตล่าสุด <strong>เมื่อสักครู่</strong></p>
      </aside>
      <section className="map-wrap"><MapContainer center={[15.22, 104.875]} zoom={12} zoomControl={false}><TileLayer attribution='&copy; OpenStreetMap' url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />{visibleRoutes.map(route => { const geometry = geometries[route.id]; const stops = routeStops(route, geometry?.outbound || []); return <span key={route.id}><RouteGeometry route={route} points={geometry?.outbound || []} /><RouteGeometry route={route} inbound points={geometry?.inbound || (geometry?.outbound || []).slice().reverse()} />{stops.map((stop, index) => <Marker key={`${route.id}-${index}`} position={stop.position} icon={endpointIcon(route.color, index === 0 ? 'ต้นทาง' : 'ปลายทาง')}><Tooltip direction="top">{route.name} • {stop.name}</Tooltip></Marker>)}</span> })}{activeVehicles.filter(vehicle => (!selected || vehicle.route_id === selected) && vehicle.location).map(vehicle => { const route = routes.find(item => item.id === vehicle.route_id); const position = [vehicle.location!.latitude, vehicle.location!.longitude] as Point; const stale = vehicle.connection_state === 'stale'; return <Marker key={vehicle.id} position={position} icon={vehicleIcon(route?.color || '#3366ed')} opacity={stale ? .55 : 1}><Tooltip direction="top" offset={[0, -16]}><strong>รถ {vehicle.id}</strong><br />{route?.name}<br />{vehicle.connection_state === 'demo' ? 'โหมดจำลองการเดินรถ' : stale ? 'สัญญาณขาดหาย • ตำแหน่งล่าสุด' : route?.label}</Tooltip></Marker> })}{userPosition && <><CircleMarker center={userPosition} radius={8} pathOptions={{ color: '#fff', weight: 3, fillColor: '#3366ed', fillOpacity: 1 }}><Tooltip direction="top">ตำแหน่งปัจจุบันของฉัน</Tooltip></CircleMarker><Circle center={userPosition} radius={accuracy} pathOptions={{ color: '#3366ed', weight: 1, fillColor: '#3366ed', fillOpacity: .12 }} /></>}<LandmarkLayer landmarks={landmarks} visible={landmarksOn} /><MapViewport points={allPoints} userPosition={userPosition} zoomIn={zoomIn} zoomOut={zoomOut} /></MapContainer><div className="map-overlay top-left"><input className="map-search" value={search} onChange={event => setSearch(event.target.value)} placeholder="ค้นหาจุดจอดหรือสายรถ..." /></div><div className="map-overlay top-right map-legend"><span className="legend-line route-one" /> ขาไป <span className="legend-line route-two" /> ขากลับ</div><div className="map-overlay bottom-left"><button type="button" className={`lm-toggle ${landmarksOn ? 'active' : ''}`} aria-pressed={landmarksOn} onClick={() => setLandmarksOn(value => !value)}><i className="lm-dot" aria-hidden="true" />จุดสำคัญ</button></div><div className="map-overlay bottom-right"><div className="map-controls"><button onClick={() => setZoomIn(value => value + 1)}>+</button><button onClick={() => setZoomOut(value => value + 1)}>−</button></div></div></section>
    </main>
    <ReportDialog open={reportOpen} onClose={() => setReportOpen(false)} routeId={selected} />
  </div>
}

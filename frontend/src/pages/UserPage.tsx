import { useEffect, useMemo, useState } from 'react'
import { SessionNav } from '../components/SessionNav'
import { ReportDialog } from '../components/ReportDialog'
import { Circle, CircleMarker, MapContainer, Marker, Tooltip, TileLayer } from 'react-leaflet'
import { useTransitData } from '../hooks/useTransitData'
import { useRouteGeometries } from '../hooks/useRouteGeometries'
import { interpolate, routeStops } from '../lib/geo'
import { MapViewport, RouteGeometry } from '../components/map'
import { endpointIcon, vehicleIcon } from '../lib/mapIcons'
import type { Point, RouteData, Stop, Vehicle } from '../types'

export default function UserPage() {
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
  const [reportOpen, setReportOpen] = useState(false)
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
    <header className="topbar"><div className="brand">🚐 <span>Songthaew Ubon <b>Live</b></span></div><nav><SessionNav /></nav><span className={`connection ${error ? 'error' : ''}`}>{error ? error : '● Realtime'}</span><button className="report-button" aria-label="แจ้งปัญหา" onClick={() => setReportOpen(true)}><span aria-hidden>⚑</span> <span className="report-button-label">แจ้งปัญหา</span></button><button className="icon-button" onClick={requestLocation} title="ขอตำแหน่งปัจจุบันของฉัน">⌖</button><span className="profile">👤 ผู้โดยสาร</span></header>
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
    <ReportDialog open={reportOpen} onClose={() => setReportOpen(false)} routeId={selected} />
  </div>
}

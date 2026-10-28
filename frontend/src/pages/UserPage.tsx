import { useEffect, useMemo, useState } from 'react'
import { SessionNav } from '../components/SessionNav'
import { ReportDialog } from '../components/ReportDialog'
import { FlagIcon, LocateIcon } from '../components/icons'
import { Circle, CircleMarker, MapContainer, Marker, Tooltip, TileLayer } from 'react-leaflet'
import { useTransitData } from '../hooks/useTransitData'
import { useRouteGeometries } from '../hooks/useRouteGeometries'
import { useLandmarks } from '../hooks/useLandmarks'
import { LandmarkLayer } from '../components/LandmarkLayer'
import { RouteEta } from '../components/RouteEta'
import { describeLocationFailure } from '../lib/locationFailure'
import { accuracyState } from '../lib/eta'
import type { EtaVehicle } from '../lib/eta'
import { reportVisit } from '../lib/visits'
import { MapViewport, RouteGeometry } from '../components/map'
import { vehicleIcon } from '../lib/mapIcons'
import type { Point } from '../types'

export default function UserPage() {
  const { routes, vehicles, error } = useTransitData()
  const [selected, setSelected] = useState<string | null>(null)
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
  const [landmarksOn, setLandmarksOn] = useState(false)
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
  const activeVehicles = vehicles.filter(vehicle => vehicle.status !== 'offline' && vehicle.connection_state !== 'stopped' && vehicle.location)
  const etaVehicles = (routeId: string): EtaVehicle[] => activeVehicles.flatMap(vehicle => vehicle.route_id === routeId && vehicle.location ? [{ id: vehicle.id, direction: vehicle.direction, location: [vehicle.location.latitude, vehicle.location.longitude] as Point, simulated: false, stale: vehicle.connection_state === 'stale' }] : [])
  return <div className="app-shell">
    <header className="topbar"><div className="brand"><img src="/icon.png" alt="" className="brand-icon" /><span>Songthaew Ubon <b>Live</b></span></div><nav><SessionNav /></nav><span className={`connection ${error ? 'error' : ''}`}>{error ? error : <><span className="live-dot" aria-hidden="true" />Realtime</>}</span><button className="report-button" aria-label="แจ้งปัญหา" onClick={() => setReportOpen(true)}><FlagIcon /><span className="report-button-label">แจ้งปัญหา</span></button><button className="icon-button" onClick={() => requestLocation()} title="ขอตำแหน่งปัจจุบันของฉัน" aria-label="ขอตำแหน่งปัจจุบันของฉัน"><LocateIcon /></button><span className="profile">👤 ผู้โดยสาร</span></header>
    <main className="user-layout">
      <aside className="sidebar"><p className="eyebrow">REAL-TIME TRANSIT</p><h1>ติดตามรถของคุณ</h1><p className="muted">ติดตามรถสองแถวทั่วเมืองอุบลราชธานีแบบเรียลไทม์</p><div className="stats-row"><div><strong>{activeVehicles.length}</strong><span>รถที่กำลังวิ่ง</span></div></div>
        <div className="location-card"><strong>⌖ ตำแหน่งของฉัน</strong><p>{locationStatus}</p><button onClick={() => requestLocation()} disabled={locationLoading}>{locationLoading ? 'กำลังค้นหา...' : userPosition ? 'อัปเดตอีกครั้ง' : 'ใช้ตำแหน่ง'}</button></div>
        <div className="route-heading"><h2>สายรถทั้งหมด <small>{routes.length} สาย</small></h2><button onClick={() => setSelected(null)}>แสดงทุกสาย</button></div><input className="search-input" value={search} onChange={event => setSearch(event.target.value)} placeholder="ค้นหาจุดจอดหรือสายรถ..." />
        {routes.map(route => <button key={route.id} className={`route-card ${selected === route.id ? 'selected' : ''}`} onClick={() => setSelected(selected === route.id ? null : route.id)}><span className="route-name"><i style={{ background: route.color }} />{route.name}</span><small>{route.label}</small><small>รถ {vehicles.filter(vehicle => vehicle.route_id === route.id && vehicle.status !== 'offline').length} คัน</small><RouteEta route={route} geometry={geometries[route.id]} vehicles={etaVehicles(route.id)} user={userPosition} accuracy={accuracy} detailed={selected === route.id} /></button>)}
        <p className="last-update">อัปเดตล่าสุด <strong>เมื่อสักครู่</strong></p>
      </aside>
      <section className="map-wrap"><MapContainer center={[15.22, 104.875]} zoom={12} zoomControl={false}><TileLayer attribution='&copy; OpenStreetMap' url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />{visibleRoutes.map(route => { const geometry = geometries[route.id]; return <span key={route.id}><RouteGeometry route={route} points={geometry?.outbound || []} /><RouteGeometry route={route} inbound points={geometry?.inbound || (geometry?.outbound || []).slice().reverse()} /></span> })}{activeVehicles.filter(vehicle => (!selected || vehicle.route_id === selected) && vehicle.location).map(vehicle => { const route = routes.find(item => item.id === vehicle.route_id); const position = [vehicle.location!.latitude, vehicle.location!.longitude] as Point; const stale = vehicle.connection_state === 'stale'; return <Marker key={vehicle.id} position={position} icon={vehicleIcon(route?.color || '#3366ed')} opacity={stale ? .55 : 1}><Tooltip direction="top" offset={[0, -16]}><strong>รถ {vehicle.id}</strong><br />{route?.name}<br />{stale ? 'สัญญาณขาดหาย • ตำแหน่งล่าสุด' : route?.label}</Tooltip></Marker> })}{userPosition && <><CircleMarker center={userPosition} radius={8} pathOptions={{ color: '#fff', weight: 3, fillColor: '#3366ed', fillOpacity: 1 }}><Tooltip direction="top">ตำแหน่งปัจจุบันของฉัน</Tooltip></CircleMarker><Circle center={userPosition} radius={accuracy} pathOptions={{ color: '#3366ed', weight: 1, fillColor: '#3366ed', fillOpacity: .12 }} /></>}<LandmarkLayer landmarks={landmarks} visible={landmarksOn} /><MapViewport points={allPoints} userPosition={userPosition} zoomIn={zoomIn} zoomOut={zoomOut} /></MapContainer><div className="map-overlay top-left"><input className="map-search" value={search} onChange={event => setSearch(event.target.value)} placeholder="ค้นหาจุดจอดหรือสายรถ..." /></div><div className="map-overlay top-right map-legend"><span className="legend-line route-one" /> ขาไป <span className="legend-line route-two" /> ขากลับ</div><div className="map-overlay bottom-left"><button type="button" className={`lm-toggle ${landmarksOn ? 'active' : ''}`} aria-pressed={landmarksOn} onClick={() => setLandmarksOn(value => !value)}><i className="lm-dot" aria-hidden="true" />จุดสำคัญ</button></div><div className="map-overlay bottom-right"><div className="map-controls"><button onClick={() => setZoomIn(value => value + 1)}>+</button><button onClick={() => setZoomOut(value => value + 1)}>−</button></div></div></section>
    </main>
    <ReportDialog open={reportOpen} onClose={() => setReportOpen(false)} routeId={selected} />
  </div>
}

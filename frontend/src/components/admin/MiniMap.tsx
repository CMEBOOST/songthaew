import { useEffect, useMemo, useRef } from 'react'
import { MapContainer, Marker, TileLayer, useMap } from 'react-leaflet'
import { MapViewport, RouteGeometry } from '../map'
import { useRouteGeometries } from '../../hooks/useRouteGeometries'
import { vehicleIcon } from '../../lib/mapIcons'
import type { Point, RouteData, Vehicle } from '../../types'

// On touch screens one finger must scroll the page, so map dragging is off there; pinching (two fingers) still pans and zooms.
const isTouch = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches

// Re-centres only when the selected vehicle changes, never on a location poll, so it does not fight the user's pan or pinch.
function FocusVehicle({ id, position }: { id: string | null; position: Point | null }) {
  const map = useMap()
  const latest = useRef(position)
  useEffect(() => { latest.current = position })
  useEffect(() => {
    const target = latest.current
    if (id && target) map.setView(target, Math.max(map.getZoom(), 14), { animate: true })
  }, [map, id])
  return null
}

type Props = { vehicles: Vehicle[]; routes: RouteData[]; selectedId: string | null; onSelect: (id: string) => void }

export function MiniMap({ vehicles, routes, selectedId, onSelect }: Props) {
  const geometries = useRouteGeometries(routes)
  const touch = useMemo(() => isTouch(), [])
  const allPoints = useMemo(() => routes.flatMap(route => geometries[route.id]?.outbound ?? []), [routes, geometries])
  const located = vehicles.filter(v => v.location)
  const selected = located.find(v => v.id === selectedId)
  const focus: Point | null = selected?.location ? [selected.location.latitude, selected.location.longitude] : null
  return <div className="ad-map-wrap">
    <MapContainer center={[15.22, 104.875]} zoom={12} zoomControl={false} scrollWheelZoom={false} dragging={!touch} attributionControl={false}>
      <TileLayer attribution="&copy; OpenStreetMap" url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
      {routes.map(route => <RouteGeometry key={route.id} route={route} points={geometries[route.id]?.outbound ?? []} />)}
      {located.map(vehicle => {
        const route = routes.find(item => item.id === vehicle.route_id)
        const stale = vehicle.connection_state === 'stale'
        return <Marker key={vehicle.id} position={[vehicle.location!.latitude, vehicle.location!.longitude] as Point} icon={vehicleIcon(route?.color || '#3366ed')} opacity={stale ? 0.55 : 1} zIndexOffset={vehicle.id === selectedId ? 1000 : 0} eventHandlers={{ click: () => onSelect(vehicle.id) }} />
      })}
      <MapViewport points={selectedId ? [] : allPoints} userPosition={null} zoomIn={0} zoomOut={0} />
      <FocusVehicle id={selectedId} position={focus} />
    </MapContainer>
  </div>
}

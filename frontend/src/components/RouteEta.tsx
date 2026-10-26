import { accuracyState, computeRouteEta, directionLabel, formatDistance, formatEtaRange } from '../lib/eta'
import type { EtaVehicle } from '../lib/eta'
import type { Point, RouteData } from '../types'

type Props = {
  route: RouteData
  geometry: { outbound: Point[]; inbound: Point[] } | undefined
  vehicles: EtaVehicle[]
  user: Point | null
  accuracy: number
  detailed?: boolean
}

export function RouteEta({ route, geometry, vehicles, user, accuracy, detailed = false }: Props) {
  if (!user || !geometry) return null
  const state = accuracyState(accuracy)
  if (state === 'hidden') return null
  const eta = computeRouteEta(geometry, vehicles, user)
  if (eta.status === 'unavailable') return null
  if (eta.status === 'not-nearby') return <span className="route-eta"><span className="eta-muted">ไม่ผ่านบริเวณนี้ (ห่างจากสายนี้{formatDistance(eta.nearestMeters)})</span></span>
  return <span className="route-eta">
    {eta.directions.map(item => <span className="eta-item" key={item.direction}>
      <span className="eta-row">
        <span>{directionLabel(route, item.direction)}</span>
        {item.status === 'eta'
          ? <span className="eta-value">{formatEtaRange(item.minMinutes, item.maxMinutes, item.simulated, item.stale)}</span>
          : <span className="eta-muted">ตอนนี้ไม่มีรถวิ่งมาทางนี้</span>}
      </span>
      {detailed && item.status === 'eta' && <span className="eta-detail">รถ {item.vehicleId} ห่างจากคุณ{formatDistance(item.distanceMeters)}</span>}
    </span>)}
    {state === 'warn' && <span className="eta-muted">ตำแหน่งของคุณคลาดเคลื่อนมาก</span>}
  </span>
}

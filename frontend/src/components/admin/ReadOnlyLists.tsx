import type { RouteData, Vehicle } from '../../types'
import type { DriverAccount } from '../../lib/adminDrivers'

export function VehiclesList({ vehicles, routes, drivers }: { vehicles: Vehicle[]; routes: RouteData[]; drivers: DriverAccount[] }) {
  return <section className="ad-card">
    <h2 className="ad-title">รถ</h2>
    {vehicles.length === 0 ? <p className="ad-empty">ยังไม่มีรถในระบบ</p> : <ul className="ad-list">
      {vehicles.map(vehicle => {
        const driver = drivers.find(item => item.vehicle_id?.toLowerCase() === vehicle.id.toLowerCase() && item.status === 'active')
        return <li className="ad-row" key={vehicle.id}>
          <div className="ad-row-main"><b>{vehicle.id}</b><small>{routes.find(route => route.id === vehicle.route_id)?.name || 'ไม่ทราบสาย'}</small></div>
          <span className="ad-row-side">{vehicle.direction === 'outbound' ? 'ขาไป' : 'ขากลับ'}</span>
          {driver && <span className="ad-row-note">คนขับ {driver.username}</span>}
        </li>
      })}
    </ul>}
  </section>
}

export function RoutesList({ routes, vehicles }: { routes: RouteData[]; vehicles: Vehicle[] }) {
  return <section className="ad-card">
    <h2 className="ad-title">สาย</h2>
    {routes.length === 0 ? <p className="ad-empty">ยังไม่มีสายรถ</p> : <ul className="ad-list">
      {routes.map(route => {
        const count = vehicles.filter(vehicle => vehicle.route_id === route.id).length
        return <li className="ad-row" key={route.id}>
          <span className="ad-dot" style={{ background: route.color }} aria-hidden="true" />
          <div className="ad-row-main"><b>{route.name}</b>{route.origin_name && route.destination_name && <small>{route.origin_name} → {route.destination_name}</small>}</div>
          <span className="ad-row-side">{count} คัน</span>
        </li>
      })}
    </ul>}
  </section>
}

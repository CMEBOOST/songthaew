import type { RouteData, Vehicle } from '../../types'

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

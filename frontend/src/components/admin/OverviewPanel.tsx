import { useEffect, useRef, useState } from 'react'
import { MiniMap } from './MiniMap'
import { OverviewVisits } from './OverviewVisits'
import { AdminError, describeActivity, fetchAdminLog, type ActivityEntry, type DriverAccount } from '../../lib/adminDrivers'
import { fetchVisitSummary, VisitError, type VisitSummary } from '../../lib/adminVisits'
import { buildAlerts, formatActivityTime, formatClock, overviewStats, routeSummary, statusPill, trendText, visitTrend, type Alert, type AdminPageKey } from '../../lib/adminOverview'
import { loadSession } from '../../lib/session'
import type { RouteData, Vehicle } from '../../types'

type Props = {
  token: string
  vehicles: Vehicle[]
  routes: RouteData[]
  drivers: DriverAccount[]
  pendingCount: number
  newReportCount: number
  onNavigate: (page: AdminPageKey, vehicleId?: string) => void
  onUnauthorized: () => void
}

const LOAD_ERROR = 'โหลดข้อมูลผู้เข้าชมไม่สำเร็จ'

export function OverviewPanel({ token, vehicles, routes, drivers, pendingCount, newReportCount, onNavigate, onUnauthorized }: Props) {
  const [summary, setSummary] = useState<VisitSummary | null>(null)
  const [visitError, setVisitError] = useState('')
  const [log, setLog] = useState<ActivityEntry[] | null>(null)
  const [logError, setLogError] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [updatedAt, setUpdatedAt] = useState<number | null>(null)
  const unauthorized = useRef(onUnauthorized)
  useEffect(() => { unauthorized.current = onUnauthorized }, [onUnauthorized])

  useEffect(() => {
    let cancelled = false
    const load = () => {
      if (document.hidden) return
      const current = loadSession()?.token ?? token
      fetchVisitSummary(current).then(next => {
        if (cancelled) return
        setSummary(next)
        setVisitError('')
        setUpdatedAt(Date.now())
      }).catch(err => {
        if (cancelled) return
        if (err instanceof VisitError && err.status === 401) { unauthorized.current(); return }
        setVisitError(err instanceof VisitError ? err.message : LOAD_ERROR)
      })
      fetchAdminLog(current, 10).then(next => {
        if (cancelled) return
        setLog(next)
        setLogError('')
        setUpdatedAt(Date.now())
      }).catch(err => {
        if (cancelled) return
        if (err instanceof AdminError && err.status === 401) { unauthorized.current(); return }
        setLogError(err instanceof AdminError ? err.message : 'โหลดข้อมูลไม่สำเร็จ')
      })
    }
    load()
    const timer = window.setInterval(load, 60000)
    // A tab that was hidden at mount (or skipped ticks while hidden) loads as soon as it is shown.
    const onVisible = () => { if (!document.hidden) load() }
    document.addEventListener('visibilitychange', onVisible)
    return () => { cancelled = true; window.clearInterval(timer); document.removeEventListener('visibilitychange', onVisible) }
  }, [token])

  const alerts = buildAlerts({ vehicles, pendingCount, newReportCount })
  const pill = statusPill(alerts)
  const stats = overviewStats({ vehicles, visitorsToday: summary?.today.visitors ?? 0, pendingCount, newReportCount })
  const trend = summary ? trendText(visitTrend(summary.daily).percent) : ''
  const routeRows = routeSummary(routes, vehicles)
  const selected = vehicles.find(v => v.id === selectedId) ?? null
  const selectedRoute = selected ? routes.find(r => r.id === selected.route_id) : undefined
  const selectedDriver = selected ? drivers.find(d => d.status === 'active' && d.vehicle_id?.toLowerCase() === selected.id.toLowerCase()) : undefined

  const runAction = (alert: Alert) => {
    const { page, vehicleId } = alert.action
    // The stale-vehicle action stays on this page and focuses the vehicle on the mini map.
    if (page === 'home' && vehicleId) { setSelectedId(vehicleId); return }
    onNavigate(page, vehicleId)
  }

  return <div className="ad-overview">
    <div className="ad-ov-head">
      <div className="ad-page-head"><h1 className="ad-page-title">ภาพรวม</h1><p className="ad-page-sub">อัปเดตล่าสุด {updatedAt === null ? '–' : formatClock(updatedAt)}</p></div>
      <span className={`ad-status ad-status-${pill.tone}`}>{pill.label}</span>
    </div>

    <div className="ad-stats">
      <div className="ad-stat"><span className="ad-stat-label">รถกำลังวิ่ง</span><strong>{stats.running.value}</strong><small>{stats.running.sub}</small></div>
      <div className="ad-stat"><span className="ad-stat-label">ผู้เข้าชมวันนี้</span><strong>{summary ? stats.visitors : '–'}</strong><small>{trend || ' '}</small></div>
      <div className="ad-stat"><span className="ad-stat-label">รออนุมัติ</span><strong>{stats.pending}</strong><small>คนขับ</small></div>
      <div className="ad-stat"><span className="ad-stat-label">เรื่องใหม่</span><strong>{stats.reports}</strong><small>ยังไม่ตรวจ</small></div>
    </div>
    {trend && <p className="ad-caption">เทียบผลรวมรายวัน 7 วันล่าสุดกับ 7 วันก่อนหน้า</p>}

    <section className="ad-card">
      <h2 className="ad-title">ต้องทำตอนนี้</h2>
      {alerts.length === 0 ? <p className="ad-empty">ไม่มีงานค้าง ทุกอย่างเรียบร้อย</p> : <ul className="ad-list">
        {alerts.map(alert => <li key={alert.id} className={`ad-alert ad-alert-${alert.severity}`}>
          <div className="ad-alert-main"><b>{alert.title}</b><small>{alert.detail}</small></div>
          <button type="button" className="ad-btn" onClick={() => runAction(alert)}>{alert.action.label}</button>
        </li>)}
      </ul>}
    </section>

    <section className="ad-card ad-ov-map">
      <h2 className="ad-title">แผนที่สด</h2>
      <MiniMap vehicles={vehicles} routes={routes} selectedId={selectedId} onSelect={setSelectedId} />
      {selected ? <dl className="ad-facts ad-vehicle-info">
        <dt>รถ</dt><dd>{selected.id}</dd>
        <dt>สาย</dt><dd>{selectedRoute?.name ?? 'ไม่ทราบสาย'}</dd>
        <dt>คนขับ</dt><dd>{selectedDriver?.username ?? '-'}</dd>
        <dt>อัปเดตล่าสุด</dt><dd>{(selected.last_updated && formatActivityTime(selected.last_updated)) || '-'}</dd>
      </dl> : <p className="ad-caption">แตะรถบนแผนที่เพื่อดูรายละเอียด</p>}
    </section>

    <div className="ad-ov-grid">
      <section className="ad-card ad-ov-left">
        <h2 className="ad-title">รายสาย</h2>
        {routeRows.length === 0 ? <p className="ad-empty">ยังไม่มีสาย</p> : <ul className="ad-list">
          {routeRows.map(row => <li className="ad-row" key={row.routeId}>
            <span className="ad-dot" style={{ background: row.color }} aria-hidden="true" />
            <span className="ad-row-main">{row.name}</span>
            <span className="ad-row-side">{row.total} คัน</span>
            <span className={`ad-pill ${row.ok ? 'ad-pill-active' : 'ad-pill-pending'}`}>{row.ok ? 'ปกติ' : 'ตรวจสอบ'}</span>
          </li>)}
        </ul>}
      </section>
      <section className="ad-card ad-ov-right">
        <OverviewVisits summary={summary} error={visitError} />
      </section>
    </div>

    <section className="ad-card">
      <h2 className="ad-title">กิจกรรมล่าสุด</h2>
      <p className="ad-page-sub ad-sub-tight">ใครทำอะไรเมื่อไร</p>
      {logError && <p className="error ad-error">{logError}</p>}
      {log === null ? (!logError && <p className="ad-empty">กำลังโหลด...</p>) : log.length === 0 ? <p className="ad-empty">ยังไม่มีกิจกรรม</p> : <ul className="ad-list">
        {log.map((entry, index) => <li className="ad-row" key={`${entry.at}-${index}`}>
          <span className="ad-row-side ad-time">{formatActivityTime(entry.at)}</span>
          <span className="ad-row-main">{describeActivity(entry)}</span>
        </li>)}
      </ul>}
    </section>
  </div>
}

import { useCallback, useEffect, useRef, useState } from 'react'
import { useTransitData } from '../hooks/useTransitData'
import { useLogout } from '../hooks/useLogout'
import { ReportsPanel } from '../components/ReportsPanel'
import { AdminShell } from '../components/admin/AdminShell'
import { DriversPanel } from '../components/admin/DriversPanel'
import { OverviewPanel } from '../components/admin/OverviewPanel'
import { VehiclesPanel } from '../components/admin/VehiclesPanel'
import { RoutesList } from '../components/admin/ReadOnlyLists'
import { loadSession } from '../lib/session'
import { closeReport, fetchReports, ReportError, type Report } from '../lib/reports'
import { AdminError, fetchDrivers, type DriverAccount } from '../lib/adminDrivers'
import type { AdminPageKey } from '../lib/adminOverview'

const EXPIRED = 'เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่'

export default function AdminPage() {
  const { routes, vehicles, error } = useTransitData()
  const logout = useLogout()
  const [page, setPage] = useState<AdminPageKey>('home')
  const [reports, setReports] = useState<Report[]>([])
  const [reportError, setReportError] = useState('')
  const [drivers, setDrivers] = useState<DriverAccount[]>([])
  const [pendingCount, setPendingCount] = useState(0)
  const mounted = useRef(true)
  const newCount = reports.filter(report => report.status === 'new').length

  const handleError = useCallback((err: unknown) => {
    if (!mounted.current) return
    if (err instanceof ReportError && err.status === 401) { logout(EXPIRED); return }
    setReportError(err instanceof ReportError ? err.message : 'โหลดข้อมูลไม่สำเร็จ กรุณาลองใหม่')
  }, [logout])

  useEffect(() => {
    mounted.current = true
    const load = () => {
      const token = loadSession()?.token
      if (!token) return
      fetchReports(token, 'all').then(list => {
        if (!mounted.current) return
        setReports(list)
        setReportError('')
      }).catch(handleError)
    }
    load()
    const timer = window.setInterval(load, 30000)
    return () => { mounted.current = false; window.clearInterval(timer) }
  }, [handleError])

  const refreshDrivers = useCallback(() => {
    const token = loadSession()?.token
    if (!token) return
    fetchDrivers(token).then(list => {
      if (!mounted.current) return
      setDrivers(list)
      setPendingCount(list.filter(item => item.status === 'pending').length)
    }).catch(err => {
      if (mounted.current && err instanceof AdminError && err.status === 401) logout(EXPIRED)
    })
  }, [logout])

  useEffect(() => {
    refreshDrivers()
    const timer = window.setInterval(refreshDrivers, 30000)
    return () => window.clearInterval(timer)
  }, [refreshDrivers])

  const handleClose = useCallback(async (id: string) => {
    const token = loadSession()?.token
    if (!token) return
    try {
      const updated = await closeReport(token, id)
      if (!mounted.current) return
      setReports(list => list.map(item => item.id === id ? updated : item))
      setReportError('')
    } catch (err) {
      handleError(err)
    }
  }, [handleError])

  const live = <section className="ad-card"><div className="panel-heading"><div><p className="eyebrow">LIVE MONITOR</p><h2 className="ad-title">สถานะรถ</h2></div><span className={`status-badge ${error ? 'status-error' : 'status-running'}`}>{error ? 'ขัดข้อง' : 'เชื่อมต่อแล้ว'}</span></div>{error && <p className="error">{error}</p>}<div className="vehicle-list">{vehicles.map(vehicle => { const state = vehicle.connection_state || 'demo'; const label = state === 'online' ? 'ออนไลน์' : state === 'stale' ? 'สัญญาณล่าสุด' : state === 'stopped' ? 'หยุดเดินรถ' : vehicle.status === 'offline' ? 'ออฟไลน์' : 'จำลอง'; return <div className="vehicle-row" key={vehicle.id}><div><b>{vehicle.id}</b><small>{routes.find(route => route.id === vehicle.route_id)?.name || 'ไม่ทราบสาย'}</small></div><span className={`status-badge status-${state}`}>{label}</span><span className="direction-label">{vehicle.direction === 'outbound' ? 'ขาไป' : 'ขากลับ'}</span></div> })}</div></section>

  return <AdminShell page={page} onNavigate={setPage} badges={{ drivers: pendingCount, reports: newCount }} onLogout={() => logout()}>
    {page === 'home' && <OverviewPanel token={loadSession()?.token ?? ''} vehicles={vehicles} routes={routes} drivers={drivers} pendingCount={pendingCount} newReportCount={newCount} onNavigate={next => setPage(next)} onUnauthorized={() => logout(EXPIRED)} />}
    {page === 'live' && live}
    {page === 'drivers' && <DriversPanel token={loadSession()?.token ?? ''} vehicles={vehicles} onUnauthorized={() => logout(EXPIRED)} onChanged={refreshDrivers} />}
    {page === 'vehicles' && <VehiclesPanel token={loadSession()?.token ?? ''} routes={routes} onUnauthorized={() => logout(EXPIRED)} onChanged={() => undefined} />}
    {page === 'routes' && <RoutesList routes={routes} vehicles={vehicles} />}
    {page === 'reports' && <section className="ad-card"><h2 className="ad-title">เรื่องที่ผู้ใช้แจ้ง</h2>{reportError && <p className="error">{reportError}</p>}<ReportsPanel reports={reports} routes={routes} onClose={handleClose} /></section>}
  </AdminShell>
}

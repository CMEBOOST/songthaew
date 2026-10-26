import { useCallback, useEffect, useRef, useState } from 'react'
import { useTransitData } from '../hooks/useTransitData'
import { useLogout } from '../hooks/useLogout'
import { SimplePage } from '../components/SimplePage'
import { ReportsPanel } from '../components/ReportsPanel'
import { VisitsPanel } from '../components/VisitsPanel'
import { loadSession } from '../lib/session'
import { closeReport, fetchReports, ReportError, type Report } from '../lib/reports'

const EXPIRED = 'เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่'

export default function AdminPage() {
  const { routes, vehicles, error } = useTransitData()
  const logout = useLogout()
  const [tab, setTab] = useState<'vehicles' | 'reports' | 'visits'>('vehicles')
  const [reports, setReports] = useState<Report[]>([])
  const [reportError, setReportError] = useState('')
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

  const handleVisitsUnauthorized = useCallback(() => { if (mounted.current) logout(EXPIRED) }, [logout])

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

  return <SimplePage title="หลังบ้านระบบขนส่ง" subtitle="ตรวจสอบสายรถและสถานะรถจาก Backend"><section className="admin-stats stats-row"><div><strong>{routes.length}</strong><span>สายรถ</span></div><div><strong>{vehicles.length}</strong><span>รถทั้งหมด</span></div><div><strong>{vehicles.filter(vehicle => vehicle.status === 'running').length}</strong><span>กำลังวิ่ง</span></div><div className={newCount > 0 ? 'admin-stat-alert' : undefined}><strong>{newCount}</strong><span>เรื่องใหม่รอตรวจ</span></div></section><section className="admin-panel panel"><div className="tabs admin-tabs" role="tablist"><button type="button" role="tab" aria-selected={tab === 'vehicles'} className={`tab${tab === 'vehicles' ? ' active' : ''}`} onClick={() => setTab('vehicles')}>สถานะรถ</button><button type="button" role="tab" aria-selected={tab === 'reports'} className={`tab${tab === 'reports' ? ' active' : ''}`} onClick={() => setTab('reports')}>เรื่องที่ผู้ใช้แจ้ง{newCount > 0 && <span className="admin-tab-count">{newCount}</span>}</button><button type="button" role="tab" aria-selected={tab === 'visits'} className={`tab${tab === 'visits' ? ' active' : ''}`} onClick={() => setTab('visits')}>ผู้เข้าชม</button></div>{tab === 'vehicles' ? <><div className="panel-heading"><div><p className="eyebrow">LIVE MONITOR</p><h2>สถานะรถ</h2></div><span className={`status-badge ${error ? 'status-error' : 'status-running'}`}>{error ? 'ขัดข้อง' : 'เชื่อมต่อแล้ว'}</span></div>{error && <p className="error">{error}</p>}<div className="vehicle-list">{vehicles.map(vehicle => { const state = vehicle.connection_state || 'demo'; const label = state === 'online' ? 'ออนไลน์' : state === 'stale' ? 'สัญญาณล่าสุด' : state === 'stopped' ? 'หยุดเดินรถ' : vehicle.status === 'offline' ? 'ออฟไลน์' : 'จำลอง'; return <div className="vehicle-row" key={vehicle.id}><div><b>{vehicle.id}</b><small>{routes.find(route => route.id === vehicle.route_id)?.name || 'ไม่ทราบสาย'}</small></div><span className={`status-badge status-${state}`}>{label}</span><span className="direction-label">{vehicle.direction === 'outbound' ? 'ขาไป' : 'ขากลับ'}</span></div> })}</div></> : tab === 'visits' ? <VisitsPanel token={loadSession()?.token ?? ''} onUnauthorized={handleVisitsUnauthorized} /> : <>{reportError && <p className="error">{reportError}</p>}<ReportsPanel reports={reports} routes={routes} onClose={handleClose} /></>}</section></SimplePage>
}

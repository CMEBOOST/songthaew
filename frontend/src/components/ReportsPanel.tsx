import { useEffect, useState } from 'react'
import type { RouteData } from '../types'
import { loadSession } from '../lib/session'
import { fetchReportImage, type Report } from '../lib/reports'

type Filter = 'new' | 'closed' | 'all'

function formatTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleString('th-TH', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
}

function Thumb({ reportId, index, onUrl }: { reportId: string; index: number; onUrl?: (url: string | null) => void }) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    let cancelled = false
    let created: string | null = null
    const token = loadSession()?.token
    if (!token) return
    fetchReportImage(token, reportId, index).then(next => {
      if (cancelled) { URL.revokeObjectURL(next); return }
      created = next
      setUrl(next)
      onUrl?.(next)
    }).catch(() => {})
    return () => {
      cancelled = true
      if (created) URL.revokeObjectURL(created)
      onUrl?.(null)
    }
  }, [reportId, index, onUrl])
  return <button type="button" className="rp-thumb-btn" aria-label={`ดูรูปที่ ${index + 1} เต็มขนาด`} disabled={!url} onClick={() => { if (url) window.open(url, '_blank', 'noopener') }}>{url ? <img className="rp-thumb" src={url} alt="" /> : <span className="rp-thumb rp-thumb-empty" aria-hidden="true" />}</button>
}

function ReportCard({ report, routes, onClose }: { report: Report; routes: RouteData[]; onClose: (id: string) => void | Promise<void> }) {
  const [firstUrl, setFirstUrl] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const route = report.route_id ? routes.find(item => item.id === report.route_id) : undefined
  const isNew = report.status === 'new'
  const handleClose = async () => { setBusy(true); try { await onClose(report.id) } finally { setBusy(false) } }
  return <article className="rp-card">
    <div className="rp-head">
      <span className={`status-badge ${isNew ? 'status-stopped' : 'status-online'}`}>{isNew ? 'ใหม่' : 'ปิดแล้ว'}</span>
      <time dateTime={report.created_at}>{formatTime(report.created_at)}</time>
    </div>
    <div className="rp-meta">
      <span className="rp-route"><i className="rp-dot" style={{ background: route?.color || '#c3cbd9' }} />{route ? route.name : 'ไม่ระบุสาย'}</span>
      <span className="rp-device">{report.device}</span>
    </div>
    <p className="rp-message">{report.message}</p>
    {report.images.length > 0 && <div className="rp-thumbs">{report.images.map(image => <Thumb key={image.index} reportId={report.id} index={image.index} onUrl={image.index === report.images[0].index ? setFirstUrl : undefined} />)}</div>}
    <div className="rp-actions">
      {report.images.length > 0 && <button type="button" className="secondary" disabled={!firstUrl} onClick={() => { if (firstUrl) window.open(firstUrl, '_blank', 'noopener') }}>ดูรูปเต็ม</button>}
      {isNew && <button type="button" className="primary-action" disabled={busy} onClick={handleClose}>ปิดเรื่อง</button>}
    </div>
  </article>
}

export function ReportsPanel({ reports, routes, onClose }: { reports: Report[]; routes: RouteData[]; onClose: (id: string) => void | Promise<void> }) {
  const [filter, setFilter] = useState<Filter>('new')
  const counts = { new: reports.filter(r => r.status === 'new').length, closed: reports.filter(r => r.status === 'closed').length, all: reports.length }
  const visible = (filter === 'all' ? reports : reports.filter(r => r.status === filter)).slice().sort((a, b) => b.created_at.localeCompare(a.created_at))
  const pills: [Filter, string][] = [['new', 'ใหม่'], ['closed', 'ปิดแล้ว'], ['all', 'ทั้งหมด']]
  return <div className="rp-panel">
    <div className="rp-filters" role="group" aria-label="กรองเรื่องที่แจ้ง">{pills.map(([key, label]) => <button type="button" key={key} className={`rp-pill${filter === key ? ' active' : ''}`} aria-pressed={filter === key} onClick={() => setFilter(key)}>{label} {counts[key]}</button>)}</div>
    {visible.length === 0 ? <p className="muted rp-empty">ยังไม่มีเรื่องที่ผู้ใช้แจ้ง</p> : <div className="rp-list">{visible.map(report => <ReportCard key={report.id} report={report} routes={routes} onClose={onClose} />)}</div>}
  </div>
}

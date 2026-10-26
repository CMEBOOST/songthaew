import { useEffect, useState } from 'react'
import { loadSession } from '../lib/session'
import { barHeights, fetchVisitSummary, VisitError, type VisitSummary } from '../lib/adminVisits'

const LOAD_ERROR = 'โหลดข้อมูลผู้เข้าชมไม่สำเร็จ'

function formatDay(day: string): string {
  const date = new Date(`${day}T00:00:00`)
  if (Number.isNaN(date.getTime())) return day
  return date.toLocaleDateString('th-TH', { day: 'numeric', month: 'short' })
}

export function VisitsPanel({ token, onUnauthorized }: { token: string; onUnauthorized: () => void }) {
  const [summary, setSummary] = useState<VisitSummary | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let cancelled = false
    const load = () => {
      fetchVisitSummary(loadSession()?.token ?? token).then(next => {
        if (cancelled) return
        setSummary(next)
        setError('')
      }).catch(err => {
        if (cancelled) return
        if (err instanceof VisitError && err.status === 401) { onUnauthorized(); return }
        setError(err instanceof VisitError ? err.message : LOAD_ERROR)
      })
    }
    load()
    const timer = window.setInterval(load, 60000)
    return () => { cancelled = true; window.clearInterval(timer) }
  }, [token, onUnauthorized])

  if (!summary) return <div className="vp-panel">{error ? <p className="error">{error}</p> : <p className="muted vp-empty">กำลังโหลด...</p>}</div>
  const cards: [string, VisitSummary['today']][] = [['วันนี้', summary.today], ['7 วันล่าสุด', summary.last7], ['30 วันล่าสุด', summary.last30]]
  const heights = barHeights(summary.daily)
  const empty = summary.last30.visits === 0 && summary.daily.every(day => day.visits === 0)
  return <div className="vp-panel">
    {error && <p className="error">{error}</p>}
    <div className="vp-cards">{cards.map(([label, count]) => <div className="vp-card" key={label}><span className="vp-label">{label}</span><strong>{count.visitors} คน</strong><small>เข้าชม {count.visits} ครั้ง</small></div>)}</div>
    <div className="vp-chart-box">
      <h3 className="vp-title">ผู้เข้าชมต่อวัน (14 วันล่าสุด)</h3>
      {empty ? <p className="muted vp-empty">ยังไม่มีผู้เข้าชม</p> : <div className="vp-chart">{summary.daily.map((day, index) => <div className="vp-col" key={day.day} title={`${formatDay(day.day)} · ${day.visitors} คน · เข้าชม ${day.visits} ครั้ง`}><div className="vp-bar-track"><div className="vp-bar" style={{ height: `${heights[index]}%` }} /></div><span className="vp-day">{day.day.slice(8)}</span></div>)}</div>}
    </div>
    <p className="muted vp-note">ตัวเลขเป็นค่าประมาณ (นับจากเบราว์เซอร์ ไม่ใช่จำนวนคนจริง)</p>
  </div>
}

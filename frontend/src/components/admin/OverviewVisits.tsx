import { useState } from 'react'
import { barHeights, type VisitSummary } from '../../lib/adminVisits'
import { rangeTotal, sliceDays, visitSummaryText } from '../../lib/adminOverview'

type Props = { summary: VisitSummary | null; error: string }

export function OverviewVisits({ summary, error }: Props) {
  const [range, setRange] = useState<7 | 14>(14)
  let body
  if (!summary) {
    body = error ? <p className="error ad-error">{error}</p> : <p className="ad-empty">กำลังโหลด...</p>
  } else {
    const days = sliceDays(summary.daily, range)
    const heights = barHeights(days)
    const empty = summary.last30.visits === 0 && summary.daily.every(day => day.visits === 0)
    body = <>
      {error && <p className="error ad-error">{error}</p>}
      <p className="ad-visit-today"><strong>{summary.today.visitors}</strong> <span>คนวันนี้</span></p>
      <p className="ad-caption">รวม {range} วัน: {rangeTotal(days)} คน (ผลรวมรายวัน)</p>
      <div className="ad-pills" role="group" aria-label="ช่วงเวลา">
        {([7, 14] as const).map(value => <button key={value} type="button" className={`ad-filter ad-range${range === value ? ' active' : ''}`} aria-pressed={range === value} onClick={() => setRange(value)}>{value} วัน</button>)}
      </div>
      {empty ? <p className="ad-empty">ยังไม่มีผู้เข้าชม</p> : <>
        <div className="ad-chart" aria-hidden="true">{days.map((day, index) => <div className="ad-chart-col" key={day.day} title={`${day.day} · ${day.visitors} คน`}><div className="ad-chart-track"><div className={`ad-chart-bar${index === days.length - 1 ? ' last' : ''}`} style={{ height: `${heights[index]}%` }} /></div><span className="ad-chart-day">{day.day.slice(8)}</span></div>)}</div>
        <p className="ad-sr-only">{visitSummaryText(days)}</p>
      </>}
      <p className="ad-caption">ตัวเลขเป็นค่าประมาณ (นับจากเบราว์เซอร์ ไม่ใช่จำนวนคนจริง)</p>
    </>
  }
  return <div className="ad-visits"><h3 className="ad-subtitle">ผู้เข้าชม</h3>{body}</div>
}

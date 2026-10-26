import { API } from './api'

const LOAD_ERROR = 'โหลดข้อมูลผู้เข้าชมไม่สำเร็จ'

export type VisitCount = { visitors: number; visits: number }
export type VisitDay = VisitCount & { day: string }
export type VisitSummary = { today: VisitCount; last7: VisitCount; last30: VisitCount; daily: VisitDay[] }

// status = HTTP status code, or 0 when the network request failed.
export class VisitError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.name = 'VisitError'
    this.status = status
  }
}

export async function fetchVisitSummary(token: string): Promise<VisitSummary> {
  let response: Response
  try {
    response = await fetch(`${API}/api/admin/visits`, { headers: { Authorization: `Bearer ${token}` } })
  } catch {
    throw new VisitError(LOAD_ERROR, 0)
  }
  if (!response.ok) {
    let detail: unknown
    try {
      detail = (await response.json())?.detail
    } catch {
      detail = undefined
    }
    throw new VisitError(typeof detail === 'string' && detail ? detail : LOAD_ERROR, response.status)
  }
  try {
    return await response.json() as VisitSummary
  } catch {
    throw new VisitError(LOAD_ERROR, response.status)
  }
}

// Percent 0-100 relative to the largest value; any positive value is at least 4 so it stays visible.
export function barHeights(daily: { visitors: number }[]): number[] {
  const max = Math.max(0, ...daily.map(d => d.visitors))
  if (max === 0) return daily.map(() => 0)
  return daily.map(d => d.visitors > 0 ? Math.max(4, (d.visitors / max) * 100) : 0)
}

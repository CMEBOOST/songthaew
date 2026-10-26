import { API } from './api'

const GENERIC_ERROR = 'ส่งเรื่องไม่สำเร็จ กรุณาลองใหม่'

// status = HTTP status code, or 0 when the network request failed.
export class ReportError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.name = 'ReportError'
    this.status = status
  }
}

export type ReportInput = { message: string; images: File[]; routeId: string | null; page: string }

export async function submitReport(input: ReportInput): Promise<void> {
  const body = new FormData()
  body.append('message', input.message)
  if (input.routeId) body.append('route_id', input.routeId)
  body.append('page', input.page)
  input.images.forEach(image => body.append('images', image))
  let response: Response
  try {
    response = await fetch(`${API}/api/reports`, { method: 'POST', body })
  } catch {
    throw new ReportError(GENERIC_ERROR, 0)
  }
  if (response.ok) return
  throw await readError(response, GENERIC_ERROR)
}

async function readError(response: Response, fallback: string): Promise<ReportError> {
  let detail: unknown
  try {
    detail = (await response.json())?.detail
  } catch {
    detail = undefined
  }
  return new ReportError(typeof detail === 'string' && detail ? detail : fallback, response.status)
}

export type Report = { id: string; created_at: string; message: string; status: 'new' | 'closed'; closed_at: string | null; route_id: string | null; page: string | null; device: string; images: { index: number }[] }

const LOAD_ERROR = 'โหลดข้อมูลไม่สำเร็จ กรุณาลองใหม่'

async function adminRequest(token: string, path: string, init: RequestInit = {}): Promise<Response> {
  let response: Response
  try {
    response = await fetch(`${API}${path}`, { ...init, headers: { Authorization: `Bearer ${token}` } })
  } catch {
    throw new ReportError(LOAD_ERROR, 0)
  }
  if (!response.ok) throw await readError(response, LOAD_ERROR)
  return response
}

export async function fetchReports(token: string, status: 'new' | 'closed' | 'all' = 'all'): Promise<Report[]> {
  const response = await adminRequest(token, `/api/reports?status=${status}`)
  try {
    return await response.json() as Report[]
  } catch {
    throw new ReportError(LOAD_ERROR, response.status)
  }
}

export async function closeReport(token: string, id: string): Promise<Report> {
  const response = await adminRequest(token, `/api/reports/${encodeURIComponent(id)}/close`, { method: 'POST' })
  try {
    return await response.json() as Report
  } catch {
    throw new ReportError(LOAD_ERROR, response.status)
  }
}

// Returns an object URL; the caller must revoke it with URL.revokeObjectURL.
export async function fetchReportImage(token: string, id: string, index: number): Promise<string> {
  const response = await adminRequest(token, `/api/reports/${encodeURIComponent(id)}/images/${index}`)
  try {
    return URL.createObjectURL(await response.blob())
  } catch {
    throw new ReportError(LOAD_ERROR, 0)
  }
}

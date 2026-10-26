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
  let detail: unknown
  try {
    detail = (await response.json())?.detail
  } catch {
    detail = undefined
  }
  throw new ReportError(typeof detail === 'string' && detail ? detail : GENERIC_ERROR, response.status)
}

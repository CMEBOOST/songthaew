import { API } from './api'

const LOAD_ERROR = 'โหลดข้อมูลไม่สำเร็จ'
const NETWORK_ERROR = 'เชื่อมต่อไม่สำเร็จ'
const DISABLED_POLL_MS = 30000

// status = HTTP status code, or 0 when the network request failed.
export class DriverVehicleError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.name = 'DriverVehicleError'
    this.status = status
  }
}

export type SelfVehicle = { id: string; route_id: string; direction: string; status: string; disabled: boolean }

export async function fetchSelfVehicle(token: string, vehicleId: string): Promise<SelfVehicle> {
  let response: Response
  try {
    response = await fetch(`${API}/api/vehicles/${encodeURIComponent(vehicleId)}/self`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    })
  } catch {
    throw new DriverVehicleError(NETWORK_ERROR, 0)
  }
  if (!response.ok) {
    let detail: unknown
    try {
      detail = (await response.json())?.detail
    } catch {
      detail = undefined
    }
    throw new DriverVehicleError(typeof detail === 'string' && detail ? detail : LOAD_ERROR, response.status)
  }
  try {
    return await response.json() as SelfVehicle
  } catch {
    throw new DriverVehicleError(LOAD_ERROR, response.status)
  }
}

export function isVehicleDisabledResponse(status: number, body: unknown): boolean {
  return status === 409 && typeof body === 'object' && body !== null && (body as { code?: unknown }).code === 'vehicle_disabled'
}

// null = do not poll; otherwise the delay in ms until the next check.
export function nextDisabledPollDelay(disabled: boolean, hidden: boolean): number | null {
  return disabled && !hidden ? DISABLED_POLL_MS : null
}

export type DriverOutcome = 'ok' | 'vehicle_disabled' | 'unauthorized' | 'error'
export type DriverAction = 'continue' | 'show_disabled' | 'end_session' | 'keep'

// What the driver page does for the result of a server call (location, status or self check).
export function nextDriverAction(outcome: DriverOutcome): DriverAction {
  if (outcome === 'ok') return 'continue'
  if (outcome === 'vehicle_disabled') return 'show_disabled'
  if (outcome === 'unauthorized') return 'end_session'
  return 'keep'
}

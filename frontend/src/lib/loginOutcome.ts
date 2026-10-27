import { API } from './api'

export type LoginResult = { access_token: string; driver_id: string; vehicle_id: string | null; role: string; expires_in: number }
export type LoginOutcome =
  | { kind: 'ok'; result: LoginResult }
  | { kind: 'pending' }
  | { kind: 'suspended'; message: string }
  | { kind: 'invalid' }
  | { kind: 'limited'; message: string }
  | { kind: 'error' }

async function readBody(response: Response): Promise<Record<string, unknown> | null> {
  try {
    const value: unknown = await response.json()
    return value && typeof value === 'object' ? value as Record<string, unknown> : null
  } catch { return null }
}

export async function attemptLogin(username: string, pin: string): Promise<LoginOutcome> {
  try {
    const response = await fetch(`${API}/api/auth/driver`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, pin }) })
    if (response.status === 401) return { kind: 'invalid' }
    const body = await readBody(response)
    if (response.status === 429) return { kind: 'limited', message: typeof body?.detail === 'string' && body.detail ? body.detail : 'ลองใหม่อีกครั้งภายหลัง' }
    if (response.status === 403) {
      if (body?.code === 'account_pending') return { kind: 'pending' }
      if (body?.code === 'account_suspended') return { kind: 'suspended', message: typeof body.detail === 'string' && body.detail ? body.detail : 'บัญชีถูกระงับ' }
      return { kind: 'error' }
    }
    if (response.ok && body && typeof body.access_token === 'string' && body.access_token !== '' && typeof body.role === 'string' && typeof body.expires_in === 'number' && Number.isFinite(body.expires_in) && body.expires_in > 0) return { kind: 'ok', result: body as unknown as LoginResult }
    return { kind: 'error' }
  } catch {
    return { kind: 'error' }
  }
}

export function nextAfterPoll(outcome: LoginOutcome): 'stay' | 'enter' | 'leave' {
  if (outcome.kind === 'ok') return 'enter'
  if (outcome.kind === 'invalid' || outcome.kind === 'suspended') return 'leave'
  return 'stay'
}

export function canCheckNow(lastCheckAt: number | null, now: number, minGapMs = 5000): boolean {
  return lastCheckAt === null || now < lastCheckAt || now - lastCheckAt >= minGapMs
}

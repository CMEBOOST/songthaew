export type Role = 'driver' | 'admin'
export type Session = { token: string; role: Role; driverId: string; vehicleId: string | null; expiresAt: number }

const KEY = 'songthaew.session'

export function clearSession(): void {
  try { localStorage.removeItem(KEY) } catch { /* storage unavailable */ }
}

export function saveSession(session: Session): void {
  try { localStorage.setItem(KEY, JSON.stringify(session)) } catch { /* storage unavailable */ }
}

export function loadSession(): Session | null {
  let raw: string | null = null
  try { raw = localStorage.getItem(KEY) } catch { return null }
  if (raw === null) return null
  try {
    const value: unknown = JSON.parse(raw)
    if (value && typeof value === 'object') {
      const s = value as Record<string, unknown>
      const valid = typeof s.token === 'string' && s.token !== '' && (s.role === 'driver' || s.role === 'admin') && typeof s.driverId === 'string' && (s.vehicleId === null || typeof s.vehicleId === 'string') && typeof s.expiresAt === 'number' && s.expiresAt > Date.now()
      if (valid) return s as unknown as Session
    }
  } catch { /* corrupt value */ }
  clearSession()
  return null
}

export function homePath(role: Role): '/driver' | '/admin' {
  return role === 'admin' ? '/admin' : '/driver'
}

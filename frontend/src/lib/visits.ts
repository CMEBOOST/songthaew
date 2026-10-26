import { API } from './api'
import { loadSession } from './session'

export const VISIT_GAP_MS = 30 * 60 * 1000

const VISITOR_KEY = 'songthaew.visitor'
const VISIT_AT_KEY = 'songthaew.visit_at'
const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function shouldCountVisit(input: { hasSession: boolean; lastVisitAt: number | null; now: number }): boolean {
  if (input.hasSession) return false
  if (input.lastVisitAt === null) return true
  return input.now - input.lastVisitAt >= VISIT_GAP_MS || input.lastVisitAt > input.now
}

function newUuid(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

export function getVisitorId(): string | null {
  try {
    const stored = localStorage.getItem(VISITOR_KEY)
    if (stored !== null && UUID_SHAPE.test(stored)) return stored
    const created = newUuid()
    localStorage.setItem(VISITOR_KEY, created)
    return created
  } catch {
    return null
  }
}

function readLastVisit(): number | null {
  try {
    const raw = localStorage.getItem(VISIT_AT_KEY)
    if (raw === null) return null
    const value = Number(raw)
    return Number.isFinite(value) ? value : null
  } catch {
    return null
  }
}

let sending = false

// Never throws: counting visitors must not affect the page.
export async function reportVisit(now: number = Date.now()): Promise<void> {
  if (sending) return
  sending = true
  try {
    if (!shouldCountVisit({ hasSession: loadSession() !== null, lastVisitAt: readLastVisit(), now })) return
    const visitorId = getVisitorId()
    if (visitorId === null) return
    const response = await fetch(`${API}/api/visits`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ visitor_id: visitorId }),
    })
    if (response.ok) localStorage.setItem(VISIT_AT_KEY, String(now))
  } catch {
    // counting failed; the page carries on
  } finally {
    sending = false
  }
}

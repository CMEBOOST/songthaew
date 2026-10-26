import type { PermissionStateName } from './locationFailure'

const KEY = 'songthaew.trip'
// A remembered trip is dropped after the token lifetime, so an old device does not start sending by itself days later.
export const TRIP_MEMORY_MAX_AGE_MS = 12 * 60 * 60 * 1000

/** Remember that this vehicle's driver pressed start, so a page the phone reloaded can pick the trip up again. */
export function saveActiveTrip(vehicleId: string, now: number = Date.now()): void {
  try { localStorage.setItem(KEY, JSON.stringify({ vehicleId, savedAt: now })) } catch { /* storage unavailable */ }
}

export function clearActiveTrip(): void {
  try { localStorage.removeItem(KEY) } catch { /* storage unavailable */ }
}

export function loadActiveTrip(vehicleId: string, now: number = Date.now()): boolean {
  let raw: string | null = null
  try { raw = localStorage.getItem(KEY) } catch { return false }
  if (!raw) return false
  try {
    const value: unknown = JSON.parse(raw)
    if (!value || typeof value !== 'object') return false
    const saved = value as Record<string, unknown>
    if (saved.vehicleId !== vehicleId || typeof saved.savedAt !== 'number') return false
    const age = now - saved.savedAt
    return age >= 0 && age <= TRIP_MEMORY_MAX_AGE_MS
  } catch {
    return false
  }
}

export type ResumeDecision = 'resume' | 'ask' | 'none'

/**
 * Starting to read GPS without a tap is only safe when the browser will not show a prompt, so it resumes by itself
 * only if location is already allowed; otherwise the driver is asked to tap start (which can show the prompt).
 */
export function decideResume(input: { remembered: boolean; permission: PermissionStateName }): ResumeDecision {
  if (!input.remembered) return 'none'
  if (input.permission === 'granted') return 'resume'
  return input.permission === 'denied' ? 'none' : 'ask'
}

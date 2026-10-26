const KEY = 'songthaew.driverlog'
export const DRIVER_LOG_MAX_ENTRIES = 30
const MAX_TEXT = 160

export type DriverLogEntry = { at: number; text: string }

/** Short event history for the driver page, kept across reloads so a phone that reloads the page can still be diagnosed. */
export function readDriverLog(): DriverLogEntry[] {
  let raw: string | null = null
  try { raw = localStorage.getItem(KEY) } catch { return [] }
  if (!raw) return []
  try {
    const value: unknown = JSON.parse(raw)
    if (!Array.isArray(value)) return []
    return value.flatMap(item => {
      if (!item || typeof item !== 'object') return []
      const entry = item as Record<string, unknown>
      return typeof entry.at === 'number' && typeof entry.text === 'string' ? [{ at: entry.at, text: entry.text }] : []
    })
  } catch {
    return []
  }
}

export function appendDriverLog(text: string, now: number = Date.now()): void {
  const entries = [...readDriverLog(), { at: now, text: text.slice(0, MAX_TEXT) }].slice(-DRIVER_LOG_MAX_ENTRIES)
  try { localStorage.setItem(KEY, JSON.stringify(entries)) } catch { /* storage unavailable */ }
}

export function clearDriverLog(): void {
  try { localStorage.removeItem(KEY) } catch { /* storage unavailable */ }
}

const two = (n: number) => String(n).padStart(2, '0')

/** Lines "HH:MM:SS text", newest first. */
export function formatDriverLog(entries: DriverLogEntry[]): string[] {
  return [...entries].reverse().map(entry => {
    const time = new Date(entry.at)
    return `${two(time.getHours())}:${two(time.getMinutes())}:${two(time.getSeconds())} ${entry.text}`
  })
}

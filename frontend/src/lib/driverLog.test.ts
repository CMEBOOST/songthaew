import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DRIVER_LOG_MAX_ENTRIES, appendDriverLog, clearDriverLog, formatDriverLog, readDriverLog } from './driverLog'

function fakeStorage() {
  const data = new Map<string, string>()
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value) },
    removeItem: (key: string) => { data.delete(key) },
  }
}

beforeEach(() => { vi.stubGlobal('localStorage', fakeStorage()) })
afterEach(() => { vi.unstubAllGlobals() })

describe('driver log', () => {
  it('keeps entries in order with their times', () => {
    appendDriverLog('เปิดหน้า', 1000)
    appendDriverLog('กดเริ่ม', 2000)
    expect(readDriverLog()).toEqual([{ at: 1000, text: 'เปิดหน้า' }, { at: 2000, text: 'กดเริ่ม' }])
  })

  it('keeps only the newest entries', () => {
    for (let i = 0; i < DRIVER_LOG_MAX_ENTRIES + 5; i++) appendDriverLog(`e${i}`, i)
    const entries = readDriverLog()
    expect(entries).toHaveLength(DRIVER_LOG_MAX_ENTRIES)
    expect(entries[0].text).toBe('e5')
    expect(entries.at(-1)?.text).toBe(`e${DRIVER_LOG_MAX_ENTRIES + 4}`)
  })

  it('can be cleared', () => {
    appendDriverLog('x', 1)
    clearDriverLog()
    expect(readDriverLog()).toEqual([])
  })

  it('shortens very long text', () => {
    appendDriverLog('ก'.repeat(500), 1)
    expect(readDriverLog()[0].text.length).toBeLessThanOrEqual(160)
  })

  it('ignores corrupt stored data', () => {
    localStorage.setItem('songthaew.driverlog', 'not json')
    expect(readDriverLog()).toEqual([])
    localStorage.setItem('songthaew.driverlog', '[{"at":"x","text":1},{"at":5,"text":"ok"},null]')
    expect(readDriverLog()).toEqual([{ at: 5, text: 'ok' }])
    appendDriverLog('new', 9)
    expect(readDriverLog().map(entry => entry.text)).toEqual(['ok', 'new'])
  })

  it('never throws when storage is blocked', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => { throw new Error('blocked') },
      setItem: () => { throw new Error('blocked') },
      removeItem: () => { throw new Error('blocked') },
    })
    expect(() => appendDriverLog('x', 1)).not.toThrow()
    expect(() => clearDriverLog()).not.toThrow()
    expect(readDriverLog()).toEqual([])
  })
})

describe('formatDriverLog', () => {
  it('prints newest first as HH:MM:SS plus text', () => {
    const at = (h: number, m: number, s: number) => new Date(2026, 9, 26, h, m, s).getTime()
    const lines = formatDriverLog([{ at: at(19, 20, 5), text: 'a' }, { at: at(19, 21, 9), text: 'b' }])
    expect(lines).toEqual(['19:21:09 b', '19:20:05 a'])
  })
  it('is empty for no entries', () => expect(formatDriverLog([])).toEqual([]))
})

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TRIP_MEMORY_MAX_AGE_MS, clearActiveTrip, decideResume, loadActiveTrip, saveActiveTrip } from './tripMemory'

function fakeStorage() {
  const data = new Map<string, string>()
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value) },
    removeItem: (key: string) => { data.delete(key) },
    data,
  }
}

let storage: ReturnType<typeof fakeStorage>
beforeEach(() => { storage = fakeStorage(); vi.stubGlobal('localStorage', storage) })
afterEach(() => { vi.unstubAllGlobals() })

describe('trip memory', () => {
  it('remembers that this vehicle was running', () => {
    saveActiveTrip('M-01', 1000)
    expect(loadActiveTrip('M-01', 2000)).toBe(true)
  })

  it('does not apply to another vehicle', () => {
    saveActiveTrip('M-01', 1000)
    expect(loadActiveTrip('M-02', 2000)).toBe(false)
  })

  it('forgets after the token lifetime', () => {
    saveActiveTrip('M-01', 1000)
    expect(loadActiveTrip('M-01', 1000 + TRIP_MEMORY_MAX_AGE_MS)).toBe(true)
    expect(loadActiveTrip('M-01', 1000 + TRIP_MEMORY_MAX_AGE_MS + 1)).toBe(false)
  })

  it('is cleared explicitly', () => {
    saveActiveTrip('M-01', 1000)
    clearActiveTrip()
    expect(loadActiveTrip('M-01', 2000)).toBe(false)
    expect(storage.data.size).toBe(0)
  })

  it('treats corrupt or foreign values as nothing remembered', () => {
    for (const bad of ['', 'not json', '42', 'null', '{"vehicleId":1}', '{"vehicleId":"M-01"}', '{"vehicleId":"M-01","savedAt":"x"}']) {
      storage.setItem('songthaew.trip', bad)
      expect(loadActiveTrip('M-01', 2000)).toBe(false)
    }
  })

  it('never throws when storage is unavailable', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => { throw new Error('blocked') },
      setItem: () => { throw new Error('blocked') },
      removeItem: () => { throw new Error('blocked') },
    })
    expect(() => saveActiveTrip('M-01', 1)).not.toThrow()
    expect(() => clearActiveTrip()).not.toThrow()
    expect(loadActiveTrip('M-01', 2)).toBe(false)
  })

  it('ignores a saved time in the future', () => {
    saveActiveTrip('M-01', 5000)
    expect(loadActiveTrip('M-01', 1000)).toBe(false)
  })
})

describe('decideResume', () => {
  it('resumes by itself only when it was running and location is already allowed', () => {
    expect(decideResume({ remembered: true, permission: 'granted' })).toBe('resume')
  })
  it('asks the driver to tap start when the browser would have to ask again', () => {
    expect(decideResume({ remembered: true, permission: 'prompt' })).toBe('ask')
    expect(decideResume({ remembered: true, permission: 'unknown' })).toBe('ask')
  })
  it('does nothing when location is blocked, the failure message explains it on the next start', () => {
    expect(decideResume({ remembered: true, permission: 'denied' })).toBe('none')
  })
  it('does nothing when no trip was running', () => {
    for (const permission of ['granted', 'prompt', 'denied', 'unknown'] as const) {
      expect(decideResume({ remembered: false, permission })).toBe('none')
    }
  })
})

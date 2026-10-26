import { afterEach, describe, expect, it, vi } from 'vitest'
import { explainLocationFailure, inAppBrowserName, readPermissionState } from './locationFailure'
import type { LocationFailureInput } from './locationFailure'

const CHROME = 'Mozilla/5.0 (Linux; Android 14; SM-A546E) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36'
const SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'
const LINE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari Line/14.5.0'
const FACEBOOK = 'Mozilla/5.0 (Linux; Android 14; SM-A546E) AppleWebKit/537.36 Chrome/130.0.0.0 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/470.0.0.0;]'

function input(overrides: Partial<LocationFailureInput> = {}): LocationFailureInput {
  return { code: 1, secureContext: true, permission: 'prompt', userAgent: CHROME, ...overrides }
}

afterEach(() => { vi.unstubAllGlobals() })

describe('inAppBrowserName', () => {
  it('recognises the in-app browsers that block location', () => {
    expect(inAppBrowserName(LINE)).toBe('LINE')
    expect(inAppBrowserName(FACEBOOK)).toBe('Facebook')
    expect(inAppBrowserName('... Instagram 300.0 ...')).toBe('Instagram')
    expect(inAppBrowserName('... MicroMessenger/8.0 ...')).toBe('WeChat')
  })
  it('does not flag normal browsers', () => {
    expect(inAppBrowserName(CHROME)).toBeNull()
    expect(inAppBrowserName(SAFARI)).toBeNull()
    expect(inAppBrowserName('')).toBeNull()
  })
})

describe('explainLocationFailure', () => {
  it('blames a page that is not https first', () => {
    const result = explainLocationFailure(input({ secureContext: false, permission: 'denied', userAgent: LINE }))
    expect(result.message).toContain('https://')
  })

  it('tells the user to leave an in-app browser', () => {
    const result = explainLocationFailure(input({ userAgent: LINE }))
    expect(result.message).toContain('LINE')
    expect(result.message).toContain('Chrome')
    expect(result.message).toContain('Safari')
  })

  it('points to the site setting when the browser has blocked location', () => {
    const result = explainLocationFailure(input({ permission: 'denied' }))
    expect(result.message).toContain('บล็อก')
    expect(result.message).toContain('ตั้งค่า')
  })

  it('covers the case where the browser never asked', () => {
    const result = explainLocationFailure(input({ permission: 'prompt' }))
    expect(result.message).toContain('ไม่ได้อนุญาต')
    expect(result.message).toContain('ตำแหน่งของโทรศัพท์')
  })

  it('handles a denial although the site permission looks granted (system level)', () => {
    const result = explainLocationFailure(input({ permission: 'granted' }))
    expect(result.message).toContain('ตำแหน่งของโทรศัพท์')
  })

  it('explains position unavailable and timeout separately from denial', () => {
    expect(explainLocationFailure(input({ code: 2 })).message).toContain('เปิดบริการตำแหน่ง')
    expect(explainLocationFailure(input({ code: 3 })).message).toContain('นานเกินไป')
    expect(explainLocationFailure(input({ code: 99 })).message).toContain('ไม่ทราบสาเหตุ')
  })

  it('always gives a technical line the user can read out', () => {
    expect(explainLocationFailure(input({ permission: 'denied' })).detail).toBe('https=ใช่ · สิทธิ์=denied · รหัส=1')
    expect(explainLocationFailure(input({ secureContext: false, permission: 'unknown', code: 2 })).detail).toBe('https=ไม่ · สิทธิ์=unknown · รหัส=2')
  })
})

describe('readPermissionState', () => {
  it('returns the browser answer', async () => {
    vi.stubGlobal('navigator', { permissions: { query: vi.fn().mockResolvedValue({ state: 'denied' }) } })
    expect(await readPermissionState()).toBe('denied')
  })
  it('is unknown when the Permissions API is missing', async () => {
    vi.stubGlobal('navigator', {})
    expect(await readPermissionState()).toBe('unknown')
  })
  it('is unknown when the query throws (older Safari)', async () => {
    vi.stubGlobal('navigator', { permissions: { query: vi.fn().mockRejectedValue(new TypeError('unsupported')) } })
    expect(await readPermissionState()).toBe('unknown')
  })
})

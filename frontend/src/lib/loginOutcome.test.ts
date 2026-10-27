import { afterEach, describe, expect, it, vi } from 'vitest'
import { attemptLogin, canCheckNow, nextAfterPoll, type LoginOutcome } from './loginOutcome'

const result = { access_token: 't', driver_id: 'd1', vehicle_id: 'v1', role: 'driver', expires_in: 60 }

function stubFetch(status: number, body: unknown, rawText?: string) {
  const fn = vi.fn(async () => ({
    status,
    ok: status >= 200 && status < 300,
    json: async () => { if (rawText !== undefined) throw new SyntaxError('bad json'); return body },
  }))
  vi.stubGlobal('fetch', fn)
  return fn
}

afterEach(() => { vi.unstubAllGlobals() })

describe('attemptLogin', () => {
  it('returns ok with the result on 200', async () => {
    const fn = stubFetch(200, result)
    expect(await attemptLogin('a', '1234')).toEqual({ kind: 'ok', result })
    const [url, init] = fn.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toContain('/api/auth/driver')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body as string)).toEqual({ username: 'a', pin: '1234' })
  })
  it('maps 403 account_pending to pending', async () => {
    stubFetch(403, { detail: 'x', code: 'account_pending' })
    expect(await attemptLogin('a', '1')).toEqual({ kind: 'pending' })
  })
  it('maps 403 account_suspended to suspended with the detail', async () => {
    stubFetch(403, { detail: 'บัญชีถูกระงับ: ผิดกฎ', code: 'account_suspended' })
    expect(await attemptLogin('a', '1')).toEqual({ kind: 'suspended', message: 'บัญชีถูกระงับ: ผิดกฎ' })
  })
  it('suspended without a usable detail still gives a message', async () => {
    stubFetch(403, { code: 'account_suspended' })
    const outcome = await attemptLogin('a', '1')
    expect(outcome.kind).toBe('suspended')
    expect((outcome as { message: string }).message).toBe('บัญชีถูกระงับ')
  })
  it('maps 403 without a code to error', async () => {
    stubFetch(403, { detail: 'forbidden' })
    expect(await attemptLogin('a', '1')).toEqual({ kind: 'error' })
  })
  it('maps 401 to invalid', async () => {
    stubFetch(401, { detail: 'no' })
    expect(await attemptLogin('a', '1')).toEqual({ kind: 'invalid' })
  })
  it('maps 429 to limited with the detail', async () => {
    stubFetch(429, { detail: 'ลองใหม่ภายหลัง' })
    expect(await attemptLogin('a', '1')).toEqual({ kind: 'limited', message: 'ลองใหม่ภายหลัง' })
  })
  it('429 with a malformed body still limited', async () => {
    stubFetch(429, null, 'oops')
    expect((await attemptLogin('a', '1')).kind).toBe('limited')
  })
  it('malformed JSON on 200 or 403 is error', async () => {
    stubFetch(200, null, 'oops')
    expect(await attemptLogin('a', '1')).toEqual({ kind: 'error' })
    stubFetch(403, null, 'oops')
    expect(await attemptLogin('a', '1')).toEqual({ kind: 'error' })
  })
  it('200 with a body missing a token is error', async () => {
    stubFetch(200, { role: 'driver' })
    expect(await attemptLogin('a', '1')).toEqual({ kind: 'error' })
  })
  it('200 with a bad expires_in or role is error', async () => {
    for (const bad of [{ expires_in: 0 }, { expires_in: -5 }, { expires_in: '60' }, { expires_in: Infinity }, { expires_in: null }, { role: 5 }, { role: undefined }]) {
      stubFetch(200, { ...result, ...bad })
      expect(await attemptLogin('a', '1')).toEqual({ kind: 'error' })
    }
  })
  it('maps other statuses to error', async () => {
    stubFetch(500, {})
    expect(await attemptLogin('a', '1')).toEqual({ kind: 'error' })
  })
  it('maps a rejected fetch to error', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('network') }))
    expect(await attemptLogin('a', '1')).toEqual({ kind: 'error' })
  })
})

describe('nextAfterPoll', () => {
  const cases: [LoginOutcome, 'stay' | 'enter' | 'leave'][] = [
    [{ kind: 'pending' }, 'stay'],
    [{ kind: 'limited', message: 'm' }, 'stay'],
    [{ kind: 'error' }, 'stay'],
    [{ kind: 'ok', result }, 'enter'],
    [{ kind: 'invalid' }, 'leave'],
    [{ kind: 'suspended', message: 'm' }, 'leave'],
  ]
  for (const [outcome, expected] of cases) {
    it(`${outcome.kind} -> ${expected}`, () => { expect(nextAfterPoll(outcome)).toBe(expected) })
  }
})

describe('canCheckNow', () => {
  it('allows the first check', () => { expect(canCheckNow(null, 1000)).toBe(true) })
  it('blocks inside the default 5 s gap', () => { expect(canCheckNow(1000, 5999)).toBe(false) })
  it('allows at and after the gap', () => {
    expect(canCheckNow(1000, 6000)).toBe(true)
    expect(canCheckNow(1000, 9000)).toBe(true)
  })
  it('honours a custom gap', () => { expect(canCheckNow(0, 100, 200)).toBe(false) })
  it('allows when the clock went backwards', () => { expect(canCheckNow(5000, 1000)).toBe(true) })
})

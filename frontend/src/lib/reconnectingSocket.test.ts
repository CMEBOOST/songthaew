import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RECONNECT_BASE_MS, RECONNECT_MAX_MS, openReconnectingSocket, reconnectDelay } from './reconnectingSocket'
import type { SocketLike } from './reconnectingSocket'

class FakeSocket implements SocketLike {
  static all: FakeSocket[] = []
  onopen: (() => void) | null = null
  onmessage: ((event: { data: string }) => void) | null = null
  onclose: (() => void) | null = null
  onerror: (() => void) | null = null
  closed = false
  url: string
  constructor(url: string) { this.url = url; FakeSocket.all.push(this) }
  close() { this.closed = true }
  // test helpers
  open() { this.onopen?.() }
  drop() { this.onclose?.() }
  say(data: string) { this.onmessage?.({ data }) }
}

const factory = (url: string) => new FakeSocket(url)

beforeEach(() => { FakeSocket.all = []; vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

function connect(extra: Partial<Parameters<typeof openReconnectingSocket>[0]> = {}) {
  const events: string[] = []
  const handle = openReconnectingSocket({
    url: 'ws://x/ws',
    createSocket: factory,
    random: () => 1,
    onMessage: data => events.push(`message:${data}`),
    onOpen: () => events.push('open'),
    onClose: () => events.push('close'),
    ...extra,
  })
  return { handle, events }
}

describe('reconnectDelay', () => {
  it('starts at the base delay and doubles', () => {
    expect([0, 1, 2, 3].map(attempt => reconnectDelay(attempt, () => 1))).toEqual([1000, 2000, 4000, 8000])
  })
  it('never exceeds the maximum', () => {
    expect(reconnectDelay(10, () => 1)).toBe(RECONNECT_MAX_MS)
    expect(reconnectDelay(1000, () => 1)).toBe(RECONNECT_MAX_MS)
  })
  it('jitters between half and the full delay', () => {
    expect(reconnectDelay(2, () => 0)).toBe(2000)
    expect(reconnectDelay(2, () => 1)).toBe(4000)
    expect(RECONNECT_BASE_MS).toBe(1000)
  })
})

describe('openReconnectingSocket', () => {
  it('connects immediately and forwards messages', () => {
    const { events } = connect()
    expect(FakeSocket.all).toHaveLength(1)
    expect(FakeSocket.all[0].url).toBe('ws://x/ws')
    FakeSocket.all[0].open()
    FakeSocket.all[0].say('hello')
    expect(events).toEqual(['open', 'message:hello'])
  })

  it('reports isOpen only while the socket is open', () => {
    const { handle } = connect()
    expect(handle.isOpen()).toBe(false)
    FakeSocket.all[0].open()
    expect(handle.isOpen()).toBe(true)
    FakeSocket.all[0].drop()
    expect(handle.isOpen()).toBe(false)
  })

  it('reconnects after the delay when the socket drops', () => {
    const { events } = connect()
    FakeSocket.all[0].open()
    FakeSocket.all[0].drop()
    expect(events).toEqual(['open', 'close'])
    vi.advanceTimersByTime(999)
    expect(FakeSocket.all).toHaveLength(1)
    vi.advanceTimersByTime(1)
    expect(FakeSocket.all).toHaveLength(2)
  })

  it('backs off while the server stays down', () => {
    connect()
    const delays: number[] = []
    for (let i = 0; i < 4; i++) {
      FakeSocket.all[i].drop() // never opened
      const before = FakeSocket.all.length
      let waited = 0
      while (FakeSocket.all.length === before) { vi.advanceTimersByTime(100); waited += 100 }
      delays.push(waited)
    }
    expect(delays).toEqual([1000, 2000, 4000, 8000])
  })

  it('goes back to the base delay after a successful connection', () => {
    connect()
    FakeSocket.all[0].drop()
    vi.advanceTimersByTime(1000)
    FakeSocket.all[1].drop()
    vi.advanceTimersByTime(2000)
    FakeSocket.all[2].open() // recovered
    FakeSocket.all[2].drop()
    vi.advanceTimersByTime(999)
    expect(FakeSocket.all).toHaveLength(3)
    vi.advanceTimersByTime(1)
    expect(FakeSocket.all).toHaveLength(4)
  })

  it('stops for good after close() and closes the socket', () => {
    const { handle, events } = connect()
    FakeSocket.all[0].open()
    handle.close()
    expect(FakeSocket.all[0].closed).toBe(true)
    FakeSocket.all[0].drop()
    vi.advanceTimersByTime(120000)
    expect(FakeSocket.all).toHaveLength(1)
    expect(events).toEqual(['open'])
  })

  it('close() cancels a reconnect that is already scheduled', () => {
    const { handle } = connect()
    FakeSocket.all[0].drop()
    handle.close()
    vi.advanceTimersByTime(120000)
    expect(FakeSocket.all).toHaveLength(1)
  })

  it('reconnectNow connects at once while waiting and does not double up', () => {
    const { handle } = connect()
    FakeSocket.all[0].drop()
    handle.reconnectNow()
    expect(FakeSocket.all).toHaveLength(2)
    vi.advanceTimersByTime(120000)
    expect(FakeSocket.all).toHaveLength(2)
  })

  it('reconnectNow does nothing while open or already connecting', () => {
    const { handle } = connect()
    handle.reconnectNow() // first socket is still connecting
    expect(FakeSocket.all).toHaveLength(1)
    FakeSocket.all[0].open()
    handle.reconnectNow()
    expect(FakeSocket.all).toHaveLength(1)
  })

  it('ignores events from a socket that was already replaced', () => {
    const { handle, events } = connect()
    FakeSocket.all[0].drop()
    handle.reconnectNow()
    FakeSocket.all[1].open()
    FakeSocket.all[0].drop() // late close from the old socket
    FakeSocket.all[0].say('stale')
    vi.advanceTimersByTime(120000)
    expect(FakeSocket.all).toHaveLength(2)
    expect(handle.isOpen()).toBe(true)
    expect(events).toEqual(['close', 'open'])
  })

  it('retries when creating the socket throws', () => {
    let failures = 2
    const create = (url: string) => {
      if (failures-- > 0) throw new Error('blocked')
      return new FakeSocket(url)
    }
    connect({ createSocket: create })
    expect(FakeSocket.all).toHaveLength(0)
    vi.advanceTimersByTime(1000)
    expect(FakeSocket.all).toHaveLength(0)
    vi.advanceTimersByTime(2000)
    expect(FakeSocket.all).toHaveLength(1)
  })
})

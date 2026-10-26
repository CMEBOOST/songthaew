import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createLatestSender } from './latestSender'

type Call = { value: string; signal: AbortSignal; resolve: (result: string) => void; reject: (error: Error) => void }

function setup(timeoutMs = 8000) {
  const calls: Call[] = []
  const results: string[] = []
  const errors: string[] = []
  const sender = createLatestSender<string, string>({
    timeoutMs,
    send: (value, signal) => new Promise<string>((resolve, reject) => { calls.push({ value, signal, resolve, reject }) }),
    onResult: (result, value) => results.push(`${value}=>${result}`),
    onError: error => errors.push(error instanceof Error ? error.message : String(error)),
  })
  return { sender, calls, results, errors }
}

const flush = () => vi.advanceTimersByTimeAsync(0)

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('createLatestSender', () => {
  it('sends the first value immediately', () => {
    const { sender, calls } = setup()
    sender.push('a')
    expect(calls.map(call => call.value)).toEqual(['a'])
  })

  it('reports the result together with the value it belongs to', async () => {
    const { sender, calls, results } = setup()
    sender.push('a')
    calls[0].resolve('ok')
    await flush()
    expect(results).toEqual(['a=>ok'])
  })

  it('never has two requests in flight and sends only the newest waiting value', async () => {
    const { sender, calls } = setup()
    sender.push('a')
    sender.push('b')
    sender.push('c')
    expect(calls.map(call => call.value)).toEqual(['a'])
    calls[0].resolve('ok')
    await flush()
    expect(calls.map(call => call.value)).toEqual(['a', 'c'])
    calls[1].resolve('ok')
    await flush()
    expect(calls).toHaveLength(2)
  })

  it('goes idle when nothing is waiting and starts again on the next push', async () => {
    const { sender, calls } = setup()
    sender.push('a')
    calls[0].resolve('ok')
    await flush()
    sender.push('b')
    expect(calls.map(call => call.value)).toEqual(['a', 'b'])
  })

  it('reports a failure and keeps working afterwards', async () => {
    const { sender, calls, errors, results } = setup()
    sender.push('a')
    calls[0].reject(new Error('offline'))
    await flush()
    expect(errors).toEqual(['offline'])
    sender.push('b')
    calls[1].resolve('ok')
    await flush()
    expect(results).toEqual(['b=>ok'])
  })

  it('does not retry on its own after a failure', async () => {
    const { sender, calls } = setup()
    sender.push('a')
    calls[0].reject(new Error('offline'))
    await vi.advanceTimersByTimeAsync(120000)
    expect(calls).toHaveLength(1)
  })

  it('gives up on a request that hangs, aborts it and moves on to the newest value', async () => {
    const { sender, calls, errors } = setup(8000)
    sender.push('a')
    sender.push('b')
    await vi.advanceTimersByTimeAsync(7999)
    expect(calls).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(calls[0].signal.aborted).toBe(true)
    expect(errors).toEqual(['timeout'])
    expect(calls.map(call => call.value)).toEqual(['a', 'b'])
  })

  it('ignores the late answer of a request that already timed out', async () => {
    const { sender, calls, results, errors } = setup(1000)
    sender.push('a')
    await vi.advanceTimersByTimeAsync(1000)
    calls[0].resolve('late')
    await flush()
    expect(results).toEqual([])
    expect(errors).toEqual(['timeout'])
  })

  it('cancel() drops the waiting value, aborts the request in flight and silences its answer', async () => {
    const { sender, calls, results, errors } = setup()
    sender.push('a')
    sender.push('b')
    sender.cancel()
    expect(calls[0].signal.aborted).toBe(true)
    calls[0].resolve('ok')
    await flush()
    expect(calls).toHaveLength(1)
    expect(results).toEqual([])
    expect(errors).toEqual([])
  })

  it('works again after cancel()', async () => {
    const { sender, calls, results } = setup()
    sender.push('a')
    sender.cancel()
    sender.push('b')
    expect(calls.map(call => call.value)).toEqual(['a', 'b'])
    calls[1].resolve('ok')
    await flush()
    expect(results).toEqual(['b=>ok'])
  })
})

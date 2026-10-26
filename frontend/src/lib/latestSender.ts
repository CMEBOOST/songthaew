type Options<T, R> = {
  send: (value: T, signal: AbortSignal) => Promise<R>
  onResult: (result: R, value: T) => void
  onError: (error: unknown) => void
  timeoutMs?: number
}

export type LatestSender<T> = {
  /** Send `value`; while a request is in flight only the newest value is kept for the next one. */
  push: (value: T) => void
  /** Drop the waiting value and abort the request in flight; its answer is ignored. */
  cancel: () => void
}

/**
 * Sends values one request at a time, always the newest first. On a bad connection requests would otherwise pile up and
 * arrive out of order, letting an old position overwrite a newer one. A request that hangs is given up after timeoutMs.
 * Failed values are not retried: the next push (a new GPS fix or the heartbeat) carries fresher data anyway.
 */
export function createLatestSender<T, R>(options: Options<T, R>): LatestSender<T> {
  const { send, onResult, onError, timeoutMs = 8000 } = options
  let generation = 0
  let running = false
  let hasPending = false
  let pending: T
  let controller: AbortController | null = null

  async function run(current: number) {
    while (current === generation && hasPending) {
      const value = pending
      hasPending = false
      const own = new AbortController()
      controller = own
      let timer: ReturnType<typeof setTimeout> | undefined
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => { own.abort(); reject(new Error('timeout')) }, timeoutMs)
      })
      try {
        const result = await Promise.race([send(value, own.signal), timeout])
        if (current !== generation) return
        onResult(result, value)
      } catch (error) {
        if (current !== generation) return
        onError(error)
      } finally {
        clearTimeout(timer)
      }
    }
    if (current === generation) { running = false; controller = null }
  }

  return {
    push(value) {
      pending = value
      hasPending = true
      if (!running) { running = true; void run(generation) }
    },
    cancel() {
      generation += 1
      hasPending = false
      running = false
      controller?.abort()
      controller = null
    },
  }
}

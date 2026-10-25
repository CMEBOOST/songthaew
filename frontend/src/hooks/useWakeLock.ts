import { useEffect, useState } from 'react'

// Keeps the screen on while `active` is true. Returns whether a lock is currently held.
// The browser drops the lock whenever the page is hidden, so it is requested again on return.
export function useWakeLock(active: boolean): boolean {
  const [held, setHeld] = useState(false)
  useEffect(() => {
    if (!active || !('wakeLock' in navigator)) return
    let cancelled = false
    let sentinel: WakeLockSentinel | null = null
    const acquire = async () => {
      if (sentinel && !sentinel.released) return
      try {
        const next = await navigator.wakeLock.request('screen')
        if (cancelled) return void next.release()
        sentinel = next
        setHeld(true)
        next.addEventListener('release', () => setHeld(false))
      } catch {
        setHeld(false)
      }
    }
    const onVisible = () => { if (document.visibilityState === 'visible') void acquire() }
    void acquire()
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', onVisible)
      void sentinel?.release()
      setHeld(false)
    }
  }, [active])
  return held
}

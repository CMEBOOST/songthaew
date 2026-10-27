import { useEffect, useState } from 'react'
import { fetchLandmarks } from '../lib/landmarks'
import type { Landmark } from '../lib/landmarks'

// Landmarks are optional decoration: any failure leaves the list empty and never surfaces an error.
export function useLandmarks(): Landmark[] {
  const [landmarks, setLandmarks] = useState<Landmark[]>([])
  useEffect(() => {
    let cancelled = false
    fetchLandmarks()
      .then(items => { if (!cancelled && Array.isArray(items)) setLandmarks(items) })
      .catch(() => undefined)
    return () => { cancelled = true }
  }, [])
  return landmarks
}

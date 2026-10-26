import { useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { clearSession } from '../lib/session'

export function useLogout(): (notice?: string) => void {
  const navigate = useNavigate()
  return useCallback((notice?: string) => {
    // Navigate first: the route must change in the same batched render in which the
    // session disappears, otherwise a guard sees no session and redirects to /login
    // without state, dropping the notice.
    navigate('/login', { replace: true, state: { notice } })
    clearSession()
  }, [navigate])
}

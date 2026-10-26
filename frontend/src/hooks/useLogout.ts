import { useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { clearSession, setNotice } from '../lib/session'

export function useLogout(): (notice?: string) => void {
  const navigate = useNavigate()
  return useCallback((notice?: string) => {
    // The notice travels in sessionStorage: a guard may redirect to /login without
    // router state once the session is gone, which would drop a state-based notice.
    if (notice) setNotice(notice)
    navigate('/login', { replace: true })
    clearSession()
  }, [navigate])
}

import { useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { clearSession } from '../lib/session'

export function useLogout(): (notice?: string) => void {
  const navigate = useNavigate()
  return useCallback((notice?: string) => {
    clearSession()
    navigate('/login', { replace: true, state: { notice } })
  }, [navigate])
}

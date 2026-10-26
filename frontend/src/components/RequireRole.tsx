import { Navigate } from 'react-router-dom'
import { loadSession } from '../lib/session'
import type { Role } from '../lib/session'

export function RequireRole({ role, children }: { role: Role; children: React.ReactNode }) {
  const session = loadSession()
  if (!session || session.role !== role) return <Navigate to="/login" replace />
  return <>{children}</>
}

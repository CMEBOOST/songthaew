import { Link } from 'react-router-dom'
import { useLogout } from '../hooks/useLogout'
import { homePath, loadSession } from '../lib/session'

export function SessionNav({ withLogout = false, onLogout }: { withLogout?: boolean; onLogout?: () => void }) {
  const logout = useLogout()
  const session = loadSession()
  // Visitors see no login link: drivers and staff open /driver or /admin (or /login) from a bookmark.
  if (!session) return null
  return <><Link to={homePath(session.role)}>{session.role === 'admin' ? 'หลังบ้าน' : 'คนขับ'}</Link>{withLogout && <button type="button" onClick={() => (onLogout ? onLogout() : logout())}>ออกจากระบบ</button>}</>
}

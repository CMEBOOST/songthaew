import { Link } from 'react-router-dom'
import { useLogout } from '../hooks/useLogout'
import { homePath, loadSession } from '../lib/session'

export function SessionNav({ withLogout = false, onLogout }: { withLogout?: boolean; onLogout?: () => void }) {
  const logout = useLogout()
  const session = loadSession()
  if (!session) return <Link to="/login">เข้าสู่ระบบ</Link>
  return <><Link to={homePath(session.role)}>{session.role === 'admin' ? 'หลังบ้าน' : 'คนขับ'}</Link>{withLogout && <button type="button" onClick={() => (onLogout ? onLogout() : logout())}>ออกจากระบบ</button>}</>
}

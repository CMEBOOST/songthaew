import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import type { AdminPageKey } from '../../lib/adminOverview'
import { ADMIN_MENU, badgeText } from '../../lib/adminMenu'

type Props = {
  page: AdminPageKey
  onNavigate: (page: AdminPageKey) => void
  badges: { drivers: number; reports: number }
  onLogout: () => void
  children: ReactNode
}

export function AdminShell({ page, onNavigate, badges, onLogout, children }: Props) {
  return <div className="ad-shell">
    <aside className="ad-side">
      <div className="ad-brand">Songthaew Ubon Live</div>
      <nav className="ad-nav" aria-label="เมนูผู้ดูแล">
        {ADMIN_MENU.map(item => {
          const badge = item.badge ? badgeText(badges[item.badge]) : ''
          return <button key={item.key} type="button" className={`ad-nav-item${page === item.key ? ' active' : ''}`} aria-current={page === item.key ? 'page' : undefined} onClick={() => onNavigate(item.key)}>
            <span className="ad-nav-icon" aria-hidden="true">{item.icon}</span>
            <span className="ad-nav-label">{item.label}</span>
            {badge && <span className="ad-badge">{badge}</span>}
          </button>
        })}
        <Link className="ad-nav-item ad-nav-link" to="/"><span className="ad-nav-icon" aria-hidden="true">🗺️</span><span className="ad-nav-label">หน้าผู้โดยสาร</span></Link>
        <button type="button" className="ad-nav-item ad-nav-logout" onClick={onLogout}><span className="ad-nav-icon" aria-hidden="true">🚪</span><span className="ad-nav-label">ออกจากระบบ</span></button>
      </nav>
    </aside>
    <main className="ad-main"><div className="ad-content">{children}</div></main>
  </div>
}

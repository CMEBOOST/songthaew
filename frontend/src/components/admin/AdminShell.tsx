import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import type { AdminPageKey } from '../../lib/adminOverview'
import { ADMIN_MENU, badgeText, splitMenu } from '../../lib/adminMenu'

type Props = {
  page: AdminPageKey
  onNavigate: (page: AdminPageKey) => void
  badges: { drivers: number; reports: number }
  onLogout: () => void
  children: ReactNode
}

const { primary: BOTTOM_ITEMS, more: MORE_ITEMS } = splitMenu(ADMIN_MENU)

export function AdminShell({ page, onNavigate, badges, onLogout, children }: Props) {
  const [moreOpen, setMoreOpen] = useState(false)
  const moreActive = MORE_ITEMS.some(item => item.key === page)

  useEffect(() => {
    if (!moreOpen) return
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setMoreOpen(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [moreOpen])

  const go = (key: AdminPageKey) => { setMoreOpen(false); onNavigate(key) }

  return <div className="ad-shell">
    <aside className="ad-side">
      <div className="ad-brand">
        <img src="/icon.png" alt="" className="ad-brand-icon" />
        <span>Songthaew Ubon Live</span>
      </div>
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

    {moreOpen && <button type="button" className="ad-more-backdrop" aria-label="ปิดเมนู" onClick={() => setMoreOpen(false)} />}
    {moreOpen && <div className="ad-more" role="menu" aria-label="เมนูเพิ่มเติม">
      {MORE_ITEMS.map(item => <button key={item.key} type="button" role="menuitem" className={`ad-more-item${page === item.key ? ' active' : ''}`} onClick={() => go(item.key)}><span aria-hidden="true">{item.icon}</span>{item.label}</button>)}
      <Link className="ad-more-item" role="menuitem" to="/" onClick={() => setMoreOpen(false)}><span aria-hidden="true">🗺️</span>หน้าผู้โดยสาร</Link>
      <button type="button" role="menuitem" className="ad-more-item ad-more-logout" onClick={() => { setMoreOpen(false); onLogout() }}><span aria-hidden="true">🚪</span>ออกจากระบบ</button>
    </div>}
    <nav className="ad-bottom" aria-label="เมนูผู้ดูแล (บนมือถือ)">
      {BOTTOM_ITEMS.map(item => {
        const badge = item.badge ? badgeText(badges[item.badge]) : ''
        return <button key={item.key} type="button" className={`ad-bottom-item${page === item.key ? ' active' : ''}`} aria-current={page === item.key ? 'page' : undefined} onClick={() => go(item.key)}>
          <span className="ad-bottom-icon" aria-hidden="true">{item.icon}</span>
          <span className="ad-bottom-label">{item.label}</span>
          {badge && <span className="ad-badge ad-bottom-badge">{badge}</span>}
        </button>
      })}
      <button type="button" className={`ad-bottom-item${moreActive || moreOpen ? ' active' : ''}`} aria-haspopup="menu" aria-expanded={moreOpen} onClick={() => setMoreOpen(open => !open)}>
        <span className="ad-bottom-icon" aria-hidden="true">⋯</span>
        <span className="ad-bottom-label">เพิ่มเติม</span>
      </button>
    </nav>
  </div>
}

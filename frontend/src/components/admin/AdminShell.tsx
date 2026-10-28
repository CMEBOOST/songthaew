import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import type { AdminPageKey } from '../../lib/adminOverview'
import { ADMIN_MENU, badgeText, splitMenu } from '../../lib/adminMenu'
import {
  OverviewIcon,
  LiveIcon,
  DriversIcon,
  VehiclesIcon,
  RoutesIcon,
  ReportsIcon,
  PassengerIcon,
  LogOutIcon,
  MoreHorizontalIcon,
} from '../icons'

type Props = {
  page: AdminPageKey
  onNavigate: (page: AdminPageKey) => void
  badges: { drivers: number; reports: number }
  onLogout: () => void
  children: ReactNode
}

const { primary: BOTTOM_ITEMS, more: MORE_ITEMS } = splitMenu(ADMIN_MENU)

function AdminIcon({ name, size = 20 }: { name: AdminPageKey | 'passenger' | 'logout' | 'more'; size?: number }) {
  switch (name) {
    case 'home': return <OverviewIcon size={size} />
    case 'live': return <LiveIcon size={size} />
    case 'drivers': return <DriversIcon size={size} />
    case 'vehicles': return <VehiclesIcon size={size} />
    case 'routes': return <RoutesIcon size={size} />
    case 'reports': return <ReportsIcon size={size} />
    case 'passenger': return <PassengerIcon size={size} />
    case 'logout': return <LogOutIcon size={size} />
    case 'more': return <MoreHorizontalIcon size={size} />
    default: return null
  }
}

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

  return (
    <div className="ad-shell">
      <aside className="ad-side">
        <div className="ad-brand">
          <div className="ad-brand-logo-wrap">
            <img src="/icon.png" alt="" className="ad-brand-icon" />
          </div>
          <div className="ad-brand-info">
            <div className="ad-brand-title">Songthaew Ubon</div>
            <div className="ad-brand-badge">Admin Console</div>
          </div>
        </div>

        <nav className="ad-nav" aria-label="เมนูผู้ดูแล">
          <div className="ad-nav-group-label">เมนูหลัก</div>
          {ADMIN_MENU.map(item => {
            const badge = item.badge ? badgeText(badges[item.badge]) : ''
            const isActive = page === item.key
            return (
              <button
                key={item.key}
                type="button"
                className={`ad-nav-item${isActive ? ' active' : ''}`}
                aria-current={isActive ? 'page' : undefined}
                onClick={() => onNavigate(item.key)}
                title={item.label}
              >
                <span className="ad-nav-icon" aria-hidden="true">
                  <AdminIcon name={item.key} size={19} />
                </span>
                <span className="ad-nav-label">{item.label}</span>
                {badge && <span className="ad-badge">{badge}</span>}
              </button>
            )
          })}

          <div className="ad-nav-divider" />

          <div className="ad-nav-group-label">ระบบ</div>
          <Link className="ad-nav-item ad-nav-link" to="/" title="หน้าผู้โดยสาร">
            <span className="ad-nav-icon" aria-hidden="true">
              <AdminIcon name="passenger" size={19} />
            </span>
            <span className="ad-nav-label">หน้าผู้โดยสาร</span>
            <span className="ad-nav-external" aria-hidden="true">↗</span>
          </Link>
        </nav>

        <div className="ad-side-footer">
          <button
            type="button"
            className="ad-nav-item ad-nav-logout"
            onClick={onLogout}
            title="ออกจากระบบ"
          >
            <span className="ad-nav-icon" aria-hidden="true">
              <AdminIcon name="logout" size={19} />
            </span>
            <span className="ad-nav-label">ออกจากระบบ</span>
          </button>
        </div>
      </aside>

      <main className="ad-main"><div className="ad-content">{children}</div></main>

      {moreOpen && (
        <button
          type="button"
          className="ad-more-backdrop"
          aria-label="ปิดเมนู"
          onClick={() => setMoreOpen(false)}
        />
      )}
      {moreOpen && (
        <div className="ad-more" role="menu" aria-label="เมนูเพิ่มเติม">
          {MORE_ITEMS.map(item => (
            <button
              key={item.key}
              type="button"
              role="menuitem"
              className={`ad-more-item${page === item.key ? ' active' : ''}`}
              onClick={() => go(item.key)}
            >
              <span className="ad-more-icon" aria-hidden="true">
                <AdminIcon name={item.key} size={19} />
              </span>
              <span>{item.label}</span>
            </button>
          ))}
          <Link
            className="ad-more-item"
            role="menuitem"
            to="/"
            onClick={() => setMoreOpen(false)}
          >
            <span className="ad-more-icon" aria-hidden="true">
              <AdminIcon name="passenger" size={19} />
            </span>
            <span>หน้าผู้โดยสาร</span>
          </Link>
          <button
            type="button"
            role="menuitem"
            className="ad-more-item ad-more-logout"
            onClick={() => { setMoreOpen(false); onLogout() }}
          >
            <span className="ad-more-icon" aria-hidden="true">
              <AdminIcon name="logout" size={19} />
            </span>
            <span>ออกจากระบบ</span>
          </button>
        </div>
      )}

      <nav className="ad-bottom" aria-label="เมนูผู้ดูแล (บนมือถือ)">
        {BOTTOM_ITEMS.map(item => {
          const badge = item.badge ? badgeText(badges[item.badge]) : ''
          const isActive = page === item.key
          return (
            <button
              key={item.key}
              type="button"
              className={`ad-bottom-item${isActive ? ' active' : ''}`}
              aria-current={isActive ? 'page' : undefined}
              onClick={() => go(item.key)}
            >
              <span className="ad-bottom-icon" aria-hidden="true">
                <AdminIcon name={item.key} size={21} />
              </span>
              <span className="ad-bottom-label">{item.label}</span>
              {badge && <span className="ad-badge ad-bottom-badge">{badge}</span>}
            </button>
          )
        })}
        <button
          type="button"
          className={`ad-bottom-item${moreActive || moreOpen ? ' active' : ''}`}
          aria-haspopup="menu"
          aria-expanded={moreOpen}
          onClick={() => setMoreOpen(open => !open)}
        >
          <span className="ad-bottom-icon" aria-hidden="true">
            <AdminIcon name="more" size={21} />
          </span>
          <span className="ad-bottom-label">เพิ่มเติม</span>
        </button>
      </nav>
    </div>
  )
}

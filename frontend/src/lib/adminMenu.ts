import type { AdminPageKey } from './adminOverview'

export type AdminMenuItem = { key: AdminPageKey; label: string; icon: string; badge?: 'drivers' | 'reports' }

export const ADMIN_MENU: AdminMenuItem[] = [
  { key: 'home', label: 'ภาพรวม', icon: '🏠' },
  { key: 'live', label: 'สถานะรถ', icon: '📡' },
  { key: 'drivers', label: 'คนขับ', icon: '👤', badge: 'drivers' },
  { key: 'vehicles', label: 'รถ', icon: '🚐' },
  { key: 'routes', label: 'สาย', icon: '🧭' },
  { key: 'reports', label: 'เรื่องที่แจ้ง', icon: '📝', badge: 'reports' },
]

// Empty string means "show no badge".
export function badgeText(count: number): string {
  if (!Number.isFinite(count) || count <= 0) return ''
  return count > 99 ? '99+' : String(Math.floor(count))
}

// The phone layout shows these in a bottom bar; everything else goes behind "เพิ่มเติม".
export const BOTTOM_PRIMARY: AdminPageKey[] = ['home', 'live', 'drivers', 'reports']

export function splitMenu(menu: AdminMenuItem[], primary: AdminPageKey[] = BOTTOM_PRIMARY): { primary: AdminMenuItem[]; more: AdminMenuItem[] } {
  return {
    primary: primary.map(key => menu.find(item => item.key === key)).filter((item): item is AdminMenuItem => item !== undefined),
    more: menu.filter(item => !primary.includes(item.key)),
  }
}

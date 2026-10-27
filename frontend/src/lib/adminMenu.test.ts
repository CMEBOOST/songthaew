import { describe, expect, it } from 'vitest'
import { ADMIN_MENU, badgeText } from './adminMenu'

describe('ADMIN_MENU', () => {
  it('lists the pages in order with badges on drivers and reports', () => {
    expect(ADMIN_MENU.map(item => item.key)).toEqual(['home', 'live', 'drivers', 'vehicles', 'routes', 'reports'])
    expect(ADMIN_MENU.filter(item => item.badge).map(item => item.badge)).toEqual(['drivers', 'reports'])
  })
})

describe('badgeText', () => {
  it('hides zero, negative and invalid counts', () => {
    expect(badgeText(0)).toBe('')
    expect(badgeText(-2)).toBe('')
    expect(badgeText(NaN)).toBe('')
  })
  it('shows the count and caps large numbers', () => {
    expect(badgeText(3)).toBe('3')
    expect(badgeText(99)).toBe('99')
    expect(badgeText(100)).toBe('99+')
  })
})

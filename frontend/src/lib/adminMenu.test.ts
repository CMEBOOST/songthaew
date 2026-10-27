import { describe, expect, it } from 'vitest'
import { ADMIN_MENU, badgeText, splitMenu } from './adminMenu'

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

describe('splitMenu', () => {
  it('puts the four main pages in the bottom bar and the rest behind more', () => {
    const { primary, more } = splitMenu(ADMIN_MENU)
    expect(primary.map(item => item.key)).toEqual(['home', 'live', 'drivers', 'reports'])
    expect(more.map(item => item.key)).toEqual(['vehicles', 'routes'])
  })

  it('never loses or duplicates a page', () => {
    const { primary, more } = splitMenu(ADMIN_MENU)
    expect([...primary, ...more].map(item => item.key).sort()).toEqual(ADMIN_MENU.map(item => item.key).sort())
  })

  it('ignores primary keys that are not in the menu', () => {
    const { primary } = splitMenu(ADMIN_MENU, ['home', 'nope' as never])
    expect(primary.map(item => item.key)).toEqual(['home'])
  })
})

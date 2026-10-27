import { describe, it, expect } from 'vitest'
import { visibleLabelIndexes } from './landmarks'

const at = (x: number, y: number, priority = 1) => ({ x, y, priority })

describe('visibleLabelIndexes', () => {
  it('shows no label below the minimum zoom', () => {
    expect([...visibleLabelIndexes([at(0, 0)], 13)]).toEqual([])
    expect([...visibleLabelIndexes([at(0, 0)], 14)]).toEqual([0])
  })

  it('honours a custom minZoom', () => {
    expect(visibleLabelIndexes([at(0, 0)], 15, { minZoom: 16 }).size).toBe(0)
    expect(visibleLabelIndexes([at(0, 0)], 16, { minZoom: 16 }).size).toBe(1)
  })

  it('returns an empty set for no points', () => {
    expect(visibleLabelIndexes([], 18).size).toBe(0)
  })

  it('keeps the more important point when two collide', () => {
    expect([...visibleLabelIndexes([at(0, 0, 2), at(10, 0, 1)], 15)]).toEqual([1])
  })

  it('keeps the first one in file order when priorities are equal', () => {
    expect([...visibleLabelIndexes([at(0, 0), at(10, 0)], 15)]).toEqual([0])
  })

  it('accepts a point exactly minGapPx away and rejects one just inside', () => {
    expect([...visibleLabelIndexes([at(0, 0), at(90, 0)], 15)].sort()).toEqual([0, 1])
    expect([...visibleLabelIndexes([at(0, 0), at(89.9, 0)], 15)]).toEqual([0])
    expect([...visibleLabelIndexes([at(0, 0), at(30, 40)], 15, { minGapPx: 50 })].sort()).toEqual([0, 1])
  })

  it('shows only one label for identical positions', () => {
    expect(visibleLabelIndexes([at(5, 5), at(5, 5), at(5, 5)], 15).size).toBe(1)
  })

  it('compares against accepted points only, not rejected ones', () => {
    // 1 is rejected by 0, so 2 (far enough from 0, close to 1) is still accepted
    expect([...visibleLabelIndexes([at(0, 0), at(60, 0), at(100, 0)], 15)].sort()).toEqual([0, 2])
  })

  it('is stable: same input gives the same result and does not mutate the input', () => {
    const points = [at(0, 0, 2), at(20, 0, 1), at(200, 0, 3), at(210, 0, 1)]
    const copy = JSON.parse(JSON.stringify(points))
    const first = [...visibleLabelIndexes(points, 16)].sort()
    expect([...visibleLabelIndexes(points, 16)].sort()).toEqual(first)
    expect(first).toEqual([1, 3])
    expect(points).toEqual(copy)
  })
})

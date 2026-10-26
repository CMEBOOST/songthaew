import { describe, it, expect } from 'vitest'
import type { Point } from '../types'
import { orientInbound } from './geo'

const OUT: Point[] = [[15, 104.8], [15, 104.85], [15, 104.9]]

describe('orientInbound', () => {
  it('reverses an inbound path that runs the same way as outbound', () => {
    const same: Point[] = [[15.001, 104.8], [15.001, 104.85], [15.001, 104.9]]
    expect(orientInbound(OUT, same)).toEqual([...same].reverse())
  })

  it('keeps an inbound path that already runs the opposite way', () => {
    const opposite: Point[] = [[15.001, 104.9], [15.001, 104.85], [15.001, 104.8]]
    expect(orientInbound(OUT, opposite)).toEqual(opposite)
  })

  it('returns an empty inbound unchanged', () => {
    expect(orientInbound(OUT, [])).toEqual([])
  })

  it('returns inbound unchanged when outbound is empty', () => {
    const inbound: Point[] = [[15, 104.8], [15, 104.9]]
    expect(orientInbound([], inbound)).toEqual(inbound)
  })

  it('returns single-point arrays unchanged', () => {
    const one: Point[] = [[15, 104.8]]
    expect(orientInbound(OUT, one)).toEqual(one)
    expect(orientInbound(one, [[15, 104.8], [15, 104.9]])).toEqual([[15, 104.8], [15, 104.9]])
  })
})

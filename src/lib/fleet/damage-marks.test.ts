import { describe, expect, it } from 'vitest'
import { decimatePoints, isValidMarkGeometry, MAX_STROKE_POINTS } from './damage-marks'

describe('decimatePoints', () => {
  it('drops points closer than minDist but keeps first and last', () => {
    const pts = [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 2, y: 0 },
      { x: 10, y: 0 },
      { x: 10.5, y: 0 },
    ]
    expect(decimatePoints(pts, 3)).toEqual([
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10.5, y: 0 },
    ])
  })

  it('keeps short arrays as is', () => {
    const pts = [{ x: 0, y: 0 }, { x: 1, y: 1 }]
    expect(decimatePoints(pts, 5)).toEqual(pts)
  })

  it('caps stroke length at MAX_STROKE_POINTS', () => {
    const pts = Array.from({ length: MAX_STROKE_POINTS * 2 }, (_, i) => ({ x: i * 100, y: 0 }))
    expect(decimatePoints(pts, 1).length).toBeLessThanOrEqual(MAX_STROKE_POINTS)
  })
})

describe('isValidMarkGeometry', () => {
  it('point needs exactly 1 point', () => {
    expect(isValidMarkGeometry('point', [{ x: 1, y: 2 }])).toBe(true)
    expect(isValidMarkGeometry('point', [{ x: 1, y: 2 }, { x: 3, y: 4 }])).toBe(false)
    expect(isValidMarkGeometry('point', [])).toBe(false)
  })

  it('line needs exactly 2 points', () => {
    expect(isValidMarkGeometry('line', [{ x: 1, y: 2 }, { x: 3, y: 4 }])).toBe(true)
    expect(isValidMarkGeometry('line', [{ x: 1, y: 2 }])).toBe(false)
  })

  it('stroke needs 2..MAX points', () => {
    expect(isValidMarkGeometry('stroke', [{ x: 1, y: 2 }, { x: 3, y: 4 }])).toBe(true)
    expect(isValidMarkGeometry('stroke', [{ x: 1, y: 2 }])).toBe(false)
    const tooMany = Array.from({ length: MAX_STROKE_POINTS + 1 }, (_, i) => ({ x: i, y: 0 }))
    expect(isValidMarkGeometry('stroke', tooMany)).toBe(false)
  })

  it('zone must have no points', () => {
    expect(isValidMarkGeometry('zone', null)).toBe(true)
    expect(isValidMarkGeometry('zone', undefined)).toBe(true)
    expect(isValidMarkGeometry('zone', [])).toBe(true)
    expect(isValidMarkGeometry('zone', [{ x: 1, y: 2 }])).toBe(false)
  })

  it('rejects non-finite and malformed coordinates', () => {
    expect(isValidMarkGeometry('point', [{ x: Number.NaN, y: 2 }])).toBe(false)
    expect(isValidMarkGeometry('point', [{ x: Infinity, y: 2 }])).toBe(false)
    expect(isValidMarkGeometry('point', [{ y: 2 } as never])).toBe(false)
    expect(isValidMarkGeometry('point', null)).toBe(false)
  })
})

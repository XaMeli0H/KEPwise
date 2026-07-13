import { describe, expect, it } from 'vitest'
import {
  computeZoomedViewBox,
  formatViewBox,
  parseViewBox,
  MAX_SKETCH_ZOOM,
} from './sketch-zoom'

const BASE = { x: 0, y: 0, w: 400, h: 200 }

describe('parseViewBox / formatViewBox', () => {
  it('round-trips a viewBox string', () => {
    expect(parseViewBox('0 0 400 200')).toEqual(BASE)
    expect(formatViewBox(BASE)).toBe('0 0 400 200')
  })

  it('handles non-zero origin', () => {
    expect(parseViewBox('-10 5 100 50')).toEqual({ x: -10, y: 5, w: 100, h: 50 })
  })
})

describe('computeZoomedViewBox', () => {
  it('scale 1 returns the base rect', () => {
    expect(computeZoomedViewBox(BASE, 1, 200, 100)).toEqual(BASE)
  })

  it('scale 2 centered gives a half-size rect around the center', () => {
    expect(computeZoomedViewBox(BASE, 2, 200, 100)).toEqual({ x: 100, y: 50, w: 200, h: 100 })
  })

  it('clamps to the left/top edge', () => {
    expect(computeZoomedViewBox(BASE, 2, 0, 0)).toEqual({ x: 0, y: 0, w: 200, h: 100 })
  })

  it('clamps to the right/bottom edge', () => {
    expect(computeZoomedViewBox(BASE, 2, 400, 200)).toEqual({ x: 200, y: 100, w: 200, h: 100 })
  })

  it('clamps scale to [1, MAX_SKETCH_ZOOM]', () => {
    expect(computeZoomedViewBox(BASE, 0.5, 200, 100)).toEqual(BASE)
    expect(computeZoomedViewBox(BASE, 99, 200, 100)).toEqual(
      computeZoomedViewBox(BASE, MAX_SKETCH_ZOOM, 200, 100),
    )
  })

  it('respects a non-zero base origin', () => {
    const base = { x: -10, y: 5, w: 100, h: 50 }
    // центр далеко за правым краем — прямоугольник прижат к правому низу
    expect(computeZoomedViewBox(base, 2, 1000, 1000)).toEqual({ x: 40, y: 30, w: 50, h: 25 })
  })
})

import { describe, expect, it } from 'vitest'
import { VAN_SKETCH, sketchForView } from './paths'
import { messages } from '@/lib/i18n/messages'

const VIEW_KEYS = Object.keys(VAN_SKETCH) as Array<keyof typeof VAN_SKETCH>

describe('van sketch data', () => {
  it('panel ids are unique within each view', () => {
    for (const view of VIEW_KEYS) {
      const ids = VAN_SKETCH[view].panels.map((p) => p.id)
      expect(new Set(ids).size, `duplicate panel id in view "${view}"`).toBe(ids.length)
    }
  })

  it('every panel labelKey exists in messages (de)', () => {
    for (const view of VIEW_KEYS) {
      for (const panel of VAN_SKETCH[view].panels) {
        expect(messages.de[panel.labelKey], `missing i18n key "${panel.labelKey}" (view "${view}", panel "${panel.id}")`).toBeTruthy()
      }
    }
  })

  it('viewBox is well-formed for every view', () => {
    for (const view of VIEW_KEYS) {
      const parts = VAN_SKETCH[view].viewBox.split(' ').map(Number)
      expect(parts).toHaveLength(4)
      expect(parts.every(Number.isFinite)).toBe(true)
    }
  })

  it('sliding door exists only on the right side', () => {
    const right = sketchForView('right')
    expect(right.mirrored).toBe(true)
    expect(right.data.panels.some((p) => p.id === 'door-sliding')).toBe(true)
    expect(VAN_SKETCH.left.panels.some((p) => p.id === 'door-sliding')).toBe(false)
    // без двери боковина закрывает её место одной панелью
    expect(VAN_SKETCH.left.panels.some((p) => p.id === 'panel-rear')).toBe(true)
  })

  it('right-side panels satisfy the same integrity rules', () => {
    const { data } = sketchForView('right')
    const ids = data.panels.map((p) => p.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const panel of data.panels) {
      expect(messages.de[panel.labelKey], `missing i18n key "${panel.labelKey}"`).toBeTruthy()
    }
  })

  it('side views have no mirror zone (mirrors live on the front view)', () => {
    expect(VAN_SKETCH.left.panels.some((p) => p.id === 'mirror')).toBe(false)
    expect(sketchForView('right').data.panels.some((p) => p.id === 'mirror')).toBe(false)
    expect(VAN_SKETCH.front.panels.some((p) => p.id === 'mirror-left')).toBe(true)
  })

  it('keeps the zone ids already stored in the DB stable', () => {
    // Отметки в vehicle_inspection_damages ссылаются на эти id — не переименовывать.
    const legacy: Record<string, string[]> = {
      front: ['windshield', 'hood', 'grille', 'headlight-left', 'headlight-right', 'bumper-front', 'mirror-left', 'mirror-right'],
      rear: ['door-rear-left', 'door-rear-right', 'taillight-left', 'taillight-right', 'bumper-rear'],
      left: ['windshield-side', 'door-front', 'panel-rear', 'sill', 'wheel-front', 'wheel-rear'],
      top: ['roof-front', 'roof-middle', 'roof-rear', 'roof-vent'],
    }
    for (const [view, ids] of Object.entries(legacy)) {
      const current = new Set(VAN_SKETCH[view as keyof typeof VAN_SKETCH].panels.map((p) => p.id))
      for (const id of ids) {
        expect(current.has(id), `zone "${id}" disappeared from view "${view}"`).toBe(true)
      }
    }
  })
})

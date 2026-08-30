import { describe, expect, it } from 'vitest'
import { requiredHandoverSignatureRole } from './handover'

describe('requiredHandoverSignatureRole', () => {
  it('requires driver_to when someone receives the vehicle', () => {
    expect(requiredHandoverSignatureRole('emp-a')).toBe('driver_to')
  })

  it('requires driver_from when returning to base (no recipient)', () => {
    expect(requiredHandoverSignatureRole(null)).toBe('driver_from')
  })
})

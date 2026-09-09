import { describe, expect, it } from 'vitest'
import { handoverSignatureRoles, requiredHandoverSignatureRole } from './handover'
import { HANDOVER_SIGNATURE_ROLES } from '@/types/vehicle-handover'

describe('requiredHandoverSignatureRole', () => {
  it('requires driver_to when someone receives the vehicle', () => {
    expect(requiredHandoverSignatureRole('emp-a')).toBe('driver_to')
  })

  it('requires driver_from when returning to base (no recipient)', () => {
    expect(requiredHandoverSignatureRole(null)).toBe('driver_from')
  })
})

describe("роли подписей", () => {
  it("знает роль представителя фирмы", () => {
    expect(HANDOVER_SIGNATURE_ROLES).toContain("company");
    expect(HANDOVER_SIGNATURE_ROLES).toHaveLength(3);
  });
});

describe('handoverSignatureRoles', () => {
  it('при выдаче водитель расписывается как принимающий машину', () => {
    expect(handoverSignatureRoles('issue')).toEqual({ driver: 'driver_to', company: 'company' })
  })

  it('при возврате водитель расписывается как сдающий машину', () => {
    expect(handoverSignatureRoles('return')).toEqual({ driver: 'driver_from', company: 'company' })
  })

  it('роль фирмы не зависит от направления', () => {
    // Он не участник движения машины, а свидетель передачи с её стороны.
    for (const mode of ['issue', 'return'] as const) {
      expect(handoverSignatureRoles(mode).company).toBe('company')
    }
  })
})

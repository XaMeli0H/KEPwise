import { describe, expect, it } from 'vitest'
import { handoverSignatureRoles, replacementLegs, requiredHandoverSignatureRole } from './handover'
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

describe('replacementLegs — замена занятой машины пишет акт сдачи прежнего водителя (05.10)', () => {
  it('без донора и без старой машины — одна нога приёма с базы, с подписью водителя и точкой пробега', () => {
    expect(replacementLegs({ employeeId: 'a', currentVehicleId: null, targetVehicleId: 't', donorId: null })).toEqual([
      { kind: 'receive', vehicleId: 't', from: null, to: 'a', driverSigns: true, recordOdometer: true },
    ])
  })

  it('старая машина сдаётся первой, потом приём', () => {
    expect(
      replacementLegs({ employeeId: 'a', currentVehicleId: 'old', targetVehicleId: 't', donorId: null }).map((l) => l.kind),
    ).toEqual(['return_own', 'receive'])
  })

  it('занятая машина: акт сдачи донора без его подписи и без второй точки пробега, приём — с базы', () => {
    expect(replacementLegs({ employeeId: 'a', currentVehicleId: 'old', targetVehicleId: 't', donorId: 'g' })).toEqual([
      { kind: 'return_own', vehicleId: 'old', from: 'a', to: null, driverSigns: true, recordOdometer: true },
      { kind: 'donor_return', vehicleId: 't', from: 'g', to: null, driverSigns: false, recordOdometer: false },
      { kind: 'receive', vehicleId: 't', from: null, to: 'a', driverSigns: true, recordOdometer: true },
    ])
  })
})

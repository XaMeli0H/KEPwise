import { describe, it, expect } from "vitest";
import { leaveEmployeeVacation, remainingLabel } from "./leave-label";
import type { VacationYearBalance } from "./vacation-ledger";

const bal = (over: Partial<VacationYearBalance> = {}): VacationYearBalance => ({
  year: 2027,
  mode: "computed",
  carry: 0,
  carryIsManual: false,
  carryUnknown: false,
  entitlement: 26,
  used: 0,
  usedFromCarry: 0,
  carryLeft: 0,
  remaining: 26,
  anchor: null,
  ...over,
});

describe("leaveEmployeeVacation", () => {
  it("нет гроссбуха — остатка нет", () => {
    expect(leaveEmployeeVacation(null, null)).toEqual({
      year: null,
      remaining: null,
      remainingNext: null,
      nextCarryLinked: false,
      carryFrom: null,
      carryLeft: null,
      carryUnknown: false,
      anchorDate: null,
    });
  });

  it("обычный год с переносом: остаток, остаток следующего года, перенос связан", () => {
    expect(
      leaveEmployeeVacation(bal({ carry: 4, carryLeft: 4, remaining: 20.004 }), bal({ year: 2028, remaining: 46 })),
    ).toEqual({
      year: 2027,
      remaining: 20,
      remainingNext: 46,
      nextCarryLinked: true,
      carryFrom: 2026,
      carryLeft: 4,
      carryUnknown: false,
      anchorDate: null,
    });
  });

  it("ручной перенос следующего года — не связан с этим", () => {
    expect(leaveEmployeeVacation(bal(), bal({ year: 2028, carryIsManual: true, carry: 2 })).nextCarryLinked).toBe(false);
  });

  it("якорь: дата видна подсказке, перенос не показываем", () => {
    const v = leaveEmployeeVacation(
      bal({ mode: "anchor", carry: 0, remaining: 12, anchor: { date: "2027-07-14", days: 14 } }),
      null,
    );
    expect(v.anchorDate).toBe("2027-07-14");
    expect(v.carryLeft).toBeNull();
    expect(v.remainingNext).toBeNull();
  });

  it("перенос неизвестен — флаг", () => {
    expect(leaveEmployeeVacation(bal({ carryUnknown: true }), null).carryUnknown).toBe(true);
  });
});

describe("remainingLabel", () => {
  it("без остатка — подписи нет", () => {
    expect(remainingLabel(leaveEmployeeVacation(null, null))).toBeNull();
  });
  it("без переноса — «noch N Tage»", () => {
    expect(remainingLabel(leaveEmployeeVacation(bal({ remaining: 26 }), null))).toEqual({
      key: "vacationLeft",
      params: { days: 26 },
    });
  });
  it("с остатком переноса — «(4 aus 2026)»", () => {
    expect(remainingLabel(leaveEmployeeVacation(bal({ carry: 4, carryLeft: 4, remaining: 20 }), null))).toEqual({
      key: "leaveRemainingWithCarry",
      params: { days: 20, carry: 4, year: 2026 },
    });
  });
  it("перенос израсходован — без скобок", () => {
    expect(remainingLabel(leaveEmployeeVacation(bal({ carry: 4, carryLeft: 0, remaining: 16 }), null))?.key).toBe(
      "vacationLeft",
    );
  });
  it("перенос неизвестен — «(Rest 2026 ?)»", () => {
    expect(remainingLabel(leaveEmployeeVacation(bal({ carryUnknown: true, remaining: 26 }), null))).toEqual({
      key: "leaveRemainingCarryUnknown",
      params: { days: 26, year: 2026 },
    });
  });
});

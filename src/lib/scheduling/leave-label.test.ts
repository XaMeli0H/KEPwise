import { describe, it, expect } from "vitest";
import { leaveEmployeeVacation, remainingLabel, splitHintMessage } from "./leave-label";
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
      notYet: false,
      exited: false,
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
      notYet: false,
      exited: false,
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

describe("стажёр без договора в /scheduling (/qa 01.10)", () => {
  it("подпись — «ab Vertrag», а не «noch 0 Tage»", () => {
    const v = leaveEmployeeVacation(bal({ entitlement: 0, remaining: 0 }), bal({ year: 2028, remaining: 0 }), { notYet: true });
    expect(v.notYet).toBe(true);
    expect(remainingLabel(v)).toEqual({ key: "vacationNotYet", params: {} });
  });

  it("ушёл в этом году (дата позади) — «bei Austritt offen: N», а не «noch N»", () => {
    const v = leaveEmployeeVacation(bal({ year: 2026, remaining: 7 }), null, { exited: true });
    expect(remainingLabel(v)).toEqual({ key: "leaveRemainingAtExit", params: { days: 7 } });
  });

  it("ушедший (года нет) — подписи нет", () => {
    expect(remainingLabel(leaveEmployeeVacation(null, null))).toBeNull();
  });
});

describe("splitHintMessage — предупреждение под формой отпуска", () => {
  it("права ещё нет — «erst ab Vertrag», а не «0 bezahlt, N unbezahlt»", () => {
    expect(splitHintMessage({ paid: 0, unpaid: 5 }, { notYet: true })).toEqual({
      key: "leaveSplitNotYet",
      params: { unpaid: 5 },
    });
  });

  it("перенос неизвестен — своя формулировка с годом", () => {
    expect(splitHintMessage({ paid: 2, unpaid: 3 }, { carryUnknownYear: 2026 })).toEqual({
      key: "leaveSplitCarryUnknown",
      params: { year: 2026, paid: 2, unpaid: 3 },
    });
  });

  it("обычный случай и «всё оплачено»", () => {
    expect(splitHintMessage({ paid: 2, unpaid: 3 }, {})).toMatchObject({ key: "leaveSplitWarning" });
    expect(splitHintMessage({ paid: 5, unpaid: 0 }, { notYet: true })).toBeNull();
    expect(splitHintMessage(null, {})).toBeNull();
  });
});

import { describe, it, expect } from "vitest";
import { vacationFact } from "./vacation-fact";
import type { VacationYearBalance } from "./vacation-ledger";

const bal = (over: Partial<VacationYearBalance> = {}): VacationYearBalance => ({
  year: 2027,
  mode: "computed",
  carry: 0,
  carryIsManual: false,
  carryUnknown: false,
  entitlement: 26,
  used: 10,
  usedFromCarry: 0,
  carryLeft: 0,
  remaining: 16,
  anchor: null,
  ...over,
});

const ent = (days: number) => ({ key: "vacationFactEnt", params: { days } });
const used = (days: number, op = "−") => ({ key: "vacationFactUsed", params: { days }, op });

describe("vacationFact", () => {
  it("подпись и итог", () => {
    const f = vacationFact(bal());
    expect(f.label).toEqual({ key: "vacationFactLabel", params: { year: 2027 } });
    expect(f.value).toEqual({ key: "vacationFactLeft", params: { days: 16 } });
  });

  it("перенос 0, известен, не ручной — без части переноса", () => {
    expect(vacationFact(bal()).detail).toEqual([ent(26), used(10)]);
  });

  it("с переносом: право + перенос − взято", () => {
    expect(vacationFact(bal({ carry: 4, remaining: 20 })).detail).toEqual([
      ent(26),
      { key: "vacationFactCarry", params: { days: 4, year: 2026 }, op: "+" },
      used(10),
    ]);
  });

  it("ручной перенос (в т.ч. ноль) — с пометкой", () => {
    expect(vacationFact(bal({ carry: 0, carryIsManual: true })).detail[1]).toEqual({
      key: "vacationFactCarry",
      params: { days: 0, year: 2026 },
      op: "+",
      manual: true,
    });
  });

  it("перенос неизвестен — подсвеченная часть в конце", () => {
    expect(vacationFact(bal({ carryUnknown: true })).detail).toEqual([
      ent(26),
      used(10),
      { key: "vacationFactCarryUnknown", params: { year: 2026 }, op: "·", warn: true },
    ]);
  });

  it("год с якорем: дата и взято с тех пор", () => {
    const f = vacationFact(
      bal({ mode: "anchor", remaining: 9, anchor: { date: "2027-07-14", days: 12 } }),
    );
    expect(f.value).toEqual({ key: "vacationFactLeft", params: { days: 9 } });
    expect(f.detail).toEqual([
      { key: "vacationFactAnchor", params: { date: "2027-07-14" } },
      { key: "vacationFactUsedSince", params: { days: 3 }, op: "−" },
    ]);
  });

  it("якорь без отпусков после — только дата", () => {
    expect(
      vacationFact(bal({ mode: "anchor", remaining: 12, anchor: { date: "2027-07-14", days: 12 } })).detail,
    ).toEqual([{ key: "vacationFactAnchor", params: { date: "2027-07-14" } }]);
  });

  it("legacy: поправка со знаком, числа сходятся", () => {
    // 26 − 10 + 3 = 19
    expect(vacationFact(bal({ mode: "legacy", remaining: 19 })).detail).toEqual([
      ent(26),
      used(10),
      { key: "vacationFactAdjustment", params: { adj: 3 }, op: "," },
    ]);
    expect(vacationFact(bal({ mode: "legacy", remaining: 14 })).detail[2].params).toEqual({ adj: -2 });
  });

  it("ничего не взято — без «− 0 взято»", () => {
    expect(vacationFact(bal({ used: 0, remaining: 26 })).detail).toEqual([ent(26)]);
    expect(vacationFact(bal({ used: 0, carry: 4, remaining: 30 })).detail).toEqual([
      ent(26),
      { key: "vacationFactCarry", params: { days: 4, year: 2026 }, op: "+" },
    ]);
    expect(vacationFact(bal({ used: 0, carryUnknown: true, remaining: 26 })).detail).toEqual([
      ent(26),
      { key: "vacationFactCarryUnknown", params: { year: 2026 }, op: "·", warn: true },
    ]);
  });

  it("legacy без отпусков и с нулевой поправкой — без «− 0» и «поправка 0»", () => {
    expect(vacationFact(bal({ mode: "legacy", used: 0, remaining: 29 })).detail).toEqual([
      ent(26),
      { key: "vacationFactAdjustment", params: { adj: 3 }, op: "," },
    ]);
    expect(vacationFact(bal({ mode: "legacy", used: 10, remaining: 16 })).detail).toEqual([ent(26), used(10)]);
  });

  it("дробные дни округляются до двух знаков", () => {
    const f = vacationFact(bal({ entitlement: 8.333333, used: 0, remaining: 8.333333 }));
    expect(f.value.params.days).toBe(8.33);
    expect(f.detail[0].params.days).toBe(8.33);
  });
});

import { describe, expect, it } from "vitest";
import { annualPaidThrough, billedMonths, billingOverview, monthBill, monthFinal, notMeasuredYet, prepaidFor, referenceView, type BillSubscription } from "./month-bill";
import type { BillMeasure } from "./vehicle-days";

const sub = (p: Partial<BillSubscription> = {}): BillSubscription => ({
  status: "active",
  annual_paid_until: null,
  base_price_cents: 0,
  per_vehicle_price_cents: 200,
  intro_price_cents: null,
  intro_ends_at: null,
  manual_discount_kind: null,
  manual_discount_value: null,
  ...p,
});
const measure = (p: Partial<BillMeasure> = {}): BillMeasure => ({
  counted: 45, measuredDays: 30, elapsedDays: 30, peakDay: "2026-09-12", billableDays: 30, excludedDays: 0, ...p,
});
const at = new Date("2026-10-02T10:00:00Z");

describe("счёт за месяц по факту автопарка", () => {
  it("машины по факту × цена: добавил — больше, убрал — меньше", () => {
    expect(monthBill(sub(), measure({ counted: 45 }), "2026-09", null, at).price?.netCents).toBe(9000);
    expect(monthBill(sub(), measure({ counted: 40 }), "2026-09", null, at).price?.netCents).toBe(8000);
  });

  it("ниже минимума — считаем как 5", () => {
    const b = monthBill(sub(), measure({ counted: 2 }), "2026-09", null, at);
    expect(b).toMatchObject({ state: "bill", vehicles: 2, chargedVehicles: 5 });
    expect(b.price?.netCents).toBe(1000);
  });

  it("пробный период весь месяц — бесплатно, без суммы", () => {
    const b = monthBill(sub({ status: "trialing" }), measure({ billableDays: 0, counted: 0 }), "2026-09", null, at);
    expect(b).toMatchObject({ state: "free", price: null });
  });

  it("активна, а замеров нет — «нет данных», а не пять машин по минимуму", () => {
    const b = monthBill(sub(), measure({ measuredDays: 0, billableDays: 0, counted: 0 }), "2026-09", null, at);
    expect(b.state).toBe("noData");
  });

  it("все дни исключены платформой — тоже «нет данных»", () => {
    const b = monthBill(sub(), measure({ billableDays: 0, excludedDays: 30, counted: 0 }), "2026-09", null, at);
    expect(b.state).toBe("noData");
  });

  it("годовой договор доживает срок: оплаченные месяцы без счёта", () => {
    // «Оплачено до 07.09.2027» = начало 08.09 по Берлину.
    const annual = sub({ annual_paid_until: "2027-09-07T22:00:00Z" });
    expect(monthBill(annual, measure(), "2026-10", null, at, "Europe/Berlin").state).toBe("prepaid");
    expect(prepaidFor(annual, "2027-08", "Europe/Berlin")).toBe(true);
    expect(prepaidFor(annual, "2027-09", "Europe/Berlin")).toBe(false);
  });

  it("годовой «до 30.09» по Берлину покрывает сентябрь целиком (граница не в UTC)", () => {
    const annual = sub({ annual_paid_until: "2027-09-30T22:00:00Z" });
    expect(prepaidFor(annual, "2027-09", "Europe/Berlin")).toBe(true);
    expect(prepaidFor(annual, "2027-10", "Europe/Berlin")).toBe(false);
  });

  it("старый купон «только ежегодно» скидки не даёт", () => {
    const b = monthBill(sub(), measure(), "2026-09", { kind: "percent", value: 10, applies_to: "annual" }, at);
    expect(b.price?.netCents).toBe(9000);
  });

  it("интро-цена — только до своей даты", () => {
    const intro = sub({ intro_price_cents: 4900, intro_ends_at: "2026-09-01T00:00:00Z" });
    expect(monthBill(intro, measure(), "2026-09", null, at).price?.netCents).toBe(9000);
    const live = sub({ intro_price_cents: 4900, intro_ends_at: "2027-01-01T00:00:00Z" });
    expect(monthBill(live, measure(), "2026-09", null, at).price?.netCents).toBe(4900);
  });

  it("промокод входит в счёт месяца", () => {
    const b = monthBill(sub(), measure(), "2026-09", { kind: "percent", value: 10 }, at);
    expect(b.price?.netCents).toBe(8100);
  });
});

describe("обзор счёта: прошлый и текущий месяц одним расчётом", () => {
  const d = (day: string, counted: number, billable = true) => ({ day, live_count: counted, recent_archived_count: 0, counted, billable });
  it("прошлый месяц — итог, текущий — пока; исключённый день не в счёте", () => {
    const o = billingOverview({
      sub: sub(),
      days: [d("2026-09-10", 120), d("2026-09-11", 43), d("2026-10-01", 45), d("2026-10-02", 46)],
      events: [{ day: "2026-09-10", action: "exclude", reason: "дубль импорта", created_at: "2026-09-12T10:00:00Z" }],
      coupon: null,
      today: "2026-10-03",
      now: new Date("2026-10-03T10:00:00Z"),
    });
    expect(o.previous).toMatchObject({ month: "2026-09", bill: { state: "bill", vehicles: 43 } });
    expect(o.current).toMatchObject({ month: "2026-10", bill: { state: "bill", vehicles: 46 } });
    expect(o.excluded.get("2026-09-10")).toBe("дубль импорта");
  });

  it("пометка месяца в примечании списания", () => {
    expect([...billedMonths([{ note: "2026-09 · 43 × 2,00 €" }, { note: null }, { note: "вручную" }])]).toEqual(["2026-09"]);
    expect([...billedMonths([{ note: "2026-08 · 40", status: "failed" }, { note: "2026-07-15 оплата", status: "paid" }])]).toEqual([]);
  });
});

describe("1-го числа текущий месяц ещё не измерен", () => {
  it("шапка показывает итог прошлого месяца, а не «нет данных»", () => {
    const d = (day: string, counted: number) => ({ day, live_count: counted, recent_archived_count: 0, counted, billable: true });
    const o = billingOverview({ sub: sub(), days: [d("2026-09-30", 43)], events: [], coupon: null, today: "2026-10-01", now: new Date("2026-10-01T08:00:00Z") });
    expect(notMeasuredYet(o.current)).toBe(true);
    expect(referenceView(o).month).toBe("2026-09");
    expect(referenceView(o).bill.vehicles).toBe(43);
  });
});

describe("находки /qa 01.10", () => {
  const d = (day: string, counted: number) => ({ day, live_count: counted, recent_archived_count: 0, counted, billable: true });
  const view = (month: string) => billingOverview({ sub: sub(), days: [d(`${month}-15`, 40)], events: [], coupon: null, today: "2026-10-05", now: new Date("2026-10-05T10:00:00Z") }).previous;

  it("пропущенный замер 1-го: со 2-го числа итог есть по тем дням, что есть", () => {
    const v = view("2026-09");
    expect(monthFinal(v, [d("2026-09-15", 40)], "2026-10-01")).toBe(false);
    expect(monthFinal(v, [d("2026-09-15", 40)], "2026-10-02")).toBe(true);
    expect(monthFinal(v, [d("2026-09-30", 40)], "2026-10-01")).toBe(true);
  });

  it("интро, закончившаяся 1-го, — сентябрь всё равно по интро-цене", () => {
    const intro = sub({ intro_price_cents: 4900, intro_ends_at: "2026-09-30T22:00:00Z" });
    expect(monthBill(intro, measure(), "2026-09", null, new Date("2026-10-02T10:00:00Z")).price?.netCents).toBe(4900);
    expect(monthBill(intro, measure(), "2026-10", null, new Date("2026-10-02T10:00:00Z")).price?.netCents).toBe(9000);
  });

  it("выключенный в справочнике купон скидки не даёт", () => {
    expect(monthBill(sub(), measure(), "2026-09", { kind: "percent", value: 10, active: false }, at).price?.netCents).toBe(9000);
  });

  it("годовой «до 07.09»: в сентябре в счёт только дни после 07.09", () => {
    const annual = sub({ annual_paid_until: "2026-09-07T22:00:00Z" });
    const o = billingOverview({
      sub: annual,
      days: [d("2026-09-03", 80), d("2026-09-10", 45)],
      events: [], coupon: null, today: "2026-10-02", now: new Date("2026-10-02T10:00:00Z"), tz: "Europe/Berlin",
    });
    expect(annualPaidThrough(annual, "Europe/Berlin")).toBe("2026-09-07");
    expect(o.previous.bill).toMatchObject({ state: "bill", vehicles: 45 });
  });
});

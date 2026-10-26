import { describe, expect, it } from "vitest";
import { accidentStatsByDriver, type AccidentForStats } from "./accidents-by-driver";
import { inListScope, listPeriodFromSearch, listPeriodWindow, listScopeFromSearch, listScopeQuery } from "./list-scope";

const TZ = "Europe/Berlin";
const row = (over: Partial<AccidentForStats & { vehicle_id: string }>) => ({
  vehicle_id: "v1",
  driver_id: "d1",
  driver_source: "manual" as const,
  occurred_at: "2026-09-10T08:40:00Z",
  fault: "ours" as const,
  company_amount: null,
  voided_at: null,
  ...over,
});

describe("область списка штрафов и ДТП (F15)", () => {
  it("период из адреса: только настоящие даты, концы разворачиваются", () => {
    expect(listPeriodFromSearch({})).toBeNull();
    expect(listPeriodFromSearch({ from: "2026-09-01" })).toBeNull();
    expect(listPeriodFromSearch({ from: "2026-02-31", to: "2026-03-01" })).toBeNull();
    expect(listPeriodFromSearch({ from: "2026-09-30", to: "2026-09-01" })).toEqual({ from: "2026-09-01", to: "2026-09-30" });
  });

  it("без периода — прежнее поведение: ошибочные видны", () => {
    const s = listScopeFromSearch({ driver: "d1" });
    expect(inListScope(row({ voided_at: "2026-09-11T00:00:00Z" }), s, TZ)).toBe(true);
    expect(inListScope(row({ driver_id: "d2" }), s, TZ)).toBe(false);
  });

  it("driver=none — только строки без водителя", () => {
    const s = listScopeFromSearch({ driver: "none" });
    expect(inListScope(row({ driver_id: null }), s, TZ)).toBe(true);
    expect(inListScope(row({}), s, TZ)).toBe(false);
  });

  it("с периодом — день в поясе фирмы и без ошибочных, как в «По водителям»", () => {
    const s = listScopeFromSearch({ driver: "d1", from: "2026-09-01", to: "2026-09-30" });
    // 30.09 23:30 по Берлину = 21:30 UTC — ещё сентябрь; 30.09 22:30 UTC — уже 1 октября.
    expect(inListScope(row({ occurred_at: "2026-09-30T21:30:00Z" }), s, TZ)).toBe(true);
    expect(inListScope(row({ occurred_at: "2026-09-30T22:30:00Z" }), s, TZ)).toBe(false);
    expect(inListScope(row({ occurred_at: "2026-08-31T22:30:00Z" }), s, TZ)).toBe(true);
    expect(inListScope(row({ voided_at: "2026-09-11T00:00:00Z" }), s, TZ)).toBe(false);
  });

  it("число в списке совпадает с числом на карточке водителя", () => {
    const rows = [
      row({}),
      row({ occurred_at: "2026-09-30T22:30:00Z" }),
      row({ voided_at: "2026-09-11T00:00:00Z" }),
      row({ occurred_at: "2026-09-05T10:00:00Z" }),
      row({ driver_id: "d2" }),
    ];
    const s = listScopeFromSearch({ driver: "d1", from: "2026-09-01", to: "2026-09-30" });
    const stat = accidentStatsByDriver(rows, "2026-09-01", "2026-09-30", TZ).find((r) => r.driverId === "d1");
    expect(rows.filter((r) => inListScope(r, s, TZ)).length).toBe(stat?.count);
  });

  it("окно запроса на сутки шире, адрес держит область, чип периода снимается отдельно", () => {
    expect(listPeriodWindow({ from: "2026-09-01", to: "2026-09-30" })).toEqual({ gte: "2026-08-31T00:00:00Z", lte: "2026-10-01T23:59:59Z" });
    const s = listScopeFromSearch({ vehicle: "v1", driver: "d1", from: "2026-09-01", to: "2026-09-30" });
    expect(listScopeQuery(s).toString()).toBe("vehicle=v1&driver=d1&from=2026-09-01&to=2026-09-30");
    expect(listScopeQuery(s, "period").toString()).toBe("vehicle=v1&driver=d1");
    expect(listScopeQuery(listScopeFromSearch({ driver: "none" })).toString()).toBe("driver=none");
  });

  it("?name= — водитель текстом: сравнение без регистра и пробелов, адрес держит имя", () => {
    const s = listScopeFromSearch({ name: " Testov  T. " });
    expect(inListScope({ ...row({ driver_id: null }), driver_name: "testov t." }, s, TZ)).toBe(true);
    expect(inListScope({ ...row({ driver_id: null }), driver_name: "Ivanov I." }, s, TZ)).toBe(false);
    expect(inListScope(row({ driver_id: null }), s, TZ)).toBe(false);
    // Привязанный к сотруднику штраф с тем же driver_name — не «текстовый водитель».
    expect(inListScope({ ...row({ driver_id: "d1" }), driver_name: "Testov T." }, s, TZ)).toBe(false);
    expect(listScopeQuery(listScopeFromSearch({ name: "Testov T." })).toString()).toBe("name=Testov+T.");
  });

  it("штраф без машины в парке (vehicle_id null) проходит область без машины", () => {
    expect(inListScope(row({ vehicle_id: null as unknown as string }), listScopeFromSearch({}), TZ)).toBe(true);
  });
});

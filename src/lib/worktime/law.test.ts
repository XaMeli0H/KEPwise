import { describe, expect, it } from "vitest";
import { LAW, lastBankDayOfNextMonth, werktage } from "./law";

const open = { start: null, end: null };

describe("LAW", () => {
  it("пороги ArbZG и § 17 MiLoG", () => {
    expect(LAW.maxDaily).toBe(600);
    expect(LAW.regularDaily).toBe(480);
    expect(LAW.break6).toEqual({ after: 360, min: 30 });
    expect(LAW.break9).toEqual({ after: 540, min: 45 });
    expect(LAW.rest).toBe(660);
    expect(LAW.restWarn).toBe(600);
    expect(LAW.avgMonths).toBe(6);
    expect(LAW.recordDays).toBe(7);
  });
});

describe("werktage", () => {
  it("пн–сб февраля 2026 без праздников", () => {
    expect(werktage("2026-02", "BE", open, new Set())).toBe(24);
  });
  it("в пределах занятости: конец 14.02", () => {
    expect(werktage("2026-02", "BE", { start: null, end: "2026-02-14" }, new Set())).toBe(12);
  });
  it("в пределах занятости: начало 16.02", () => {
    expect(werktage("2026-02", "BE", { start: "2026-02-16", end: null }, new Set())).toBe(12);
  });
  it("минус нейтральные дни (отпуск, болезнь)", () => {
    expect(werktage("2026-02", "BE", open, new Set(["2026-02-02", "2026-02-03", "2026-02-01"]))).toBe(22);
  });
  it("праздники земли вычитаются; без земли — нет", () => {
    // Май 2026: 26 пн–сб; 1.05 (пт), Himmelfahrt 14.05 (чт), Pfingstmontag 25.05 (пн).
    expect(werktage("2026-05", null, open, new Set())).toBe(26);
    expect(werktage("2026-05", "BE", open, new Set())).toBe(23);
    // Fronleichnam 04.06 — только в части земель: апрель-май одинаковы, июнь отличается.
    expect(werktage("2026-06", "HE", open, new Set())).toBe(werktage("2026-06", "BE", open, new Set()) - 1);
  });
  it("занятость целиком вне месяца — 0", () => {
    expect(werktage("2026-02", "BE", { start: "2026-03-01", end: null }, new Set())).toBe(0);
  });
});

describe("lastBankDayOfNextMonth", () => {
  it("апрель 2026 — 30.04 (чт)", () => {
    expect(lastBankDayOfNextMonth("2026-03")).toBe("2026-04-30");
  });
  it("декабрь 2026: 31.12 и 24.12 банки закрыты — 30.12", () => {
    expect(lastBankDayOfNextMonth("2026-11")).toBe("2026-12-30");
  });
  it("переход года: декабрь → январь", () => {
    // 31.01.2027 — воскресенье, 30.01 — суббота.
    expect(lastBankDayOfNextMonth("2026-12")).toBe("2027-01-29");
  });
  it("выходные сдвигают назад: май 2026 кончается в воскресенье", () => {
    expect(lastBankDayOfNextMonth("2026-04")).toBe("2026-05-29");
  });
});

import { describe, expect, it } from "vitest";
import { fuelWindowStart } from "./window";

describe("fuelWindowStart", () => {
  it("13 месяцев назад, первое число", () => {
    expect(fuelWindowStart("2026-09-12", 13)).toBe("2025-08-01");
  });

  it("переход через год", () => {
    expect(fuelWindowStart("2026-01-31", 2)).toBe("2025-11-01");
  });

  it("ровно 12 месяцев — тот же месяц прошлого года", () => {
    expect(fuelWindowStart("2026-12-05", 12)).toBe("2025-12-01");
  });

  it("0 месяцев — текущий месяц", () => {
    expect(fuelWindowStart("2026-09-12", 0)).toBe("2026-09-01");
  });
});

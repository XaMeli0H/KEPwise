import { describe, expect, it } from "vitest";
import { dayIndexLabel, dayNum, dayShort, daysLabel } from "./format";

const DAYS = ["2026-09-14", "2026-09-15", "2026-09-16", "2026-09-17", "2026-09-18", "2026-09-19"];

describe("format — подписи дней", () => {
  it("день и дата по локали, без сдвига пояса", () => {
    expect(dayShort("2026-09-14", "de")).toBe("Mo");
    expect(dayShort("2026-09-14", "ru")).toBe("пн");
    expect(dayNum("2026-09-14", "de")).toBe("14.09.");
    expect(dayNum("2026-09-14", "ru")).toBe("14.09");
  });
  it("диапазон дней: один, подряд, с пропуском (лист на стену)", () => {
    expect(daysLabel(["2026-09-17"], "de")).toBe("Do");
    expect(daysLabel(["2026-09-17", "2026-09-18", "2026-09-19"], "de")).toBe("Do–Sa");
    // Дни не подряд — перечислением, а не тире (выбор дней в плане, 25.09).
    expect(daysLabel(["2026-09-14", "2026-09-16"], "de")).toBe("Mo, Mi");
    expect(daysLabel(["2026-09-16", "2026-09-14", "2026-09-15"], "de")).toBe("Mo–Mi");
    expect(daysLabel(["2026-09-14", "2026-09-16", "2026-09-17"], "de")).toBe("Mo, Mi, Do");
    expect(dayIndexLabel([0, 1, 2], DAYS)).toBe("Mo–Mi");
    expect(dayIndexLabel([2, 0], DAYS)).toBe("Mo, Mi");
    expect(dayIndexLabel([], DAYS)).toBe("");
  });
});

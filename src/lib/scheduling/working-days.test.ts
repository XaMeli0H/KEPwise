import { describe, it, expect } from "vitest";
import { addWorkingDays, workingDaysBetween } from "./working-days";
import { holidaysBetween } from "./holidays";

const empty = new Map<string, unknown>();

describe("addWorkingDays", () => {
  it("пятница + 3 = среда", () => expect(addWorkingDays("2026-09-04", 3, empty)).toBe("2026-09-09"));
  it("праздник сдвигает срок", () => {
    const h = new Map([["2026-10-05", "x"]]);
    expect(addWorkingDays("2026-10-02", 3, h)).toBe("2026-10-08");
  });
  it("конец года", () => expect(addWorkingDays("2026-12-30", 3, holidaysBetween(2026, 2027, "BE"))).toBe("2027-01-05"));
  it("n=0 возвращает дату", () => expect(addWorkingDays("2026-09-05", 0, empty)).toBe("2026-09-05"));
});

describe("workingDaysBetween", () => {
  it("пт -> ср = 3", () => expect(workingDaysBetween("2026-09-04", "2026-09-09", empty)).toBe(3));
  it("to <= from = 0", () => expect(workingDaysBetween("2026-09-09", "2026-09-04", empty)).toBe(0));
});

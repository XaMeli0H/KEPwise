import { describe, expect, it } from "vitest";
import { addMonths, monthGrid, monthLabels, monthOf, monthTitle, outOfRange, weekdayLabels, yearPageStart } from "./calendar-grid";

describe("calendar-grid", () => {
  it("октябрь 2026 начинается с четверга: три дня сентября впереди, неделя с понедельника", () => {
    const g = monthGrid(2026, 9);
    expect(g.length % 7).toBe(0);
    expect(g.slice(0, 4).map((d) => [d.iso, d.outside])).toEqual([
      ["2026-09-28", true], ["2026-09-29", true], ["2026-09-30", true], ["2026-10-01", false],
    ]);
    expect(g[3].weekday).toBe(3);
    expect(g.filter((d) => !d.outside)).toHaveLength(31);
    expect(g.at(-1)!.iso).toBe("2026-11-01");
  });

  it("февраль 2027 с понедельника ровно в четыре недели — без пустой строки", () => {
    const g = monthGrid(2027, 1);
    expect(g).toHaveLength(28);
    expect(g[0].iso).toBe("2027-02-01");
  });

  it("високосный февраль и переход через год", () => {
    expect(monthGrid(2028, 1).filter((d) => !d.outside).at(-1)!.iso).toBe("2028-02-29");
    expect(addMonths(2026, 11, 1)).toEqual([2027, 0]);
    expect(addMonths(2026, 0, -1)).toEqual([2025, 11]);
    expect(addMonths(2026, 5, -30)).toEqual([2023, 11]);
  });

  it("границы поля и разбор ISO", () => {
    expect(outOfRange("2026-10-05", "2026-10-06")).toBe(true);
    expect(outOfRange("2026-10-06", "2026-10-06", "2026-10-06")).toBe(false);
    expect(outOfRange("2026-10-07", undefined, "2026-10-06")).toBe(true);
    expect(monthOf("2005-11-01")).toEqual([2005, 10]);
    expect(monthOf("05.11.2005")).toBeNull();
    expect(yearPageStart(2005)).toBe(2000);
  });

  it("подписи на языке приложения, а не браузера", () => {
    expect(weekdayLabels("de")).toEqual(["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"]);
    expect(monthTitle("de", 2026, 9)).toBe("Oktober 2026");
    expect(monthTitle("ru", 2026, 9)).toBe("Октябрь 2026");
    expect(monthLabels("de")[2]).toBe("Mär");
  });
});

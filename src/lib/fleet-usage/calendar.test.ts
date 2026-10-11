import { describe, expect, it } from "vitest";
import { isMonth, monthBounds, monthCalendar, monthDates, resolveMonth, shiftMonth, workdayCount } from "./calendar";

describe("monthCalendar", () => {
  it("Dezember 2025 in NRW: 19 Werktage, F an Weihnachten, B am 24. und 31.", () => {
    const cal = monthCalendar("2025-12", "mon_fri", "NW");
    expect(workdayCount(cal)).toBe(19); // как на бумаге клиента
    const kind = Object.fromEntries(cal.map((d) => [d.day, d.kind]));
    expect(kind["2025-12-24"]).toBe("B");
    expect(kind["2025-12-31"]).toBe("B");
    expect(kind["2025-12-25"]).toBe("F");
    expect(kind["2025-12-26"]).toBe("F");
    expect(cal.find((d) => d.day === "2025-12-25")?.holiday).toBe("christmas1");
    // Выходные не выводятся вовсе.
    expect(kind["2025-12-06"]).toBeUndefined();
    expect(kind["2025-12-07"]).toBeUndefined();
    expect(cal).toHaveLength(23);
  });

  it("без земли праздников нет: Weihnachten — обычный рабочий день", () => {
    const cal = monthCalendar("2025-12", "mon_fri", null);
    expect(cal.find((d) => d.day === "2025-12-25")?.kind).toBe("work");
    expect(workdayCount(cal)).toBe(21);
  });

  it("пн–сб: субботы — колонки, праздник в субботу — F; воскресений нет", () => {
    const cal = monthCalendar("2026-10", "mon_sat", "BE");
    const days = cal.map((d) => d.day);
    expect(days).toContain("2026-10-03");
    expect(cal.find((d) => d.day === "2026-10-03")?.kind).toBe("F"); // Tag der Deutschen Einheit
    expect(days).not.toContain("2026-10-04"); // воскресенье
    expect(workdayCount(cal)).toBe(26);
  });

  it("пн–пт: праздник в субботу колонки не даёт", () => {
    const cal = monthCalendar("2026-10", "mon_fri", "BE");
    expect(cal.map((d) => d.day)).not.toContain("2026-10-03");
    expect(workdayCount(cal)).toBe(22);
  });

  it("региональный праздник — только в своей земле", () => {
    const by = monthCalendar("2026-01", "mon_fri", "BY");
    const nw = monthCalendar("2026-01", "mon_fri", "NW");
    expect(by.find((d) => d.day === "2026-01-06")?.kind).toBe("F"); // Heilige Drei Könige
    expect(nw.find((d) => d.day === "2026-01-06")?.kind).toBe("work");
  });
});

describe("месяцы", () => {
  it("isMonth / resolveMonth / shiftMonth / monthBounds", () => {
    expect(isMonth("2026-10")).toBe(true);
    expect(isMonth("2026-13")).toBe(false);
    expect(isMonth("abc")).toBe(false);
    expect(resolveMonth(undefined, "2026-10-03")).toBe("2026-10");
    expect(resolveMonth("2026-11", "2026-10-03")).toBe("2026-11");
    expect(resolveMonth("2027-05", "2026-10-03")).toBe("2026-10");
    expect(resolveMonth("2025-12", "2026-10-03")).toBe("2025-12");
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    expect(shiftMonth("2025-12", 1)).toBe("2026-01");
    expect(monthBounds("2028-02")).toEqual({ first: "2028-02-01", last: "2028-02-29" });
  });
});

describe("monthDates — все календарные дни месяца", () => {
  it("28, 29, 30 и 31 день; выходные на месте, порядок по возрастанию", () => {
    expect(monthDates("2026-02")).toHaveLength(28);
    expect(monthDates("2028-02")).toHaveLength(29);
    expect(monthDates("2026-09")).toHaveLength(30);
    expect(monthDates("2026-10")).toHaveLength(31);
    const feb = monthDates("2028-02");
    expect(feb[0]).toBe("2028-02-01");
    expect(feb[28]).toBe("2028-02-29");
    const oct = monthDates("2026-10");
    // 3–4 октября 2026 — суббота и воскресенье: календарь от рабочей недели не зависит.
    expect(oct).toContain("2026-10-03");
    expect(oct).toContain("2026-10-04");
    expect(oct).toEqual([...oct].sort());
    expect(new Set(oct).size).toBe(31);
    // Декабрь не уходит в следующий год.
    expect(monthDates("2026-12").at(-1)).toBe("2026-12-31");
  });
});

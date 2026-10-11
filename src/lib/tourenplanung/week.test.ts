import { describe, expect, it } from "vitest";
import { calendarWeek, resolveCalendarDay } from "./week";

describe("resolveCalendarDay — date= вкладки «День»", () => {
  const today = "2026-10-14";
  it("любая корректная дата, в том числе суббота и воскресенье, остаётся как есть", () => {
    expect(resolveCalendarDay("2026-10-17", today)).toBe("2026-10-17");
    expect(resolveCalendarDay("2026-10-18", today)).toBe("2026-10-18");
    expect(resolveCalendarDay("2025-01-01", today)).toBe("2025-01-01");
  });
  it("мусор, пусто и несуществующий день — сегодня", () => {
    expect(resolveCalendarDay(undefined, today)).toBe(today);
    expect(resolveCalendarDay("", today)).toBe(today);
    expect(resolveCalendarDay("завтра", today)).toBe(today);
    expect(resolveCalendarDay("2026-13-40", today)).toBe(today);
    expect(resolveCalendarDay("2026-10-1", today)).toBe(today);
    expect(resolveCalendarDay("2026-02-31", today)).toBe(today);
  });
  it("год вне 2000–2100 — сегодня: от руки набранный адрес не должен ронять страницу", () => {
    expect(resolveCalendarDay("0000-01-01", today)).toBe(today);
    expect(resolveCalendarDay("9999-12-31", today)).toBe(today);
    expect(resolveCalendarDay("1999-12-31", today)).toBe(today);
    expect(resolveCalendarDay("2101-01-01", today)).toBe(today);
    expect(resolveCalendarDay("2000-01-01", today)).toBe("2000-01-01");
    expect(resolveCalendarDay("2100-12-31", today)).toBe("2100-12-31");
  });
});

describe("calendarWeek — семь календарных дней, пн–вс", () => {
  it("с понедельника по воскресенье, независимо от рабочей недели фирмы", () => {
    const w = calendarWeek("2026-10-12");
    expect(w).toHaveLength(7);
    expect(w[0]).toBe("2026-10-12");
    expect(w[6]).toBe("2026-10-18");
  });
  it("через границу месяца", () => {
    expect(calendarWeek("2026-10-26")[6]).toBe("2026-11-01");
  });
});

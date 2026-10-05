import { describe, it, expect } from "vitest";
import { headcountSeries } from "./headcount";
import { trendMonths } from "./months";

const months = trendMonths("2026-10-05");

describe("headcountSeries", () => {
  it("импорт вчера без дат: одна точка, раньше — null", () => {
    const rows = Array.from({ length: 60 }, () => ({
      employed_since: null,
      internship_started_on: null,
      created_on: "2026-10-04",
      archived_on: null,
    }));
    const s = headcountSeries(rows, months);
    expect(s.values[12]).toBe(60);
    expect(s.values.slice(0, 12).every((v) => v === null)).toBe(true);
    expect(s.dataStart).toBe("2026-10");
  });

  it("архив в мае: в апреле есть, в мае на конец — нет", () => {
    const rows = [
      { employed_since: "2025-01-01", internship_started_on: null, created_on: "2025-01-01", archived_on: "2026-05-20" },
    ];
    const s = headcountSeries(rows, months);
    expect(s.values[months.findIndex((m) => m.month === "2026-04")]).toBe(1);
    expect(s.values[months.findIndex((m) => m.month === "2026-05")]).toBe(0);
  });

  it("прошедшая дата ухода без архива — в списке, значит в точке", () => {
    const rows = [
      { employed_since: "2025-01-01", internship_started_on: null, created_on: "2025-01-01", archived_on: null },
    ];
    expect(headcountSeries(rows, months).values[12]).toBe(1);
  });

  it("стажёр без договора входит по началу практики", () => {
    const rows = [
      { employed_since: null, internship_started_on: "2026-09-14", created_on: "2026-09-10", archived_on: null },
    ];
    const s = headcountSeries(rows, months);
    expect(s.values[months.findIndex((m) => m.month === "2026-08")]).toBeNull();
    expect(s.values[months.findIndex((m) => m.month === "2026-09")]).toBe(1);
  });

  it("нет сотрудников: всё null, dataStart пуст", () => {
    const s = headcountSeries([], months);
    expect(s.values.every((v) => v === null)).toBe(true);
    expect(s.dataStart).toBeNull();
  });

  it("все в архиве до окна: после начала данных — ноль, не null", () => {
    const rows = [
      { employed_since: "2025-01-01", internship_started_on: null, created_on: "2025-01-01", archived_on: "2025-02-01" },
    ];
    const s = headcountSeries(rows, months);
    expect(s.values[0]).toBe(0);
    expect(s.dataStart).toBe("2025-01");
  });

  it("договор в будущем, карточка заведена раньше: человек в «сейчас»", () => {
    const rows = [
      { employed_since: "2026-11-01", internship_started_on: null, created_on: "2026-08-15", archived_on: null },
    ];
    const s = headcountSeries(rows, months);
    expect(s.values[12]).toBe(1);
    expect(s.dataStart).toBe("2026-08");
  });

  it("«сейчас» = число людей не в архиве (плитка «всего»)", () => {
    const rows = [
      { employed_since: "2026-12-01", internship_started_on: null, created_on: "2026-09-01", archived_on: null },
      { employed_since: null, internship_started_on: "2026-09-14", created_on: "2026-09-10", archived_on: null },
      { employed_since: null, internship_started_on: null, created_on: "2026-10-04", archived_on: null },
      // архив сегодня: в плитке «всего» его нет, и в точке «сейчас» тоже
      { employed_since: "2025-01-01", internship_started_on: null, created_on: "2025-01-01", archived_on: "2026-10-05" },
    ];
    const s = headcountSeries(rows, months);
    expect(s.values[12]).toBe(rows.filter((r) => r.archived_on === null).length);
  });
});

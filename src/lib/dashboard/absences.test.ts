import { describe, it, expect } from "vitest";
import { absenceSeries, clipAtArchive } from "./absences";
import { trendMonths } from "./months";

const months = trendMonths("2026-10-05");
const noHol = new Set<string>();

describe("absenceSeries", () => {
  it("отпуск через границу месяца делится по рабочим дням", () => {
    const s = absenceSeries(
      [{ employee_id: "a", kind: "vacation", starts_on: "2026-08-27", ends_on: "2026-09-04" }],
      months,
      "mon_fri",
      noHol,
    );
    // чт 27, пт 28, пн 31 (решение контроллера R1: 3, не 2)
    expect(s.vacation[months.findIndex((m) => m.month === "2026-08")]).toBe(3);
    expect(s.vacation[months.findIndex((m) => m.month === "2026-09")]).toBe(4); // вт 1 – пт 4
  });

  it("больничный тоже в рабочих днях, открытый — по сегодня", () => {
    const s = absenceSeries(
      [{ employee_id: "a", kind: "sick", starts_on: "2026-10-01", ends_on: null }],
      months,
      "mon_fri",
      noHol,
    );
    expect(s.sick[12]).toBe(3); // чт 1, пт 2, пн 5
  });

  it("unpaid и other — в «прочее»", () => {
    const s = absenceSeries(
      [
        { employee_id: "a", kind: "unpaid", starts_on: "2026-09-07", ends_on: "2026-09-07" },
        { employee_id: "b", kind: "other", starts_on: "2026-09-08", ends_on: "2026-09-08" },
      ],
      months,
      "mon_fri",
      noHol,
    );
    expect(s.other[months.findIndex((m) => m.month === "2026-09")]).toBe(2);
  });

  it("праздник не считается рабочим днём", () => {
    const s = absenceSeries(
      [{ employee_id: "a", kind: "vacation", starts_on: "2026-10-01", ends_on: "2026-10-05" }],
      months,
      "mon_fri",
      new Set(["2026-10-02"]),
    );
    expect(s.vacation[12]).toBe(2); // чт 1, пн 5
  });
});

describe("clipAtArchive — отсутствия ушедших до дня архива", () => {
  it("открытый больничный человека в архиве 3 месяца: после месяца архива — ноль", () => {
    // Архив 15.07.2026 (ср): последний день — вт 14.07.
    const rows = clipAtArchive(
      [{ employee_id: "gone", kind: "sick", starts_on: "2026-07-01", ends_on: null }],
      new Map([["gone", "2026-07-15"]]),
    );
    const s = absenceSeries(rows, months, "mon_fri", noHol);
    const jul = months.findIndex((m) => m.month === "2026-07");
    expect(s.sick[jul]).toBe(10); // ср 1 – вт 14: 1,2,3,6,7,8,9,10,13,14
    expect(s.sick.slice(jul + 1)).toEqual([0, 0, 0]); // август, сентябрь, октябрь
  });

  it("день архива не считается; отсутствие после архива выпадает; активные — как есть", () => {
    const rows = clipAtArchive(
      [
        { employee_id: "gone", kind: "vacation", starts_on: "2026-07-13", ends_on: "2026-07-24" },
        { employee_id: "gone", kind: "vacation", starts_on: "2026-08-03", ends_on: "2026-08-07" },
        { employee_id: "gone", kind: "vacation", starts_on: "2026-07-01", ends_on: "2026-07-03" },
        { employee_id: "here", kind: "sick", starts_on: "2026-07-01", ends_on: null },
      ],
      new Map([["gone", "2026-07-15"]]),
    );
    expect(rows).toEqual([
      { employee_id: "gone", kind: "vacation", starts_on: "2026-07-13", ends_on: "2026-07-14" },
      { employee_id: "gone", kind: "vacation", starts_on: "2026-07-01", ends_on: "2026-07-03" },
      { employee_id: "here", kind: "sick", starts_on: "2026-07-01", ends_on: null },
    ]);
  });
});

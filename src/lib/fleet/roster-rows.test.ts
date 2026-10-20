import { describe, expect, it } from "vitest";
import { freeToday, serviceRows } from "./roster-rows";

describe("freeToday", () => {
  const rows = [
    { id: "a", plate: "KW BL 1", stage: "free" as const, awayText: "Урлауб по 8.10" },
    { id: "b", plate: "KW BL 2", stage: "free" as const, awayText: null },
    { id: "c", plate: "KW BL 3", stage: "working" as const, awayText: null },
    { id: "d", plate: "KW BL 4", stage: "defect" as const, awayText: null },
  ];
  it("берёт только стадию «свободна»; причина — отсутствие водителя или «без водителя»", () => {
    expect(freeToday(rows, "без водителя")).toEqual([
      { id: "a", plate: "KW BL 1", reason: "Урлауб по 8.10" },
      { id: "b", plate: "KW BL 2", reason: "без водителя" },
    ]);
  });
  it("пустой парк и парк без свободных — пусто", () => {
    expect(freeToday([], "x")).toEqual([]);
    expect(freeToday(rows.slice(2), "x")).toEqual([]);
  });
});

describe("serviceRows", () => {
  it("только машины с внесённой базой ТО; kmLeft — из здоровья", () => {
    const r = serviceRows(
      [
        { id: "a", plate: "A", last_service_odometer: 100000, stage: "service_overdue" as const },
        { id: "b", plate: "B", last_service_odometer: 0, stage: "service_overdue" as const }, // импорт без ТО
        { id: "c", plate: "C", last_service_odometer: null, stage: "service_overdue" as const },
        { id: "d", plate: "D", last_service_odometer: 5000, stage: "service_overdue" as const }, // нет строки здоровья
      ],
      new Map([
        ["a", -120],
        ["b", -149000],
        ["c", 500],
      ]),
    );
    expect(r).toEqual([{ id: "a", plate: "A", kmLeft: -120 }]);
  });

  it("машина на ремонте или сломанная с остатком ≤ 2000 км — не в группе (стадия не «service»)", () => {
    const r = serviceRows(
      [
        { id: "a", plate: "A", last_service_odometer: 100000, stage: "service_overdue" as const },
        { id: "b", plate: "B", last_service_odometer: 100000, stage: "in_repair" as const },
        { id: "c", plate: "C", last_service_odometer: 100000, stage: "broken" as const },
      ],
      new Map([
        ["a", 1500],
        ["b", 1200],
        ["c", -50],
      ]),
    );
    expect(r).toEqual([{ id: "a", plate: "A", kmLeft: 1500 }]);
  });
});

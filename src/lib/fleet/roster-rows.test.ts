import { describe, expect, it } from "vitest";
import { freeToday, serviceRows } from "./roster-rows";

describe("freeToday", () => {
  const rows = [
    { id: "a", plate: "KW BL 1", stage: "free" as const, awayText: "Урлауб по 8.10" },
    { id: "b", plate: "KW BL 2", stage: "free" as const, awayText: null },
    { id: "c", plate: "KW BL 3", stage: "working" as const, awayText: null },
    { id: "d", plate: "KW BL 4", stage: "service" as const, awayText: null },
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
        { id: "a", plate: "A", last_service_odometer: 100000 },
        { id: "b", plate: "B", last_service_odometer: 0 }, // импорт без ТО
        { id: "c", plate: "C", last_service_odometer: null },
        { id: "d", plate: "D", last_service_odometer: 5000 }, // нет строки здоровья
      ],
      new Map([
        ["a", -120],
        ["b", -149000],
        ["c", 500],
      ]),
    );
    expect(r).toEqual([{ id: "a", plate: "A", kmLeft: -120 }]);
  });
});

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

  it("машина на ремонте или сломанная со «скоро ТО» — не в группе: пока ремонт не закрыт, это не дело", () => {
    const r = serviceRows(
      [
        { id: "a", plate: "A", last_service_odometer: 100000, stage: "service_overdue" as const },
        { id: "b", plate: "B", last_service_odometer: 100000, stage: "in_repair" as const, serviceOverdue: false },
        { id: "c", plate: "C", last_service_odometer: 100000, stage: "broken" as const },
      ],
      new Map([
        ["a", 1500],
        ["b", 1200],
        ["c", 900],
      ]),
    );
    expect(r).toEqual([{ id: "a", plate: "A", kmLeft: 1500 }]);
  });

  // Решение владельца №31 от 25.11: список поднимает такую машину наверх с красной
  // пометкой — блок «Требует внимания» на том же экране называет её тоже.
  it("машина на ремонте или сломанная с ПРОСРОЧЕННЫМ ТО — в группе", () => {
    const r = serviceRows(
      [
        { id: "b", plate: "B", last_service_odometer: 100000, stage: "in_repair" as const, serviceOverdue: true },
        { id: "c", plate: "C", last_service_odometer: 100000, stage: "broken" as const, serviceOverdue: true },
        // Без внесённого первого ТО про сервис сказать нечего — даже если признак пришёл.
        { id: "d", plate: "D", last_service_odometer: 0, stage: "in_repair" as const, serviceOverdue: true },
        // Доступная машина без сервисной стадии (в работе) в группу не идёт, что бы ни пришло.
        { id: "e", plate: "E", last_service_odometer: 100000, stage: "working" as const, serviceOverdue: true },
      ],
      new Map([
        ["b", -900],
        ["c", 300],
        ["d", -134000],
        ["e", 9000],
      ]),
    );
    expect(r).toEqual([
      { id: "b", plate: "B", kmLeft: -900 },
      { id: "c", plate: "C", kmLeft: 300 },
    ]);
  });
});

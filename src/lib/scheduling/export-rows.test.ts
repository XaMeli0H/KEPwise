import { describe, expect, it } from "vitest";
import { schedulingExportRows } from "./export-rows";

const tr = (k: string) => k;
const names = new Map([["e1", "Anna"]]);
const leaves = [{ employee_id: "e1", leave_type: "vacation", starts_on: "2026-08-03", ends_on: "2026-08-07", status: "approved" }];
const sick = [{ employee_id: "e1", starts_on: "2026-07-01", ends_on: "2026-07-02" }];

describe("schedulingExportRows", () => {
  it("по праву «Отчёты» больничные входят (решение владельца 12)", () => {
    const rows = schedulingExportRows({ leaves, sick, names, isProvider: false, tr });
    expect(rows.map((r) => r[1])).toEqual(["onSick", "vacation"]);
  });
  it("провайдеру больничных нет никогда, есть пометка", () => {
    const rows = schedulingExportRows({ leaves, sick, names, isProvider: true, tr });
    expect(rows.some((r) => r[1] === "onSick")).toBe(false);
    expect(rows.some((r) => r[0] === "sickProviderBlocked")).toBe(true);
  });
  it("читатель вернул больничные провайдеру — всё равно не попадают (двойной замок)", () => {
    const rows = schedulingExportRows({ leaves: [], sick, names, isProvider: true, tr });
    expect(rows).toEqual([["sickProviderBlocked", "", "", "", ""]]);
  });
});

// «Все локации» (07.10): первая колонка — ТЕКУЩАЯ локация сотрудника (у переехавшего
// строки отсутствий переписаны на новое депо, так и подписано в шапке).
describe("schedulingExportRows — колонка локации", () => {
  const names2 = new Map([["e1", "Anna"], ["e2", "Boris"]]);
  const location = new Map([["e1", "Основная"], ["e2", "Süd"]]);
  const leaves2 = [
    { employee_id: "e2", leave_type: "vacation", starts_on: "2026-09-01", ends_on: "2026-09-05", status: "planned" },
    ...leaves,
  ];
  it("локация первой колонкой, сортировка по дате начала сохраняется", () => {
    const rows = schedulingExportRows({ leaves: leaves2, sick, names: names2, isProvider: false, tr, location });
    expect(rows).toEqual([
      ["Основная", "Anna", "onSick", "2026-07-01", "2026-07-02", ""],
      ["Основная", "Anna", "vacation", "2026-08-03", "2026-08-07", "statusApproved"],
      ["Süd", "Boris", "vacation", "2026-09-01", "2026-09-05", "statusPlanned"],
    ]);
  });
  it("пометка провайдеру — той же ширины", () => {
    const rows = schedulingExportRows({ leaves: [], sick, names: names2, isProvider: true, tr, location });
    expect(rows).toEqual([["sickProviderBlocked", "", "", "", "", ""]]);
  });
  it("без location — прежние пять колонок", () => {
    const rows = schedulingExportRows({ leaves, sick: [], names, isProvider: false, tr });
    expect(rows[0]).toHaveLength(5);
  });
});

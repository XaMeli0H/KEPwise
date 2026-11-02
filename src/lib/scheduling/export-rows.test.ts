import { describe, expect, it } from "vitest";
import { groupExportRowsByEmployee, schedulingExportRows } from "./export-rows";

const tr = (k: string) => k;
const names = new Map([["e1", "Anna"]]);
const leaves = [{ employee_id: "e1", leave_type: "vacation", starts_on: "2026-08-03", ends_on: "2026-08-07", status: "approved" }];
const sick = [{ employee_id: "e1", starts_on: "2026-07-01", ends_on: "2026-07-02" }];
// Дни — как в остатке отпуска: пн–пт, без праздников. В тестах — простая заглушка.
const days = (_e: string, from: string, to: string | null) =>
  to === null ? -1 : Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;

describe("schedulingExportRows", () => {
  it("по праву «Отчёты» больничные входят (решение владельца 12)", () => {
    const rows = schedulingExportRows({ leaves, sick, names, isProvider: false, tr, days });
    expect(rows.map((r) => r[1])).toEqual(["onSick", "vacation"]);
  });
  it("провайдеру больничных нет никогда, есть пометка", () => {
    const rows = schedulingExportRows({ leaves, sick, names, isProvider: true, tr, days });
    expect(rows.some((r) => r[1] === "onSick")).toBe(false);
    expect(rows.some((r) => r[0] === "sickProviderBlocked")).toBe(true);
  });
  it("читатель вернул больничные провайдеру — всё равно не попадают (двойной замок)", () => {
    const rows = schedulingExportRows({ leaves: [], sick, names, isProvider: true, tr, days });
    expect(rows).toEqual([["sickProviderBlocked", "", "", "", "", ""]]);
  });
  it("открытый больничный (ends_on null) не роняет выгрузку: пустое «по», дни — счётчику с null", () => {
    const rows = schedulingExportRows({
      leaves: [], sick: [{ employee_id: "e1", starts_on: "2026-10-28", ends_on: null }], names, isProvider: false, tr, days,
    });
    expect(rows).toEqual([["Anna", "onSick", "2026-10-28", null, -1, ""]]);
  });
  it("колонка «Дни» — по правилу остатка отпуска, через переданный счётчик (02.11)", () => {
    const rows = schedulingExportRows({ leaves, sick, names, isProvider: false, tr, days });
    expect(rows).toEqual([
      ["Anna", "onSick", "2026-07-01", "2026-07-02", 2, ""],
      ["Anna", "vacation", "2026-08-03", "2026-08-07", 5, "statusApproved"],
    ]);
  });
});

// Просьба коллеги 02.11: все отсутствия одного человека подряд, а не вперемешку по
// датам — иначе отпуска сотрудника за год ищут по всему списку.
describe("schedulingExportRows — порядок по сотруднику", () => {
  const names2 = new Map([["e1", "Anna"], ["e2", "Boris"]]);
  it("сначала по имени, внутри — по дате начала", () => {
    const rows = schedulingExportRows({
      leaves: [
        { employee_id: "e2", leave_type: "vacation", starts_on: "2026-01-05", ends_on: "2026-01-09", status: "approved" },
        { employee_id: "e1", leave_type: "vacation", starts_on: "2026-09-07", ends_on: "2026-09-11", status: "planned" },
        { employee_id: "e1", leave_type: "vacation", starts_on: "2026-03-02", ends_on: "2026-03-06", status: "approved" },
      ],
      sick: [{ employee_id: "e2", starts_on: "2026-01-02", ends_on: "2026-01-02" }],
      names: names2,
      isProvider: false,
      tr,
      days,
    });
    expect(rows.map((r) => `${r[0]} ${r[2]}`)).toEqual([
      "Anna 2026-03-02",
      "Anna 2026-09-07",
      "Boris 2026-01-02",
      "Boris 2026-01-05",
    ]);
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
  it("локация первой колонкой, порядок по имени и дате сохраняется", () => {
    const rows = schedulingExportRows({ leaves: leaves2, sick, names: names2, isProvider: false, tr, location, days });
    expect(rows).toEqual([
      ["Основная", "Anna", "onSick", "2026-07-01", "2026-07-02", 2, ""],
      ["Основная", "Anna", "vacation", "2026-08-03", "2026-08-07", 5, "statusApproved"],
      ["Süd", "Boris", "vacation", "2026-09-01", "2026-09-05", 5, "statusPlanned"],
    ]);
  });
  it("пометка провайдеру — той же ширины", () => {
    const rows = schedulingExportRows({ leaves: [], sick, names: names2, isProvider: true, tr, location, days });
    expect(rows).toEqual([["sickProviderBlocked", "", "", "", "", "", ""]]);
  });
  it("без location — шесть колонок", () => {
    const rows = schedulingExportRows({ leaves, sick: [], names, isProvider: false, tr, days });
    expect(rows[0]).toHaveLength(6);
  });
});

// PDF (02.11): блок на сотрудника — имя (и локация), итог дней по видам, таблица без имени.
describe("groupExportRowsByEmployee", () => {
  const names2 = new Map([["e1", "Anna"], ["e2", "Boris"]]);
  const sick2 = [...sick, { employee_id: "e2", starts_on: "2026-02-02", ends_on: "2026-02-03" }];
  it("один блок на человека, итог по видам, строки без колонки имени", () => {
    const rows = schedulingExportRows({ leaves, sick: sick2, names: names2, isProvider: false, tr, days });
    const groups = groupExportRowsByEmployee(rows, { withLoc: false });
    expect(groups.map((g) => g.title)).toEqual(["Anna", "Boris"]);
    expect(groups[0].summary).toEqual([
      ["onSick", 2],
      ["vacation", 5],
    ]);
    expect(groups[0].rows).toEqual([
      ["onSick", "2026-07-01", "2026-07-02", 2, ""],
      ["vacation", "2026-08-03", "2026-08-07", 5, "statusApproved"],
    ]);
    expect(groups[1].summary).toEqual([["onSick", 2]]);
  });
  it("с локацией — она в заголовке блока, а не в строках", () => {
    const location = new Map([["e1", "Основная"], ["e2", "Süd"]]);
    const rows = schedulingExportRows({ leaves, sick: sick2, names: names2, isProvider: false, tr, location, days });
    const groups = groupExportRowsByEmployee(rows, { withLoc: true });
    expect(groups.map((g) => g.title)).toEqual(["Anna · Основная", "Boris · Süd"]);
    expect(groups[0].rows[0]).toEqual(["onSick", "2026-07-01", "2026-07-02", 2, ""]);
  });
  it("тёзки из разных локаций — разные блоки", () => {
    const location = new Map([["e1", "Основная"], ["e2", "Süd"]]);
    const twins = new Map([["e1", "Anna"], ["e2", "Anna"]]);
    const rows = schedulingExportRows({ leaves, sick: sick2, names: twins, isProvider: false, tr, location, days });
    expect(groupExportRowsByEmployee(rows, { withLoc: true })).toHaveLength(2);
  });
  it("пометка провайдера в блоки не попадает", () => {
    const rows = schedulingExportRows({ leaves, sick: sick2, names: names2, isProvider: true, tr, days });
    const groups = groupExportRowsByEmployee(rows, { withLoc: false, skipFirstCell: "sickProviderBlocked" });
    expect(groups.map((g) => g.title)).toEqual(["Anna"]);
  });
});

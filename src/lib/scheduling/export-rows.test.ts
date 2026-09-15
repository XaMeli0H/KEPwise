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

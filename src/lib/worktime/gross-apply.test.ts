import { describe, expect, it } from "vitest";
import { splitGrossRows } from "./gross-apply";

describe("splitGrossRows", () => {
  const current = new Map<string, number | null>([
    ["a", 250000],
    ["b", null],
    ["c", 0],
  ]);
  it("та же сумма — без изменений; новая, другая или не внесённая — писать", () => {
    const r = splitGrossRows(
      [
        { employeeId: "a", cents: 250000 },
        { employeeId: "b", cents: 100 },
        { employeeId: "c", cents: 0 },
        { employeeId: "d", cents: 5 },
        { employeeId: "a2", cents: 1 },
      ],
      current,
    );
    expect(r.unchanged).toBe(2);
    expect(r.toWrite.map((x) => x.employeeId)).toEqual(["b", "d", "a2"]);
  });
  it("0 против «не внесено» — это изменение", () => {
    expect(splitGrossRows([{ employeeId: "b", cents: 0 }], current)).toEqual({ toWrite: [{ employeeId: "b", cents: 0 }], unchanged: 0 });
  });
});

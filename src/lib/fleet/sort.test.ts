import { describe, expect, it } from "vitest";
import { compareFleetNumbers } from "./sort";

describe("compareFleetNumbers", () => {
  it("сортирует номера численно: 2 < 10", () => {
    expect(["10", "2", "1"].sort(compareFleetNumbers)).toEqual(["1", "2", "10"]);
  });

  it("нечисловые (старые) номера уходят в конец по алфавиту", () => {
    expect(["B-02", "3", "B-01", "12"].sort(compareFleetNumbers)).toEqual([
      "3",
      "12",
      "B-01",
      "B-02",
    ]);
  });

  it("терпит null/undefined/пустые", () => {
    expect(compareFleetNumbers(null, "1")).toBeGreaterThan(0);
    expect(compareFleetNumbers("1", undefined)).toBeLessThan(0);
    expect(compareFleetNumbers("", "")).toBe(0);
  });
});

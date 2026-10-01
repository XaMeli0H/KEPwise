import { describe, expect, it } from "vitest";
import { compareFleetNumbers, comparePlates } from "./sort";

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

describe("сортировка по цифрам госномера", () => {
  it("по числу, а не по буквам района; без цифр — в конец", () => {
    const plates = ["KW BL 200", "KW BL 11", "B-KEP 7", "KW BL 10", "OHNE", "B-KEP 10", "KW BL 100E"];
    expect([...plates].sort(comparePlates)).toEqual([
      "B-KEP 7", "B-KEP 10", "KW BL 10", "KW BL 11", "KW BL 100E", "KW BL 200", "OHNE",
    ]);
  });
});

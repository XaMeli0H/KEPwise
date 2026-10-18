import { describe, expect, it } from "vitest";
import { pageLines } from "./text";

describe("pageLines", () => {
  it("ячейки строки через один пробел, строки по порядку", () => {
    const page = {
      page: 1,
      rows: [
        { y: 20, cells: [{ x: 1, s: "05.05.2026" }, { x: 50, s: "0,20" }, { x: 90, s: "Euro" }] },
        { y: 10, cells: [{ x: 1, s: "Haftungsanerkenntnis" }] },
      ],
    };
    expect(pageLines(page)).toEqual(["05.05.2026 0,20 Euro", "Haftungsanerkenntnis"]);
  });
});

import { describe, expect, it } from "vitest";
import { pdfPoolRows } from "./sheet-pdf";

const dl = (d: number[]) => d.map((i) => ["Mo", "Di", "Mi", "Do", "Fr"][i]).join("–");

describe("pdfPoolRows — пулы листа в PDF (/qa 02.10)", () => {
  it("все группы пусты — каждая печатается с «—», а не пропадает", () => {
    expect(pdfPoolRows({ absent: [], flex: [], interns: [] } as never, dl)).toEqual([
      ["Urlaub / Krank", "—"],
      ["Flex", "—"],
      ["Praktikanten", "—"],
    ]);
  });
  it("заполненная группа — люди, пустая рядом — «—»", () => {
    const rows = pdfPoolRows(
      { absent: [{ name: "Ion", reason: "vacation", days: [0, 1] }], flex: [], interns: [] } as never,
      dl,
    );
    expect(rows[0]).toEqual(["Urlaub / Krank", "Ion (Urlaub Mo–Di)"]);
    expect(rows[1]).toEqual(["Flex", "—"]);
  });
});

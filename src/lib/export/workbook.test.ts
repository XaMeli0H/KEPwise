import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { buildWorkbook } from "./workbook";

async function read(spec: Parameters<typeof buildWorkbook>[0]) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load((await buildWorkbook(spec)) as unknown as ArrayBuffer);
  return wb.worksheets[0];
}

describe("buildWorkbook: dateColumns", () => {
  it("ISO-строка в перечисленной колонке — Date с форматом dd.mm.yyyy; пустое, null и не-дата остаются", async () => {
    const ws = await read({
      sheetName: "S",
      headers: ["a", "b", "c"],
      rows: [
        ["2026-10-05", "2026-10-05", "x"],
        ["", "не дата", null],
        [null, "2026-10-06", 5],
      ],
      dateColumns: [0],
    });
    const d = ws.getCell("A2");
    expect(d.value).toBeInstanceOf(Date);
    expect((d.value as Date).toISOString().slice(0, 10)).toBe("2026-10-05");
    expect(d.numFmt).toBe("dd.mm.yyyy");
    expect(ws.getCell("A3").value).toBe("");
    expect(ws.getCell("A4").value).toBe("");
    // Колонка вне списка не тронута: строка-дата остаётся строкой.
    expect(ws.getCell("B2").value).toBe("2026-10-05");
    expect(ws.getCell("B3").value).toBe("не дата");
    expect(ws.getCell("C4").value).toBe(5);
  });
});

describe("buildWorkbook: footer", () => {
  it("строки под таблицей через пустую, объединены по колонкам и не раздувают первую колонку", async () => {
    const long = "очень длинная пояснительная строка ".repeat(6);
    const withFooter = await read({ sheetName: "S", headers: ["a", "b", "c"], rows: [["x", "y", "z"]], footer: ["итог", long] });
    const plain = await read({ sheetName: "S", headers: ["a", "b", "c"], rows: [["x", "y", "z"]] });
    expect(withFooter.getCell("A3").value).toBeNull();
    expect(withFooter.getCell("A4").value).toBe("итог");
    expect(withFooter.getCell("A5").value).toBe(long);
    expect(withFooter.getCell("C4").master.address).toBe("A4");
    expect(withFooter.getCell("C5").master.address).toBe("A5");
    expect(withFooter.getColumn(1).width).toBe(plain.getColumn(1).width);
  });
});

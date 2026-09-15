import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { MAX_UNCOMPRESSED_BYTES, zipUncompressedSize } from "./zip-size";

/** Минимальный zip без данных: только центральный каталог и EOCD с заявленными размерами. */
function fakeZip(sizes: number[], opts: { entriesField?: number } = {}): Uint8Array {
  const name = new TextEncoder().encode("a.xml");
  const cd: number[] = [];
  const u16 = (v: number) => [v & 0xff, (v >>> 8) & 0xff];
  const u32 = (v: number) => [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff];
  for (const size of sizes) {
    cd.push(...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0), ...u16(8), ...u16(0), ...u16(0),
      ...u32(0), ...u32(100), ...u32(size), ...u16(name.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0),
      ...u32(0), ...u32(0), ...name);
  }
  const entries = opts.entriesField ?? sizes.length;
  const eocd = [...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(entries), ...u16(entries), ...u32(cd.length), ...u32(0), ...u16(0)];
  return new Uint8Array([...cd, ...eocd]);
}

describe("zipUncompressedSize", () => {
  it("sums declared uncompressed sizes", () => {
    expect(zipUncompressedSize(fakeZip([1000, 2500]))).toBe(3500);
  });
  it("a bomb declares more than the limit", () => {
    expect(zipUncompressedSize(fakeZip([20 * 1024 * 1024, 20 * 1024 * 1024]))!).toBeGreaterThan(MAX_UNCOMPRESSED_BYTES);
  });
  it("zip64 markers count as over the limit", () => {
    expect(zipUncompressedSize(fakeZip([0xffffffff]))).toBe(Infinity);
    expect(zipUncompressedSize(fakeZip([1], { entriesField: 0xffff }))).toBe(Infinity);
  });
  it("not a zip / truncated directory → null", () => {
    expect(zipUncompressedSize(new TextEncoder().encode("Datum;Karte;Liter\n1;2;3\n".repeat(3)))).toBeNull();
    expect(zipUncompressedSize(new Uint8Array(5))).toBeNull();
    const broken = fakeZip([10]);
    broken[0] = 0; // подпись записи каталога испорчена
    expect(zipUncompressedSize(broken)).toBeNull();
  });
  it("a real xlsx written by exceljs is readable and small", async () => {
    const wb = new ExcelJS.Workbook();
    wb.addWorksheet("Umsatzliste").addRow(["Kunden-Nr.", "Karten-Nr."]);
    const buf = new Uint8Array(await wb.xlsx.writeBuffer());
    const size = zipUncompressedSize(buf);
    expect(size).toBeGreaterThan(0);
    expect(size!).toBeLessThan(MAX_UNCOMPRESSED_BYTES);
  });
});

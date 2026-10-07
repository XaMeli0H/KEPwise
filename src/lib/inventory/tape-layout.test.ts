import { describe, expect, it } from "vitest";
import { nameWidthPt, numberWidthPt, tapeLayout, tapeNameText } from "./tape-layout";

const PT_180 = 72 / 180;
const MM = 72 / 25.4;
const LONG = "BÜRO-ABTEILUNG-2024-0042-ÄÖÜ-LANGE-NUMM";
const one = (number: string) => ({ number, name: null });

describe("tapeLayout", () => {
  it("P750W, 24 мм: QR 5 точек на модуль, страница во всю ширину ленты, не короче отмотки", () => {
    const g = tapeLayout("PT-P750W", 24, [one("INV-00001")], false)!;
    expect(g).not.toBeNull();
    expect(g.lengthMm).toBeGreaterThanOrEqual(24.5);
    expect(g.qr.moduleDots).toBe(5);
    expect(g.qr.sizePt).toBeCloseTo(125 * PT_180, 6);
    expect(g.pageHeightPt).toBeCloseTo(24 * MM, 6);
    expect(g.pageWidthPt).toBeCloseTo(g.lengthMm * MM, 6);
  });

  it("длинный свой номер на 9 мм не урезан, одной строкой и не мельче 6 pt", () => {
    const g = tapeLayout("PT-P750W", 9, [one(LONG)], false)!;
    expect(g.text.numberLines[0]).toHaveLength(1);
    expect(g.text.numberLines[0].join("")).toBe(LONG);
    expect(g.text.numberFontPt[0]).toBeGreaterThanOrEqual(6);
  });

  it("на 24 мм длинный номер переносится в две строки без потери знаков", () => {
    const g = tapeLayout("PT-P750W", 24, [one(LONG)], false)!;
    expect(g.text.numberLines[0]).toHaveLength(2);
    expect(g.text.numberLines[0].join("")).toBe(LONG);
  });

  it("INV-00001 на 24 мм — офисная наклейка: не длиннее 55 мм, номер одной строкой от 14 pt", () => {
    const g = tapeLayout("PT-P750W", 24, [one("INV-00001")], false)!;
    expect(g.lengthMm).toBeLessThanOrEqual(55);
    expect(g.text.numberFontPt[0]).toBeGreaterThanOrEqual(14);
    expect(g.text.numberLines[0]).toEqual(["INV-00001"]);
  });

  it("LAGER-MÜNCHEN-W на 24 мм: не урезан и не длиннее «поля + QR + тихая зона + 40 мм + 2 мм»", () => {
    const g = tapeLayout("PT-P750W", 24, [one("LAGER-MÜNCHEN-W")], false)!;
    expect(g.text.numberLines[0].join("")).toBe("LAGER-MÜNCHEN-W");
    const mmPerDot = 25.4 / 180;
    const bound = (4 * 5 + 125 + 4 * 5) * mmPerDot + 40 + 2 + 2 * mmPerDot;
    expect(g.lengthMm).toBeLessThanOrEqual(bound);
    expect(g.text.numberFontPt[0]).toBeGreaterThanOrEqual(14);
  });

  it("между QR и текстом — 4 модуля тихой зоны", () => {
    for (const tape of [9, 12, 18, 24] as const) {
      const g = tapeLayout("PT-P750W", tape, [one("INV-00001")], false)!;
      expect(g.text.xPt - (g.qr.xPt + g.qr.sizePt)).toBeCloseTo(4 * g.qr.moduleDots * PT_180, 6);
    }
  });

  it("каждая строка номера по настоящей ширине шрифта помещается в ширину текста", () => {
    const numbers = ["INV-00001", "MÖBEL-WM-0001", "LAGER-MÜNCHEN-W", "MWM-WAWA", LONG, "A1", "WWWWWWWWWWWW"];
    for (const tape of [9, 12, 18, 24] as const) {
      for (const showName of [false, true]) {
        const g = tapeLayout("PT-P750W", tape, numbers.map((n) => ({ number: n, name: "Bürostuhl" })), showName)!;
        g.text.numberLines.forEach((lines, i) => {
          expect(lines.join("")).toBe(numbers[i]);
          for (const line of lines) {
            expect(numberWidthPt(line, g.text.numberFontPt[i])).toBeLessThanOrEqual(g.text.widthPt + 1e-9);
          }
        });
        expect(g.text.xPt + g.text.widthPt).toBeLessThanOrEqual(g.pageWidthPt - 2 * MM + 1e-9);
      }
    }
  });

  it("незнакомый знак считается по самой широкой букве — с запасом", () => {
    expect(numberWidthPt("字", 10)).toBeGreaterThanOrEqual(numberWidthPt("W", 10));
  });

  it("пачка — одна геометрия, длина по самой длинной наклейке", () => {
    const short = tapeLayout("PT-P750W", 24, [one("INV-00001")], false)!;
    const batch = tapeLayout("PT-P750W", 24, [one("INV-00001"), one(LONG)], false)!;
    expect(batch.text.numberLines).toHaveLength(2);
    expect(batch.text.numberFontPt).toHaveLength(2);
    expect(batch.lengthMm).toBeGreaterThan(short.lengthMm);
  });

  it("название — только на ленте от 18 мм", () => {
    const label = [{ number: "INV-00001", name: "Bohrmaschine Makita" }];
    expect(tapeLayout("PT-P750W", 12, label, true)!.text.nameFontPt).toBeNull();
    expect(tapeLayout("PT-P750W", 18, label, true)!.text.nameFontPt).toEqual(expect.any(Number));
    expect(tapeLayout("PT-P750W", 18, label, false)!.text.nameFontPt).toBeNull();
  });

  it("лента без места под QR — null", () => {
    expect(tapeLayout("PT-P750W", 6, [one("INV-00001")], false)).toBeNull();
    expect(tapeLayout("PT-P750W", 36, [one("INV-00001")], false)).toBeNull();
  });

  it("координаты QR — целые точки принтера", () => {
    const g = tapeLayout("PT-P750W", 24, [one("INV-00001")], false)!;
    expect((g.qr.xPt / (72 / 180)) % 1).toBe(0);
    expect((g.qr.yPt / (72 / 180)) % 1).toBe(0);
    const whole = (v: number) => Math.abs(v - Math.round(v)) < 1e-9;
    for (const tape of [9, 12, 18, 24] as const) {
      for (const labels of [[one("A1")], [one("INV-00001")], [one(LONG)]]) {
        const gt = tapeLayout("PT-P750W", tape, labels, false)!;
        expect(whole(gt.qr.xPt / PT_180)).toBe(true);
        expect(whole(gt.qr.yPt / PT_180)).toBe(true);
      }
    }
    const g360 = tapeLayout("PT-P950NW", 36, [one("INV-00001")], false)!;
    expect(whole(g360.qr.xPt / (72 / 360))).toBe(true);
    expect(whole(g360.qr.yPt / (72 / 360))).toBe(true);
  });

  it("QR лежит в печатной полосе, а текст — правее QR и внутри страницы", () => {
    const g = tapeLayout("PT-P750W", 24, [one("INV-00001")], false)!;
    expect(g.text.bandTopPt).toBeCloseTo(21 * PT_180, 6);
    expect(g.text.bandHeightPt).toBeCloseTo(128 * PT_180, 6);
    expect(g.qr.yPt).toBeGreaterThanOrEqual(g.text.bandTopPt);
    expect(g.qr.yPt + g.qr.sizePt).toBeLessThanOrEqual(g.text.bandTopPt + g.text.bandHeightPt + 1e-9);
    expect(g.qr.xPt).toBeCloseTo(4 * 5 * PT_180, 6);
    expect(g.text.xPt).toBeGreaterThan(g.qr.xPt + g.qr.sizePt);
    expect(g.text.xPt + g.text.widthPt).toBeLessThanOrEqual(g.pageWidthPt - 2 * MM + 1e-9);
  });

  it("короче минимальной отмотки — содержимое по центру отрезка", () => {
    const g = tapeLayout("PT-P750W", 9, [one("A1")], false)!;
    expect(g.lengthMm).toBeCloseTo(24.5, 0);
    const left = g.qr.xPt - 4 * 2 * PT_180;
    const right = g.pageWidthPt - (g.text.xPt + g.text.widthPt + 2 * MM);
    expect(Math.abs(left - right)).toBeLessThanOrEqual(PT_180 + 1e-9);
  });
});

describe("tapeNameText", () => {
  it("название режется по слову под ширину текста", () => {
    const g = tapeLayout("PT-P750W", 18, [{ number: "A1", name: "Bohrmaschine Makita mit Koffer und Zubehör aus Lager Süd" }], true)!;
    const s = tapeNameText("Bohrmaschine Makita mit Koffer und Zubehör aus Lager Süd", g);
    expect(s.length).toBeGreaterThan(0);
    expect(Array.from(s).length).toBeLessThanOrEqual(40);
    expect(nameWidthPt(s, g.text.nameFontPt!)).toBeLessThanOrEqual(g.text.widthPt + 1e-9);
  });
});

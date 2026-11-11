import { describe, expect, it } from "vitest";
import { tableLayout } from "./pdf-table";

/** Ширина слова в пунктах при кегле — та же оценка, что в tableLayout (0,56 кегля на знак + поля). */
const wordWidth = (word: string, font: number) => word.length * 0.56 * font + 6;
const longest = (text: string) => text.split(/\s+/).reduce((a, w) => (w.length > a.length ? w : a), "");

// Отчёт «Reparaturen» как он есть: 22 колонки, даты и составные немецкие слова.
const REPAIR_HEADERS = [
  "Fahrzeug", "Standort", "Datum", "Art", "Grund", "Defekt", "Status", "In Arbeit seit", "Abgeschlossen am", "Storniert am",
  "Grund der Stornierung", "Kilometerstand zu Beginn", "Kilometerstand am Ende", "Fremdwerkstatt", "Werkstatt", "Garantie",
  "Gewährleistung auf die Arbeit bis", "Arbeitszeit", "Ersatzteile", "Kosten", "Teile ohne Preis", "Rechnungsnr.",
];
const REPAIR_ROW = [
  "B-DT 2010", "Berlin-Spandau", "2026-09-16", "Reparatur", "Verschleiß", "Ladeluftschlauch undicht, Leistungsverlust", "Abgeschlossen",
  "2026-09-15", "2026-09-16", "", "", 113845, 113845, "Ja", "Peugeot Vertragswerkstatt Koch", "Nein", "2027-09-15", 340, 118, 458, 0, "PE-2609-0176",
];

describe("tableLayout — лист, кегль и ширины колонок PDF-таблицы", () => {
  it("обычная таблица — A4, ширины занимают лист целиком", () => {
    const l = tableLayout(["Name", "Tour", "Status"], [["Mihai Ionescu", "T1 (Berlin Mitte)", "Verfügbar"]]);
    expect(l.size).toBe("A4");
    expect(l.font).toBe(7.5);
    expect(l.widths.reduce((a, b) => a + b, 0)).toBeCloseTo(841.89 - 56, 1);
  });

  it("«Reparaturen» (22 колонки): ни одна колонка не уже своего самого длинного слова — текст не наезжает", () => {
    const rows = Array.from({ length: 40 }, () => REPAIR_ROW);
    const l = tableLayout(REPAIR_HEADERS, rows);
    expect(l.size).toBe("A3");
    REPAIR_HEADERS.forEach((h, i) => {
      const word = [h, String(REPAIR_ROW[i])].map(longest).reduce((a, w) => (w.length > a.length ? w : a), "");
      expect(l.widths[i], `${h}: «${word}»`).toBeGreaterThanOrEqual(wordWidth(word, l.font) - 0.01);
    });
    expect(l.widths.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(1190.55 - 56 + 0.01);
  });

  it("таблица, которой тесно и на A3, — кегль меньше, но не ниже читаемого", () => {
    const headers = Array.from({ length: 60 }, (_, i) => `Kilometerstand${i}`);
    const l = tableLayout(headers, [headers.map(() => "Abgeschlossen")]);
    expect(l.size).toBe("A3");
    expect(l.font).toBeGreaterThanOrEqual(5.5);
    expect(l.font).toBeLessThan(7.5);
    expect(l.widths.reduce((a, b) => a + b, 0)).toBeCloseTo(1190.55 - 56, 1);
  });

  it("лист с блоками: рамка блока вычитается из ширины", () => {
    const l = tableLayout(["A", "B"], [["x", "y"]], 13.5);
    expect(l.widths.reduce((a, b) => a + b, 0)).toBeCloseTo(841.89 - 56 - 13.5, 1);
  });
});

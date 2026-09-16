import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { HOYER_HEADERS, parseHoyerXlsx, splitStation, StatementFormatError } from "./hoyer";

async function xlsx(rows: unknown[][], header: string[] = [...HOYER_HEADERS]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Worksheet");
  ws.addRow(header);
  for (const r of rows) ws.addRow(r);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

const ROW: (string | number | Date)[] = [
  925131,
  482682,
  "31.08.2026 17:16",
  46.34,
  "Diesel",
  100.97,
  "KURIER 2",
  "Hoyer Automatenstation - Lindenstr. 9, 15537 Grünheide (Mark)",
];

describe("parseHoyerXlsx", () => {
  it("reads rows", async () => {
    const res = await parseHoyerXlsx(await xlsx([ROW]));
    expect(res.customerNo).toBe("925131");
    expect(res.rows).toHaveLength(1);
    expect(res.rows[0]).toMatchObject({
      row: 2,
      cardNumber: "482682",
      cardLabel: "KURIER 2",
      occurredLocal: "2026-08-31T17:16",
      liters: 46.34,
      product: "diesel",
      productRaw: "Diesel",
      pumpAmountGross: 100.97,
    });
  });

  it("reports bad rows without dropping good ones", async () => {
    const bad = [...ROW];
    bad[2] = "31.08.2026";
    const res = await parseHoyerXlsx(await xlsx([ROW, bad]));
    expect(res.rows).toHaveLength(1);
    expect(res.errors).toEqual([{ row: 3, message: "bad_date" }]);
  });

  it("rejects unknown header", async () => {
    await expect(parseHoyerXlsx(await xlsx([ROW], ["Kundennr.", "Karte", "Datum"]))).rejects.toBeInstanceOf(
      StatementFormatError,
    );
  });

  it("accepts decimal comma", async () => {
    const r = [...ROW];
    r[3] = "46,34";
    r[5] = "100,97";
    const res = await parseHoyerXlsx(await xlsx([r]));
    expect(res.rows[0].liters).toBe(46.34);
    expect(res.rows[0].pumpAmountGross).toBe(100.97);
  });

  it("rounds Menge/Betrag half away from zero to two decimals", async () => {
    const r = [...ROW];
    // Дробь — запятой, как в немецком экспорте: → 46.35 (не 46.34, как дал бы
    // Math.round(x*100)/100 из-за двоичного округления). Точка перед тремя цифрами
    // означает разряды, см. тест ниже.
    r[3] = "46,345";
    r[5] = 100.005; // числовая ячейка → 100.01
    const res = await parseHoyerXlsx(await xlsx([r]));
    expect(res.rows[0].liters).toBe(46.35);
    expect(res.rows[0].pumpAmountGross).toBe(100.01);
  });

  // «1.234» через roundCents становилось 1,23 — ошибка в тысячу раз ровно в той сумме,
  // ради сверки которой экран и сделан.
  it("reads a dot-grouped integer from a TEXT cell as thousands, not as decimals", async () => {
    const r = [...ROW];
    r[3] = "1.234";
    r[5] = "1.234.567";
    const res = await parseHoyerXlsx(await xlsx([r]));
    expect(res.errors).toEqual([]);
    expect(res.rows[0].liters).toBe(1234);
    expect(res.rows[0].pumpAmountGross).toBe(1234567);
  });

  it("a plain decimal point with fewer than three digits stays a decimal", async () => {
    const r = [...ROW];
    r[3] = "1.23";
    r[5] = "1.23";
    const res = await parseHoyerXlsx(await xlsx([r]));
    expect(res.rows[0].liters).toBe(1.23);
    expect(res.rows[0].pumpAmountGross).toBe(1.23);
  });

  // Портал Hoyer выгружает Menge и Betrag и текстом, по-немецки. Раньше такая строка
  // падала в bad_amount и её литры и евро выпадали из итогов и из сверки со счётом.
  it("reads German thousands from a TEXT cell (1.234,56)", async () => {
    const r = [...ROW];
    r[3] = "1.234,56";
    r[5] = "2.345,67";
    const res = await parseHoyerXlsx(await xlsx([r]));
    expect(res.errors).toEqual([]);
    expect(res.rows[0].liters).toBe(1234.56);
    expect(res.rows[0].pumpAmountGross).toBe(2345.67);
  });

  it("converts an Excel date cell (JS Date) using its UTC wall-clock components", async () => {
    const r = [...ROW];
    // exceljs хранит дату-время ячейки как Date, чьи UTC-компоненты — локальные часы файла.
    r[2] = new Date(Date.UTC(2026, 7, 31, 17, 16));
    const res = await parseHoyerXlsx(await xlsx([r]));
    expect(res.rows).toHaveLength(1);
    expect(res.rows[0].occurredLocal).toBe("2026-08-31T17:16");
  });

  it("accepts a numeric Kundennr./Kartennr. and reports bad_card for an empty card", async () => {
    const r = [...ROW];
    r[1] = "";
    const res = await parseHoyerXlsx(await xlsx([r]));
    expect(res.rows).toHaveLength(0);
    expect(res.errors).toEqual([{ row: 2, message: "bad_card" }]);
  });
});

describe("splitStation", () => {
  it("splits Hoyer own station", () => {
    expect(splitStation("Hoyer Automatenstation - Am Golfplatz, 14979 Großbeeren")).toEqual({
      name: "Hoyer Automatenstation",
      address: "Am Golfplatz",
      postalCode: "14979",
      city: "Großbeeren",
      isPartner: false,
    });
  });

  it("marks partner stations", () => {
    expect(splitStation("ESSO Tankstelle (AP) - Lichtenrader Damm 274, 12305 Berlin").isPartner).toBe(true);
  });

  it("keeps unsplittable text as name", () => {
    expect(splitStation("Irgendwas")).toEqual({ name: "Irgendwas", address: "", postalCode: "", city: "", isPartner: false });
  });

  it("keeps a parenthesized city suffix intact (Grünheide (Mark))", () => {
    expect(splitStation("Hoyer Automatenstation - Lindenstr. 9, 15537 Grünheide (Mark)")).toEqual({
      name: "Hoyer Automatenstation",
      address: "Lindenstr. 9",
      postalCode: "15537",
      city: "Grünheide (Mark)",
      isPartner: false,
    });
  });

  it("marks partner stations with a parenthesized city too", () => {
    expect(
      splitStation("Sprint Tankstelle (AP) - Chausseestr. 1, 15745 Wildau"),
    ).toEqual({
      name: "Sprint Tankstelle (AP)",
      address: "Chausseestr. 1",
      postalCode: "15745",
      city: "Wildau",
      isPartner: true,
    });
  });
});

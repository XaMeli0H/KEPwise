import { describe, expect, it } from "vitest";
import { productTotalsSheet, transactionSheet } from "./export-rows";
import { summarize } from "./totals";
import type { TransactionListRow } from "./query";

const l = { t: (k: string) => k, formatDateTime: (iso: string) => `DT(${iso})` };

const row = (o: Partial<TransactionListRow> = {}): TransactionListRow => ({
  id: "t1", provider: "hoyer", occurred_at: "2026-08-20T15:16:00Z", occurred_local: "2026-08-20T17:16",
  liters: 63.1, product: "diesel", pump_amount_gross: 140.55, net_amount: 111.81, net_price: 1.7719,
  price_id: "p", resolution: "resolved", card_label_raw: "KURIER 2", card_number_raw: "482682",
  card_id: "c1", station_id: "s1", vehicle_id: "v", employee_id: "e",
  voided_at: null, void_reason: "", vehicle_override_id: null, override_note: "",
  station: { short_name: "Wildau", name_raw: "Sprint Tankstelle (AP) - Chausseestr. 1, 15745 Wildau" },
  vehicle: { fleet_number: "2002", plate_number: "B-DT 2002" }, employee: { full_name: "Mihai Ionescu" }, ...o,
});

describe("transactionSheet", () => {
  it("строка на заправку, с единицей и статусом", () => {
    const s = transactionSheet(
      [row(), row({ id: "t2", product: "electric", liters: 40, voided_at: "2026-09-01T00:00:00Z" })],
      l,
    );
    expect(s.headers).toHaveLength(s.rows[0].length);
    expect(s.rows[0]).toEqual([
      "DT(2026-08-20T15:16:00Z)", "482682", "KURIER 2", "Mihai Ionescu", "2002 · B-DT 2002", "Wildau",
      "fuelDiesel", 63.1, "fuelLitersUnit", 140.55, 1.7719, 111.81, "",
    ]);
    expect(s.rows[1][8]).toBe("fuelKwh");
    // Аннулированная строка в выгрузке есть — иначе список файла не сходится с экраном;
    // отличает её статус, а не отсутствие (причина аннулирования колонкой не идёт).
    expect(s.rows[1][12]).toBe("fuelExportVoided");
  });

  it("без привязки и без цены — пустые ячейки, не нули", () => {
    const s = transactionSheet(
      [row({ employee: null, vehicle: null, resolution: "no_holder", net_price: null, net_amount: null, price_id: null })],
      l,
    );
    expect(s.rows[0][3]).toBe("");
    expect(s.rows[0][4]).toBe("");
    // null, а не 0: ноль в Excel читается как «бесплатно» и попадает в сумму столбца.
    expect(s.rows[0][10]).toBeNull();
    expect(s.rows[0][11]).toBeNull();
    expect(s.rows[0][12]).toBe("fuelResolutionNoHolder");
  });
});

describe("productTotalsSheet", () => {
  it("строка на продукт, аннулированные вне сумм, в конце — сколько строк без цены", () => {
    const s = productTotalsSheet(
      summarize([
        row(),
        row({ id: "t2", product: "adblue", liters: 10, net_amount: 8, pump_amount_gross: 12 }),
        row({ id: "t3", voided_at: "2026-09-01T00:00:00Z" }),
      ]),
      l,
    );
    expect(s.headers).toHaveLength(s.rows[0].length);
    expect(s.rows.slice(0, 2)).toEqual([
      ["fuelDiesel", 63.1, "fuelLitersUnit", 111.81, 1],
      ["fuelAdblue", 10, "fuelLitersUnit", 8, 1],
    ]);
    expect(s.rows.at(-1)).toEqual(["fuelUnpriced", null, "", null, 0]);
  });

  it("продукт без единой цены — пустое нетто, а не ноль («бесплатно»)", () => {
    const s = productTotalsSheet(
      summarize([row({ product: "adblue", liters: 10, net_amount: null, net_price: null, price_id: null })]),
      l,
    );
    expect(s.rows[0]).toEqual(["fuelAdblue", 10, "fuelLitersUnit", null, 1]);
    expect(s.rows.at(-1)).toEqual(["fuelUnpriced", null, "", null, 1]);
  });

  it("строки без цены посчитаны — нетто не выглядит полным", () => {
    const s = productTotalsSheet(
      summarize([row(), row({ id: "t2", price_id: null, net_amount: null, net_price: null })]),
      l,
    );
    expect(s.rows.at(-1)).toEqual(["fuelUnpriced", null, "", null, 1]);
  });
});

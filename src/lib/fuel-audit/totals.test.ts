import { describe, expect, it } from "vitest";
import { halfMatches, reconcile, summarize } from "./totals";

const row = (o: Partial<Parameters<typeof summarize>[0][number]> = {}) => ({
  liters: 50, product: "diesel" as const, pump_amount_gross: 110, net_amount: 86, price_id: "p", resolution: "resolved" as const, station_id: "s1", voided_at: null,
  doc_statement_id: null, doc_net_amount: null, doc_gross_amount: null, ...o,
});

/** Строка, которую подтвердил счёт: цены на колонке у неё нет вовсе (168). */
const docRow = (o: Partial<Parameters<typeof summarize>[0][number]> = {}) => row({
  liters: 48.05, pump_amount_gross: null, net_amount: null, price_id: null,
  doc_net_amount: 91.94, doc_gross_amount: 109.41, doc_statement_id: "inv1", ...o,
});

describe("summarize", () => {
  it("splits by product, skips voided", () => {
    const t = summarize([row(), row({ product: "adblue", liters: 10, net_amount: 8, station_id: "s2" }), row({ voided_at: "2026-09-01T00:00:00Z" })]);
    expect(t).toMatchObject({ count: 2, netAmount: 94, grossPump: 220, stations: 2, voided: 1 });
    expect(t.byProduct).toEqual([
      { product: "diesel", liters: 50, netAmount: 86, count: 1 },
      { product: "adblue", liters: 10, netAmount: 8, count: 1 },
    ]);
  });

  it("orders byProduct by a fixed product order, not first appearance", () => {
    const t = summarize([
      row({ product: "other", liters: 5, net_amount: 4, station_id: "s3" }),
      row({ product: "electric", liters: 20, net_amount: 6, station_id: "s4" }),
      row({ product: "adblue", liters: 10, net_amount: 8, station_id: "s2" }),
      row({ product: "diesel" }),
      row({ product: "petrol", liters: 30, net_amount: 40, station_id: "s5" }),
    ]);
    expect(t.byProduct.map((p) => p.product)).toEqual(["diesel", "petrol", "electric", "adblue", "other"]);
  });

  it("never sums liters of different products into one number", () => {
    const t = summarize([row(), row({ product: "adblue", liters: 10, net_amount: 8, station_id: "s2" })]);
    expect(t).not.toHaveProperty("dieselLiters");
    expect(t).not.toHaveProperty("otherLiters");
    expect(t).not.toHaveProperty("liters");
  });

  it("counts unpriced and unresolved", () => {
    const t = summarize([row({ price_id: null, net_amount: null }), row({ resolution: "no_holder" })]);
    expect(t).toMatchObject({ unpriced: 1, unresolved: 1, netAmount: 86 });
  });

  it("AdBlue без привязки не считается «без привязки», а деньги, сверка и разбивка — до цента как раньше (12.11)", () => {
    // AdBlue вне аудита: привязать его не просят. Но «Потрачено» и сверка со счётом обязаны
    // остаться прежними: мочевина есть в счёте провайдера и оплачена.
    const rows = [
      row(),
      row({ product: "adblue", liters: 10.37, net_amount: 8.31, pump_amount_gross: 9.89, resolution: "no_holder", station_id: "s2" }),
      row({ product: "adblue", liters: 4.2, net_amount: null, price_id: null, resolution: "no_card" }),
      docRow({ product: "adblue", resolution: "no_vehicle" }),
      row({ product: "other", liters: 3, net_amount: 2.5, resolution: "no_holder" }),
    ];
    const t = summarize(rows);
    // Ждём ровно те числа, что считались до решения: сумма строк, по центам.
    expect(t).toMatchObject({ count: 5, netAmount: 188.75, grossPump: 449.3, stations: 2, unpriced: 1, docRows: 1 });
    expect(t.byProduct).toEqual([
      { product: "diesel", liters: 50, netAmount: 86, count: 1 },
      { product: "adblue", liters: 62.62, netAmount: 100.25, count: 3 },
      { product: "other", liters: 3, netAmount: 2.5, count: 1 },
    ]);
    expect(reconcile(t, { net_total: 188.7, gross_total: 449.3 })).toEqual({ netDiff: 0.05, grossDiff: 0, unpricedCount: 1 });
    // «Без привязки» — только «другое»: оно в аудите.
    expect(t.unresolved).toBe(1);
  });

  it("resolution override does not count as unresolved", () => {
    const t = summarize([row({ resolution: "override" })]);
    expect(t.unresolved).toBe(0);
  });

  it("rounds money to cents", () => {
    expect(summarize([row({ net_amount: 0.1 }), row({ net_amount: 0.2 })]).netAmount).toBe(0.3);
  });

  it("sums 176 values of 0.07 exactly, avoiding float drift", () => {
    const rows = Array.from({ length: 176 }, () => row({ net_amount: 0.07 }));
    expect(summarize(rows).netAmount).toBe(12.32);
  });

  it("returns zeroed totals and an empty byProduct list for no rows", () => {
    const t = summarize([]);
    expect(t).toMatchObject({ count: 0, netAmount: 0, grossPump: 0, stations: 0, unpriced: 0, unresolved: 0, voided: 0 });
    expect(t.byProduct).toEqual([]);
  });
});

describe("reconcile", () => {
  it("diffs against invoice", () => {
    const t = summarize([row({ net_amount: 100 }), row({ net_amount: 50.5 })]);
    expect(reconcile(t, { net_total: 150, gross_total: 230 })).toEqual({ netDiff: 0.5, grossDiff: -10, unpricedCount: 0 });
  });
  it("null without invoice", () => {
    expect(reconcile(summarize([row()]), null)).toEqual({ netDiff: null, grossDiff: null, unpricedCount: 0 });
  });
  it("grossDiff is null when the invoice has no gross total", () => {
    const t = summarize([row()]);
    expect(reconcile(t, { net_total: 86, gross_total: null })).toEqual({ netDiff: 0, grossDiff: null, unpricedCount: 0 });
  });
});

describe("суммы по документу", () => {
  it("строка счёта: брутто и нетто берутся из документа, а не из цены", () => {
    // Пересчёт по договорным ценам расходится с печатным Warenwert на центы —
    // и период, проверенный счётом до цента, перестал бы сходиться.
    const t = summarize([docRow()]);
    expect(t.netAmount).toBeCloseTo(91.94, 2);
    expect(t.grossPump).toBeCloseTo(109.41, 2);
    expect(t.docRows).toBe(1);
    expect(t.unpriced).toBe(0);
    // Разбивка по продуктам считает то же нетто, что и итог.
    expect(t.byProduct[0].netAmount).toBeCloseTo(91.94, 2);
  });

  it("пустой pump_amount_gross у строки выписки НЕ считается NaN", () => {
    // `toHundredths(null)` даёт NaN, а NaN молча отравляет всю сумму столбца.
    const t = summarize([row({ pump_amount_gross: null, net_amount: 10 })]);
    expect(Number.isNaN(t.grossPump)).toBe(false);
    expect(t.grossPump).toBe(0);
    expect(t.docRows).toBe(0);
  });

  it("период со счётом сходится в ноль по документу", () => {
    const t = summarize([docRow()]);
    const r = reconcile(t, { net_total: 91.94, gross_total: 109.41 });
    expect(r.netDiff).toBe(0);
    expect(r.grossDiff).toBe(0);
  });

  it("смешанный период: строка счёта по документу, строка выписки по своим числам", () => {
    const t = summarize([docRow(), row({ station_id: "s2" })]);
    expect(t.netAmount).toBeCloseTo(91.94 + 86, 2);
    expect(t.grossPump).toBeCloseTo(109.41 + 110, 2);
    expect(t.docRows).toBe(1);
  });
});

describe("halfMatches", () => {
  it("в допуске 0,50 € на 100 строк — сходится", () => {
    expect(halfMatches({ count: 100, netAmount: 5000.4, unpriced: 0 }, { net_total: 5000 })).toBe(true);
  });
  it("за допуском — не сходится", () => {
    expect(halfMatches({ count: 100, netAmount: 5000.6, unpriced: 0 }, { net_total: 5000 })).toBe(false);
  });
  it("граница допуска включительно", () => {
    expect(halfMatches({ count: 100, netAmount: 5000.5, unpriced: 0 }, { net_total: 5000 })).toBe(true);
  });
  it("минимальный допуск 0,01 € при малом числе строк", () => {
    expect(halfMatches({ count: 1, netAmount: 50.01, unpriced: 0 }, { net_total: 50 })).toBe(true);
    expect(halfMatches({ count: 1, netAmount: 50.02, unpriced: 0 }, { net_total: 50 })).toBe(false);
  });
  it("допуск не округляется вверх на нечётном числе строк", () => {
    expect(halfMatches({ count: 3, netAmount: 100.02, unpriced: 0 }, { net_total: 100 })).toBe(false);
    expect(halfMatches({ count: 3, netAmount: 100.01, unpriced: 0 }, { net_total: 100 })).toBe(true);
    expect(halfMatches({ count: 7, netAmount: 100.04, unpriced: 0 }, { net_total: 100 })).toBe(false);
    expect(halfMatches({ count: 7, netAmount: 100.03, unpriced: 0 }, { net_total: 100 })).toBe(true);
  });
  it("заправка без цены — не сходится", () => {
    expect(halfMatches({ count: 1, netAmount: 50, unpriced: 1 }, { net_total: 50 })).toBe(false);
  });
  it("счёта нет — не сходится", () => {
    expect(halfMatches({ count: 1, netAmount: 50, unpriced: 0 }, null)).toBe(false);
  });
});

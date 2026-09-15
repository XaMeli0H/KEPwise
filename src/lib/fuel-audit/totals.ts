// src/lib/fuel-audit/totals.ts — итоги за период и сверка со счётом.
// Аннулированные строки — вне сумм. Решение владельца: продукты не смешиваются —
// разбивка `byProduct` первична, общего числа литров по всем продуктам нет
// (дизель и AdBlue нельзя сложить в один литраж).
//
// Деньги и литры суммируются в целых сотых (центы / сотые литра), а не как
// float с округлением в конце: на длинных списках сумма float дрейфует за
// пределы округления до цента (проверено тестом на 176×0.07).
import type { FuelInvoice, FuelProduct, FuelTransaction } from "@/types/database";

export type TotalsInput = Pick<
  FuelTransaction,
  "liters" | "product" | "pump_amount_gross" | "net_amount" | "price_id" | "resolution" | "station_id" | "voided_at"
>;

export type Totals = {
  count: number;
  netAmount: number;
  grossPump: number;
  stations: number;
  unpriced: number;
  unresolved: number;
  voided: number;
  byProduct: { product: FuelProduct; liters: number; netAmount: number; count: number }[];
};

/** Фиксированный порядок продуктов в разбивке — не порядок первого появления в строках. */
const PRODUCT_ORDER: FuelProduct[] = ["diesel", "petrol", "electric", "adblue", "other"];

/** Целые сотые (центы для денег, сотые литра для объёма). */
const toHundredths = (n: number) => Math.round(n * 100);

type ProductAcc = { liters: number; netAmount: number; count: number };

export function summarize(rows: TotalsInput[]): Totals {
  const live = rows.filter((r) => !r.voided_at);
  const byProduct = new Map<FuelProduct, ProductAcc>();
  const stations = new Set<string>();
  let netHundredths = 0;
  let grossHundredths = 0;
  let unpriced = 0;
  let unresolved = 0;

  for (const r of live) {
    const acc = byProduct.get(r.product) ?? { liters: 0, netAmount: 0, count: 0 };
    acc.liters += toHundredths(r.liters);
    acc.netAmount += toHundredths(r.net_amount ?? 0);
    acc.count += 1;
    byProduct.set(r.product, acc);

    netHundredths += toHundredths(r.net_amount ?? 0);
    grossHundredths += toHundredths(r.pump_amount_gross);
    stations.add(r.station_id);
    if (r.price_id === null) unpriced += 1;
    if (r.resolution !== "resolved" && r.resolution !== "override") unresolved += 1;
  }

  return {
    count: live.length,
    netAmount: netHundredths / 100,
    grossPump: grossHundredths / 100,
    stations: stations.size,
    unpriced,
    unresolved,
    voided: rows.length - live.length,
    byProduct: PRODUCT_ORDER.filter((p) => byProduct.has(p)).map((p) => {
      const acc = byProduct.get(p)!;
      return { product: p, liters: acc.liters / 100, netAmount: acc.netAmount / 100, count: acc.count };
    }),
  };
}

export type Reconciliation = { netDiff: number | null; grossDiff: number | null; unpricedCount: number };

/** «по нашим строкам − по счёту»: положительное — у нас больше, чем в счёте. */
export function reconcile(totals: Totals, invoice: Pick<FuelInvoice, "net_total" | "gross_total"> | null): Reconciliation {
  if (!invoice) return { netDiff: null, grossDiff: null, unpricedCount: totals.unpriced };
  return {
    netDiff: toHundredths(totals.netAmount - invoice.net_total) / 100,
    grossDiff: invoice.gross_total == null ? null : toHundredths(totals.grossPump - invoice.gross_total) / 100,
    unpricedCount: totals.unpriced,
  };
}

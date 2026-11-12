// src/lib/fuel-audit/totals.ts — итоги за период и сверка со счётом.
// Аннулированные строки — вне сумм. Решение владельца: продукты не смешиваются —
// разбивка `byProduct` первична, общего числа литров по всем продуктам нет
// (дизель и AdBlue нельзя сложить в один литраж).
//
// Деньги и литры суммируются в целых сотых (центы / сотые литра), а не как
// float с округлением в конце: на длинных списках сумма float дрейфует за
// пределы округления до цента (проверено тестом на 176×0.07).
import { needsBinding } from "./audited";
import { isDocPriced, lineNet } from "./line-net";
import type { FuelInvoice, FuelProduct, FuelTransaction } from "@/types/database";

export type TotalsInput = Pick<
  FuelTransaction,
  | "liters" | "product" | "pump_amount_gross" | "net_amount" | "price_id" | "resolution" | "station_id" | "voided_at"
  // 168: деньги документа. Без них итог периода, закрытого счётом, считался бы по
  // договорным ценам — и не сошёлся бы со счётом, который сам себя проверил до цента.
  | "doc_statement_id" | "doc_net_amount" | "doc_gross_amount"
>;

export type Totals = {
  count: number;
  netAmount: number;
  /**
   * Брутто периода: у строки выписки — цена на колонке, у строки, подтверждённой
   * счётом, — брутто документа. Одна колонка, потому что сверять со счётом можно
   * только одно число, а не два полусуммы.
   */
  grossPump: number;
  stations: number;
  unpriced: number;
  /** Заправки, которые просят привязки (`needsBinding`): AdBlue сюда не входит (12.11). */
  unresolved: number;
  voided: number;
  /** Сколько строк периода подтвердил счёт: ноль — период закрыт одной выпиской. */
  docRows: number;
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
  let docRows = 0;

  for (const r of live) {
    // Строку подтвердил счёт — деньги берём ИЗ ДОКУМЕНТА: он и есть истина за этот
    // период, а пересчёт по договорным ценам расходится с ним на центы (сумма
    // построчных 11 119,80 против Warenwert 11 119,84). Одно число об одном.
    // Одно правило «нетто строки» на все экраны — lineNet (line-net.ts).
    const fromDoc = isDocPriced(r);
    if (fromDoc) docRows += 1;
    const net = lineNet(r) ?? 0;
    // `pump_amount_gross` с 168 nullable: у строки счёта цены на колонке нет вовсе.
    // `toHundredths(null)` дал бы NaN и отравил бы всю сумму молча, поэтому «нет
    // значения» — это ноль ЯВНО, а не по случайности приведения типов.
    const gross = fromDoc ? (r.doc_gross_amount ?? 0) : (r.pump_amount_gross ?? 0);

    const acc = byProduct.get(r.product) ?? { liters: 0, netAmount: 0, count: 0 };
    acc.liters += toHundredths(r.liters);
    // Разбивка по продуктам считает то же нетто, что и итог: иначе сумма столбца в
    // выгрузке не сошлась бы с общим нетто на том же листе.
    acc.netAmount += toHundredths(net);
    acc.count += 1;
    byProduct.set(r.product, acc);

    netHundredths += toHundredths(net);
    grossHundredths += toHundredths(gross);
    stations.add(r.station_id);
    // Цена документа есть — строка не «без цены»: договорной цены у неё может и не
    // быть, но нетто за неё названо счётом, и занижать итог ей нечем.
    if (r.price_id === null && !fromDoc) unpriced += 1;
    // Деньги выше считаются по всем строкам; «без привязки» — только то, что аудит проверяет.
    if (needsBinding(r)) unresolved += 1;
  }

  return {
    count: live.length,
    netAmount: netHundredths / 100,
    grossPump: grossHundredths / 100,
    stations: stations.size,
    unpriced,
    unresolved,
    voided: rows.length - live.length,
    docRows,
    byProduct: PRODUCT_ORDER.filter((p) => byProduct.has(p)).map((p) => {
      const acc = byProduct.get(p)!;
      return { product: p, liters: acc.liters / 100, netAmount: acc.netAmount / 100, count: acc.count };
    }),
  };
}

export type Reconciliation = { netDiff: number | null; grossDiff: number | null; unpricedCount: number };

/**
 * «по нашим строкам − по счёту»: положительное — у нас больше, чем в счёте.
 *
 * Форма не зависит от того, чем закрыт период: `summarize` уже посчитал нетто и
 * брутто по документу там, где документ есть (`docRows > 0`), — поэтому период,
 * закрытый счётом, сходится здесь ровно в ноль.
 */
export function reconcile(totals: Totals, invoice: Pick<FuelInvoice, "net_total" | "gross_total"> | null): Reconciliation {
  if (!invoice) return { netDiff: null, grossDiff: null, unpricedCount: totals.unpriced };
  return {
    netDiff: toHundredths(totals.netAmount - invoice.net_total) / 100,
    grossDiff: invoice.gross_total == null ? null : toHundredths(totals.grossPump - invoice.gross_total) / 100,
    unpricedCount: totals.unpriced,
  };
}

/**
 * Сходится ли половина со счётом (аудит по месяцам, § 3.5 шаг 1): счёт есть, нет заправок без
 * цены и |расхождение нетто| ≤ max(0,01 €; 0,005 € × число строк). Единое правило для экрана
 * и сервера. Сравнение — в целых центах, чтобы граница не гуляла на float.
 */
export function halfMatches(
  totals: Pick<Totals, "count" | "netAmount" | "unpriced">,
  invoice: Pick<FuelInvoice, "net_total"> | null,
): boolean {
  if (!invoice || totals.unpriced !== 0) return false;
  const diff = Math.abs(toHundredths(totals.netAmount - invoice.net_total));
  // Допуск в центах не округляем: 0,005 € × строк = count / 2 цента (для 3 строк — 1,5 цента).
  return diff <= Math.max(1, totals.count / 2);
}

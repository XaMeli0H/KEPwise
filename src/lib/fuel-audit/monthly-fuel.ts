// src/lib/fuel-audit/monthly-fuel.ts — топливо машины по месяцам из заправок (спек § 5, решения 12 и 17).
// Старый ручной месячный журнал (fuel_entries) больше не пишется; всё, что его читало,
// читает заправки, а к старым строкам идёт только за месяцами, где заправок нет вовсе.
// Чистая логика: заправки, точки одометра и старые строки приходят готовыми от вызывающего.
import { litersPer100 } from "@/lib/fuel/calc";
import type { FuelProduct } from "@/types/database";
import { buildIntervals, consumptionForPeriod, type FuelRow, type OdoPoint } from "./consumption";
import { monthOf, type MonthKey } from "./month";
import { localToUtcIso } from "./normalize";

export type MonthlyFuel = {
  month: MonthKey;
  product: FuelProduct;
  liters: number;
  netAmount: number | null;
  km: number | null;
  per100: number | null;
  source: "transactions" | "entries";
  /**
   * Километры и расход месяца получены пропорцией: показания пробега не легли на границы
   * месяца, и интервал между ними поделён по дням (`consumptionForPeriod`). Литры строки при
   * этом — заправки самого месяца, поэтому «литры · км · расход» такой строки НЕ делятся ровно:
   * экран обязан пометить км и расход знаком «≈». Не задано — то же, что false.
   */
  estimated?: boolean;
};

export type MonthlyTx = {
  occurred_local: string;
  occurred_at: string;
  liters: number;
  product: FuelProduct;
  net_amount: number | null;
};
export type LegacyMonth = { period_month: string; liters: number | null; km: number | null };

/** Пояс по умолчанию — как у всех фирм пилота; настоящий пояс фирмы передаёт вызывающий. */
const DEFAULT_TZ = "Europe/Berlin";
/**
 * Продукт старых строк, когда `mainProduct` не передан. В жизни не бывает: `vehicles.fuel_type`
 * not null default 'diesel', вызывающий всегда даёт продукт; параметр допускает null лишь по контракту.
 */
const LEGACY_DEFAULT_PRODUCT: FuelProduct = "diesel";

/** Основной продукт машины по её типу топлива; нет типа — null. */
export function mainProductOf(fuelType: "diesel" | "petrol" | "electric" | null | undefined): FuelProduct | null {
  if (!fuelType) return null;
  return fuelType === "electric" ? "electric" : fuelType === "petrol" ? "petrol" : "diesel";
}

function nextMonth(m: MonthKey): MonthKey {
  const [y, mo] = m.split("-").map(Number);
  return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, "0")}`;
}

/**
 * Месяц → строки по продуктам. Месяц с заправками основного топлива берёт только их;
 * старая запись нужна лишь там, где таких заправок нет (заправки других продуктов её не гасят). Километры — по точкам одометра, пропорционально
 * границам интервалов (`consumptionForPeriod`, второй интерполяции нет), и только для
 * основного продукта: у AdBlue и прочих `km` и `per100` — null.
 * `mainProduct` — продукт машины по `vehicles.fuel_type`; null — неизвестен (тогда
 * километры не считаются нигде, а старые строки относятся к дизелю, как раньше).
 */
export function monthlyFuelByVehicle(
  txs: readonly MonthlyTx[],
  points: readonly OdoPoint[],
  legacy: readonly LegacyMonth[],
  mainProduct: FuelProduct | null,
  tz: string = DEFAULT_TZ,
): MonthlyFuel[] {
  const byMonth = new Map<MonthKey, Map<FuelProduct, { liters: number; net: number | null }>>();
  for (const t of txs) {
    const m = monthOf(t.occurred_local);
    const products = byMonth.get(m) ?? new Map<FuelProduct, { liters: number; net: number | null }>();
    const acc = products.get(t.product) ?? { liters: 0, net: null };
    acc.liters += t.liters;
    if (t.net_amount !== null) acc.net = (acc.net ?? 0) + t.net_amount;
    products.set(t.product, acc);
    byMonth.set(m, products);
  }

  const rows: FuelRow[] = txs.map((t) => ({ occurredAt: t.occurred_at, liters: t.liters, product: t.product }));
  const intervals = mainProduct ? buildIntervals([...points], rows) : [];

  const out: MonthlyFuel[] = [];
  for (const [month, products] of byMonth) {
    for (const [product, acc] of products) {
      let km: number | null = null;
      let per100: number | null = null;
      let estimated = false;
      if (mainProduct && product === mainProduct) {
        const per = consumptionForPeriod(
          intervals, product,
          localToUtcIso(`${month}-01T00:00`, tz), localToUtcIso(`${nextMonth(month)}-01T00:00`, tz),
        );
        if (per && per.km > 0) {
          km = per.km;
          per100 = per.consumption;
          estimated = per.estimated;
        }
      }
      out.push({ month, product, liters: acc.liters, netAmount: acc.net, km, per100, source: "transactions", estimated });
    }
  }

  const legacyProduct = mainProduct ?? LEGACY_DEFAULT_PRODUCT;
  for (const l of legacy) {
    const month = l.period_month.slice(0, 7);
    // Старая запись гасится только заправками ОСНОВНОГО топлива: месяц с одним AdBlue не должен
    // терять литры основного топлива из старого журнала (спек § 5).
    if (byMonth.get(month)?.has(legacyProduct) || l.liters === null) continue;
    const km = l.km !== null && l.km > 0 ? l.km : null;
    out.push({ month, product: legacyProduct, liters: l.liters, netAmount: null, km, per100: litersPer100(l.liters, km), source: "entries", estimated: false });
  }

  const rank = (r: MonthlyFuel) => (r.product === mainProduct ? 0 : 1);
  return out.sort((a, b) => a.month.localeCompare(b.month) || rank(a) - rank(b) || a.product.localeCompare(b.product));
}

/** Месяц сразу после `a` — это `b` («2026-12-01» → «2027-01-01»). */
function isNextMonth(a: string, b: string): boolean {
  return nextMonth(a.slice(0, 7)) === b.slice(0, 7);
}

/**
 * Старые итоги месяца хранили показание на конец месяца, а не километры: путь месяца —
 * разность с показанием ПРЕДЫДУЩЕГО КАЛЕНДАРНОГО месяца. Нет записи за предыдущий месяц или
 * в ней нет показания — километров нет: разность через пропуск — путь нескольких месяцев, и
 * литры одного месяца, поделённые на него, дали бы расход в разы меньше настоящего.
 */
export function legacyMonthsFromEntries(
  entries: readonly { period_month: string; odometer: number | null; liters: number }[],
): LegacyMonth[] {
  const sorted = [...entries].sort((a, b) => a.period_month.localeCompare(b.period_month));
  let prev: { period_month: string; odometer: number | null } | null = null;
  return sorted.map((e) => {
    const before = prev !== null && isNextMonth(prev.period_month, e.period_month) ? prev.odometer : null;
    const km = before !== null && e.odometer !== null && e.odometer > before ? e.odometer - before : null;
    prev = e;
    return { period_month: e.period_month, liters: e.liters, km };
  });
}

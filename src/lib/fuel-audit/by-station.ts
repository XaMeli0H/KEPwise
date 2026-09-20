// src/lib/fuel-audit/by-station.ts — итоги по станциям за период (§ 7, экран 3 «Аналитика»).
//
// Вопрос человека к этому блоку один: где мы заправляемся и почём. Поэтому станция
// приносит три числа — литры, число заправок и СРЕДНЮЮ НЕТТО-ЦЕНУ за литр.
//
// Средняя считается только по строкам, у которых цена есть: договорную цену заводят
// периодами, и заправка вне заведённого периода остаётся без неё. Делить сумму по
// строкам с ценой на литры по ВСЕМ строкам значило бы занизить цену и объявить дешёвой
// ту станцию, где мы просто не завели цену. Поэтому рядом со средней всегда стоит
// «без цены: N», а станция без единой цены получает `null`, а не ноль.
//
// Аннулированные строки (решение 15) вне всех сумм и вне счётчика: «этой заправки не
// было». Станция, у которой живых строк не осталось, из списка исчезает — иначе она
// висела бы с нулями и читалась как «заправлялись, но бесплатно».
//
// Продукты не складываются (решение 1): дизель, AdBlue и электро идут своими строками
// разбивки. Деньги складываются — это один счёт.
//
// Арифметика в целых сотых (центы и сотые литра), как в totals.ts: на сотне заправок
// сумма float уезжает за пределы округления до цента.
import type { FuelProduct } from "@/types/database";

/** Минимум, который нужен подсчёту; настоящая строка списка заправок шире. */
export type StationInput = {
  station_id: string;
  liters: number;
  product: FuelProduct;
  net_amount: number | null;
  voided_at: string | null;
  /** Встроенная станция из выборки: короткое имя, иначе длинное из файла. */
  station?: { short_name: string; name_raw: string } | null;
};

export type StationProductTotals = {
  product: FuelProduct;
  count: number;
  liters: number;
  netAmount: number;
  /** €/литр по строкам С ЦЕНОЙ; `null` — цен нет вовсе, считать не из чего. */
  avgNetPrice: number | null;
  /** Строк без цены: средняя посчитана не по всем. */
  unpriced: number;
};

export type StationTotals = {
  stationId: string;
  /** Короткое имя, иначе имя из файла, иначе пусто — выдумывать подпись нечем. */
  name: string;
  count: number;
  netAmount: number;
  unpriced: number;
  byProduct: StationProductTotals[];
};

/** Фиксированный порядок продуктов в разбивке — не порядок первого появления в строках. */
const PRODUCT_ORDER: FuelProduct[] = ["diesel", "petrol", "electric", "adblue", "other"];

/** Целые сотые: центы для денег, сотые литра для объёма. */
const toHundredths = (n: number) => Math.round(n * 100);

type ProductAcc = {
  count: number;
  liters: number;
  netAmount: number;
  unpriced: number;
  /** Литры и деньги только тех строк, где цена есть, — из них и средняя. */
  pricedLiters: number;
  pricedAmount: number;
};

type StationAcc = {
  stationId: string;
  name: string;
  count: number;
  netAmount: number;
  unpriced: number;
  byProduct: Map<FuelProduct, ProductAcc>;
};

function emptyProduct(): ProductAcc {
  return { count: 0, liters: 0, netAmount: 0, unpriced: 0, pricedLiters: 0, pricedAmount: 0 };
}

function nameOf(row: StationInput): string {
  return row.station?.short_name?.trim() || row.station?.name_raw?.trim() || "";
}

/**
 * Итоги по станциям: только живые строки, по убыванию денег.
 *
 * Порядок задан здесь, а не в вызывающем коде: первый вопрос к блоку — «куда уходит
 * больше всего», и станция с двумя заправками не должна стоять выше той, где заправили
 * весь парк. Когда цен нет вовсе (деньги у всех нули), порядок решает число заправок,
 * затем имя — иначе два прогона на одних данных давали бы разный список.
 */
export function byStation(rows: readonly StationInput[]): StationTotals[] {
  const stations = new Map<string, StationAcc>();

  for (const row of rows) {
    if (row.voided_at) continue;
    const acc = stations.get(row.station_id) ?? {
      stationId: row.station_id,
      name: "",
      count: 0,
      netAmount: 0,
      unpriced: 0,
      byProduct: new Map<FuelProduct, ProductAcc>(),
    };
    // Имя берём из первой строки, где оно есть: короткое имя станции заводят руками, и
    // часть строк может прийти до того, как его вписали.
    if (!acc.name) acc.name = nameOf(row);

    const priced = row.net_amount != null;
    const liters = toHundredths(row.liters);
    const amount = toHundredths(row.net_amount ?? 0);

    acc.count += 1;
    acc.netAmount += amount;
    if (!priced) acc.unpriced += 1;

    const p = acc.byProduct.get(row.product) ?? emptyProduct();
    p.count += 1;
    p.liters += liters;
    p.netAmount += amount;
    if (priced) {
      p.pricedLiters += liters;
      p.pricedAmount += amount;
    } else {
      p.unpriced += 1;
    }
    acc.byProduct.set(row.product, p);
    stations.set(row.station_id, acc);
  }

  return [...stations.values()]
    .map((s) => ({
      stationId: s.stationId,
      name: s.name,
      count: s.count,
      netAmount: s.netAmount / 100,
      unpriced: s.unpriced,
      byProduct: PRODUCT_ORDER.filter((p) => s.byProduct.has(p)).map((product) => {
        const p = s.byProduct.get(product)!;
        return {
          product,
          count: p.count,
          liters: p.liters / 100,
          netAmount: p.netAmount / 100,
          // Литров с ценой нет — средней нет: ноль здесь читался бы как «даром».
          avgNetPrice: p.pricedLiters > 0 ? p.pricedAmount / p.pricedLiters : null,
          unpriced: p.unpriced,
        };
      }),
    }))
    .sort(
      (a, b) =>
        b.netAmount - a.netAmount ||
        b.count - a.count ||
        a.name.localeCompare(b.name, "de", { numeric: true }) ||
        a.stationId.localeCompare(b.stationId),
    );
}

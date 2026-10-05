// src/lib/fuel-audit/import-plan.ts — что даст загрузка выписки: новые/знакомые строки, незнакомые карты, новые станции.
// Чистая функция: сервер собирает ключи, карты и станции, план считается здесь.
import { txKey } from "./normalize";
import type { ParsedRow, ParsedStatement } from "./providers";
import { holderAt, type ResolveHandover } from "./resolve";
import type { FuelCardStatus, FuelProduct } from "@/types/database";

export type ImportPlan = {
  periodFrom: string; periodTo: string; rowsTotal: number; newRows: ParsedRow[]; knownKeys: string[];
  unknownCards: { cardNumber: string; label: string; count: number }[];
  cardsWithoutHolder: { cardNumber: string; label: string; count: number }[];
  newStations: string[]; byProduct: { product: FuelProduct; count: number }[]; errors: { row: number; message: string }[];
};

export type PlanCard = {
  provider: string; card_number: string; status: FuelCardStatus; current_holder_id: string | null;
  /** Журнал передач карты (`loadCompanyCards`). Есть — держатель решается на день заправки. */
  id?: string; handovers?: ResolveHandover[];
};

/**
 * Был ли у карты держатель в день заправки. Тот же `holderAt`, что у резолвера: предпросмотр
 * обязан предсказывать ровно то, что сделает привязка. Раньше план смотрел держателя СЕЙЧАС —
 * карта, вернувшаяся на базу 01.10, в счёте за 16–30.09 значилась «без держателя», хотя все
 * её заправки привязывались к водителю (05.10). Без журнала (старые вызовы) — держатель сейчас.
 */
export function hasHolderOn(card: PlanCard, day: string): boolean {
  if (card.handovers && card.id) return holderAt(card.handovers, card.id, day) !== null;
  return Boolean(card.current_holder_id);
}

/** Порядок продуктов в разбивке — один на все экраны (решение 1: продукты не смешиваем). */
export const PRODUCT_ORDER: readonly FuelProduct[] = ["diesel", "petrol", "electric", "adblue", "other"];

type CardCount = { cardNumber: string; label: string; count: number };

export function planImport(
  parsed: ParsedStatement, existingKeys: Set<string>, cards: PlanCard[], stationNames: Set<string>,
): ImportPlan {
  // Карта ищется по провайдеру без учёта регистра («Hoyer» в реестре, «hoyer» в выписке) и номеру,
  // только среди неархивных — как в резолвере (resolve.ts, pickCard).
  const provider = parsed.provider.toLowerCase();
  const active = new Map<string, PlanCard>();
  for (const c of cards) {
    if (c.status === "archived" || c.provider.trim().toLowerCase() !== provider) continue;
    const number = c.card_number.trim();
    if (!active.has(number)) active.set(number, c);
  }

  const newRows: ParsedRow[] = [];
  const knownKeys: string[] = [];
  const unknown = new Map<string, CardCount>();
  const noHolder = new Map<string, CardCount>();
  const stations = new Set<string>();
  const products = new Map<FuelProduct, number>();
  let from = "";
  let to = "";

  const bump = (m: Map<string, CardCount>, r: ParsedRow) => {
    const e = m.get(r.cardNumber) ?? { cardNumber: r.cardNumber, label: r.cardLabel, count: 0 };
    e.count += 1;
    m.set(r.cardNumber, e);
  };

  const errors = [...parsed.errors];
  const seen = new Set<string>();
  let rowsTotal = 0;
  for (const r of parsed.rows) {
    // Предусловие txKey: литры уже округлены адаптером (roundCents в hoyer.ts).
    const key = txKey(parsed.provider, r.cardNumber, r.occurredLocal, r.liters);
    // Та же карта, минута и литры второй раз в файле — ключ уникален в БД, вторая вставка
    // уронила бы всю загрузку. Повтор — ошибка строки: ни новая, ни знакомая, в сводки не идёт.
    if (seen.has(key)) {
      errors.push({ row: r.row, message: "duplicate_row" });
      continue;
    }
    seen.add(key);
    rowsTotal += 1;
    if (existingKeys.has(key)) knownKeys.push(key);
    else newRows.push(r);
    const day = r.occurredLocal.slice(0, 10);
    if (!from || day < from) from = day;
    if (!to || day > to) to = day;
    products.set(r.product, (products.get(r.product) ?? 0) + 1);
    if (!stationNames.has(r.stationRaw)) stations.add(r.stationRaw);
    const card = active.get(r.cardNumber.trim());
    if (!card) bump(unknown, r);
    else if (!hasHolderOn(card, day)) bump(noHolder, r);
  }

  return {
    periodFrom: from, periodTo: to, rowsTotal, newRows, knownKeys,
    unknownCards: [...unknown.values()], cardsWithoutHolder: [...noHolder.values()],
    newStations: [...stations],
    byProduct: PRODUCT_ORDER.filter((p) => products.has(p)).map((product) => ({ product, count: products.get(product)! })),
    errors,
  };
}

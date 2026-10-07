// src/lib/fuel-audit/resolve.ts — привязка заправки на момент: карта → держатель → машина → цена.
// Чистая функция; данные подаёт query.ts. Правила — спек § 5.1 и решения 10, 13, 14, 17.
import { findPrice, type PriceRow } from "./prices";
import type { FuelCardStatus, FuelTransaction, FuelTransactionResolution } from "@/types/database";

/**
 * Карта уникальна по (организация, провайдер, номер) — решение 15. Контекст несёт карты ВСЕЙ
 * компании (201): выписку получает фирма, а карта могла переехать в другое депо (198).
 * `organization_id` — локация карты сейчас; пусто — старый контекст одной локации.
 */
export type ResolveCard = {
  id: string; provider: string; card_number: string; status: FuelCardStatus; created_at: string;
  organization_id?: string;
};
export type ResolveHandover = { card_id: string; action: "issued" | "returned"; employee_id: string | null; occurred_on: string; created_at: string };
export type ResolveAssignment = { employee_id: string; vehicle_id: string; assigned_at: string; released_at: string | null; start_known: boolean };
/** Цены всех провайдеров организации; резолвер сам отбирает провайдера заправки (findPrice его не знает). */
export type ResolvePrice = PriceRow & { provider: string };
export type ResolveContext = {
  cards: ResolveCard[]; handovers: ResolveHandover[]; assignments: ResolveAssignment[]; prices: ResolvePrice[];
  /**
   * Локация, из которой идёт пересчёт (сессия человека или действие другого модуля). С 230
   * заправки лежат в голове компании, «локации загрузки» больше нет. При двух живых картах
   * с одним номером в разных локациях (ошибка ввода — физически номер один; с 201 такую
   * пару не завести) побеждает карта этой локации. Не задана — решает заведённая последней.
   */
  home?: string;
  /** Пояс организации. Сейчас намеренно не используется: календарь берётся из occurred_local.
   *  Оставлен для будущих правил по времени суток в поясе организации (интерфейс брифа). */
  tz: string;
};
export type ResolveInput = Pick<
  FuelTransaction,
  "provider" | "card_number_raw" | "occurred_at" | "occurred_local" | "product" | "station_id" | "liters" | "vehicle_override_id"
> & {
  /** Второе значение карты в документе (см. `cardByDocLabel`). Нет — второго правила нет. */
  card_label_raw?: string | null;
};
export type Resolved = {
  card_id: string | null; employee_id: string | null; vehicle_id: string | null; resolution: FuelTransactionResolution;
  price_id: string | null; net_price: number | null; net_amount: number | null;
};

/**
 * Нетто-сумма = литры × цена, до центов «половина от нуля», в целых числах.
 * Литры точны до сотых, цена — до десятитысячных: произведение масштабов 10^2 × 10^4 = 10^6
 * считается без двоичного шума (63.1 * 1.7719 во float даёт не ровно 111.80689).
 * Целые безопасны до 2^53: 90 000 л × 1 000 €/л — с огромным запасом (BigInt недоступен при target < ES2020).
 */
export function multiplyLitersByPrice(liters: number, netPrice: number): number {
  const product = Math.round(liters * 100) * Math.round(netPrice * 10000);
  if (!Number.isSafeInteger(product)) throw new RangeError(`fuel net amount out of range: ${liters} × ${netPrice}`);
  const abs = Math.abs(product);
  const cents = Math.floor(abs / 10000) + ((abs % 10000) * 2 >= 10000 ? 1 : 0);
  if (cents === 0) return 0;
  const value = cents / 100;
  return product < 0 ? -value : value;
}

/**
 * Порядок выбора карты по номеру:
 *   1. неархивная раньше архивной (решение 13);
 *   2. среди равных — карта локации `home`, если она задана (карта переехала, а старая
 *      осталась живой по ошибке: пересчёт из депо держится своей карты);
 *   3. затем заведённая последней, затем id — ответ не зависит от порядка строк базы.
 *
 * Решение 13: неархивная карта с этим номером, иначе архивная, заведённая последней.
 * Решение 15: только карты провайдера заправки. Регистр не важен: в fuel_cards исторически
 * «Hoyer», выписка пишет «hoyer».
 *
 * Пробелы по краям срезаются с обеих сторон — ровно как в плане импорта
 * (`import-plan.ts`, `active`). Иначе предпросмотр показывал бы карту знакомой, а резолвер
 * той же строки — `no_card`: один номер, два разных ответа, и человек не поймёт, какой верен.
 */
function pickCard(cards: ResolveCard[], provider: string, number: string, home?: string): ResolveCard | null {
  const p = provider.trim().toLowerCase();
  const n = number.trim();
  const same = cards.filter((c) => c.card_number.trim() === n && c.provider.trim().toLowerCase() === p);
  // Своя локация раньше чужой, затем заведённая последней, затем id — ответ не зависит от
  // порядка строк, в котором база отдала карты компании.
  const order = (a: ResolveCard, b: ResolveCard) =>
    Number(b.organization_id === home) - Number(a.organization_id === home) ||
    instant(b.created_at) - instant(a.created_at) ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const live = same.filter((c) => c.status !== "archived").sort(order)[0];
  if (live) return live;
  return [...same].sort(order)[0] ?? null;
}

/**
 * Второе правило поиска карты (07.10): номер не нашёл НИ ОДНОЙ карты — ищем карту, у которой
 * номер в реестре равен второму значению карты из документа. Hoyer печатает его рядом с
 * номером: «Karte: 482682  KURIER 2» у одной фирмы, «Karte: 482856  2642290» у другой — и
 * вторая завела карты как раз под 2642290. В выписке это колонка `Kennzeichen`.
 *
 * Сравниваем ТОЛЬКО с номером карты в реестре, не с полем `label`: метка «KURIER 1» переходит
 * на новую карту при замене, и совпадение по ней молча отдало бы заправки новой, ещё не
 * заведённой карты старой. Номер, найденный первым правилом, всегда главнее — у фирм, где
 * карта находится по номеру, сюда не доходит ничего.
 *
 * Под одним вторым значением бывает несколько карт: карту заменили, значение перешло на новую,
 * старая ушла в архив. Тогда решает журнал передач — чья карта была на руках в день заправки
 * (`heldOn`). Не однозначно — карты нет: угадывать заправке водителя хуже, чем показать
 * «карта неизвестна».
 *
 * Общая для резолвера и предпросмотров загрузки (import-plan, invoice-plan): предпросмотр
 * обязан предсказывать ровно то, что сделает привязка.
 */
export function cardByDocLabel<C extends { provider: string; card_number: string }>(
  cards: C[], provider: string, label: string | null | undefined, heldOn: (card: C) => boolean,
): C | null {
  const l = (label ?? "").trim();
  if (!l) return null;
  const p = provider.trim().toLowerCase();
  const same = cards.filter((c) => c.card_number.trim() === l && c.provider.trim().toLowerCase() === p);
  if (same.length <= 1) return same[0] ?? null;
  const held = same.filter(heldOn);
  return held.length === 1 ? held[0] : null;
}

/**
 * Держатель на локальную дату (решения 14, 17): последняя запись журнала с occurred_on <= дата —
 * передача датой D действует с 00:00 D; в один день побеждает созданная последней.
 * До первой записи — сотрудник первой записи, если она `returned`, иначе держателя нет.
 */
export function holderAt(handovers: ResolveHandover[], cardId: string, localDate: string): string | null {
  const rows = handovers
    .filter((h) => h.card_id === cardId)
    .sort((a, b) => a.occurred_on.localeCompare(b.occurred_on) || instant(a.created_at) - instant(b.created_at));
  if (rows.length === 0) return null;
  const before = rows.filter((h) => h.occurred_on <= localDate);
  if (before.length === 0) return rows[0].action === "returned" ? rows[0].employee_id : null;
  const last = before[before.length - 1];
  return last.action === "issued" ? last.employee_id : null;
}

/** Метка времени в мс: строки с разными смещениями (Z и +02:00) нельзя сравнивать как текст. */
function instant(iso: string): number {
  return new Date(iso).getTime();
}

/**
 * Машина держателя на момент (решение 10): assigned_at <= момент < coalesce(released_at, ∞);
 * start_known = false — действует «с начала времён».
 * Известная история важнее (решение контролёра 14): строки start_known = false чистка 150 ставит
 * моментом миграции тем, у кого не было открытой строки, а раньше у того же человека могла быть
 * закрытая известная строка. Поэтому сначала совпадения с start_known = true, и только если их нет —
 * с start_known = false. Внутри группы — позднейший assigned_at, при равенстве — vehicle_id по возрастанию.
 */
function vehicleAt(assignments: ResolveAssignment[], employeeId: string, occurredAt: string): string | null {
  const at = instant(occurredAt);
  const matches = assignments.filter(
    (a) =>
      a.employee_id === employeeId &&
      (!a.start_known || instant(a.assigned_at) <= at) &&
      (a.released_at === null || at < instant(a.released_at)),
  );
  const pick = (group: ResolveAssignment[]) =>
    [...group].sort((a, b) => instant(b.assigned_at) - instant(a.assigned_at) || (a.vehicle_id < b.vehicle_id ? -1 : a.vehicle_id > b.vehicle_id ? 1 : 0))[0];
  const best = pick(matches.filter((a) => a.start_known)) ?? pick(matches.filter((a) => !a.start_known));
  return best?.vehicle_id ?? null;
}

export function resolveTransaction(tx: ResolveInput, ctx: ResolveContext): Resolved {
  // Все даты журнала и цен — локальный календарь организации, как в файле выписки.
  const localDate = tx.occurred_local.slice(0, 10);
  const providerPrices = ctx.prices.filter((p) => p.provider === tx.provider);
  const price = findPrice(providerPrices, tx.product, tx.station_id, localDate);
  const priced = price
    ? { price_id: price.id, net_price: price.net_price, net_amount: multiplyLitersByPrice(tx.liters, price.net_price) }
    : { price_id: null, net_price: null, net_amount: null };

  const card =
    pickCard(ctx.cards, tx.provider, tx.card_number_raw, ctx.home) ??
    cardByDocLabel(ctx.cards, tx.provider, tx.card_label_raw, (c) => holderAt(ctx.handovers, c.id, localDate) !== null);
  if (!card) {
    // Ручная привязка (решение 10) фиксирует машину и для незнакомой карты — не теряем её.
    if (tx.vehicle_override_id) return { card_id: null, employee_id: null, vehicle_id: tx.vehicle_override_id, resolution: "override", ...priced };
    return { card_id: null, employee_id: null, vehicle_id: null, resolution: "no_card", ...priced };
  }

  const employee = holderAt(ctx.handovers, card.id, localDate);
  if (tx.vehicle_override_id) {
    return { card_id: card.id, employee_id: employee, vehicle_id: tx.vehicle_override_id, resolution: "override", ...priced };
  }
  if (!employee) return { card_id: card.id, employee_id: null, vehicle_id: null, resolution: "no_holder", ...priced };

  const vehicle = vehicleAt(ctx.assignments, employee, tx.occurred_at);
  if (!vehicle) return { card_id: card.id, employee_id: employee, vehicle_id: null, resolution: "no_vehicle", ...priced };
  return { card_id: card.id, employee_id: employee, vehicle_id: vehicle, resolution: "resolved", ...priced };
}

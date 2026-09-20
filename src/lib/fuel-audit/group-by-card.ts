// Группировка заправок по карте — как в счёте Hoyer.
//
// Счёт провайдера читается так: заголовок «Karte: 482682  KURIER 2», под ним
// заправки этой карты за период по возрастанию даты, затем подытог. Человек
// сверяет наш экран со счётом строка в строку, и плоский список, где карты
// вперемешку, заставляет его водить пальцем по бумаге.
//
// Ключ группы — НОМЕР карты, а не связь с реестром: у карты, которой нет в
// реестре, связи нет вовсе (`resolution = 'no_card'`), и все такие строки
// схлопнулись бы в одну безымянную группу. Номер есть у каждой строки — он
// приходит из файла провайдера и входит в ключ дедупликации.
import type { FuelProduct } from "@/types/database";

/** Минимум, который нужен группировке; настоящая строка списка шире. */
export interface CardGroupRow {
  card_number_raw: string;
  card_label_raw: string;
  card_id: string | null;
  occurred_at: string;
  employee?: { full_name: string } | null;
  vehicle?: { fleet_number: string; plate_number: string } | null;
  product?: FuelProduct;
}

export interface CardGroup<T extends CardGroupRow> {
  /** Номер как в выписке — его человек и сверяет со счётом. */
  number: string;
  /** Метка («KURIER 2») — пояснение рядом с номером, а не замена ему. */
  label: string;
  /** Связь с реестром, если карта в нём есть. */
  cardId: string | null;
  /** Держатель и машина на момент заправок — из самих строк, без второго запроса. */
  holder: string | null;
  vehicle: string | null;
  rows: T[];
}

/** Номер карты в выписках встречается с пробелами («7008 4412 0001»). */
function key(number: string): string {
  return number.replace(/\s+/g, "").trim().toLowerCase();
}

/**
 * Строки по картам: группы по номеру карты, внутри — по возрастанию даты.
 *
 * Порядок задаём здесь, а не надеемся на порядок выборки (тот идёт новыми
 * вверх — так удобно смотреть последние заправки, но не сверять со счётом).
 *
 * Держателя и машину берём из первой строки, где они известны: обычно за
 * период карта у одного человека, а если менялась — это интересный случай, и
 * он виден в самих строках.
 */
export function groupByCard<T extends CardGroupRow>(rows: T[]): CardGroup<T>[] {
  const groups = new Map<string, CardGroup<T>>();

  for (const row of rows) {
    const k = key(row.card_number_raw);
    const group = groups.get(k) ?? {
      number: row.card_number_raw,
      label: "",
      cardId: null,
      holder: null,
      vehicle: null,
      rows: [] as T[],
    };
    // Метка и связь могут быть пустыми в части строк — берём первую непустую,
    // иначе заголовок карты зависел бы от того, какая строка попалась первой.
    if (!group.label && row.card_label_raw) group.label = row.card_label_raw;
    if (!group.cardId && row.card_id) group.cardId = row.card_id;
    if (!group.holder && row.employee?.full_name) group.holder = row.employee.full_name;
    if (!group.vehicle && row.vehicle?.plate_number) group.vehicle = row.vehicle.plate_number;
    group.rows.push(row);
    groups.set(k, group);
  }

  const sorted = [...groups.values()].sort((a, b) => a.number.localeCompare(b.number, "de", { numeric: true }));
  for (const g of sorted) {
    g.rows.sort((a, b) => a.occurred_at.localeCompare(b.occurred_at));
  }
  return sorted;
}

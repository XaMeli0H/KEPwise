// src/lib/import/rollback.ts — что именно вернёт откат импорта.
//
// Откат работает по снимкам: перед каждой записью импорт сохранил прежнюю
// строку целиком. Здесь из этих снимков собирается план — без единого запроса,
// чтобы то же самое число можно было показать в диалоге подтверждения и потом
// применить, не пересчитывая.
//
// Честное ограничение отката названо в спецификации: если после импорта
// карточку правили руками, откат унесёт и эти правки. Мы не запрещаем откат,
// но обязаны назвать число — кнопку без него не показываем.

import { splitAddressLine } from "@/lib/personnel/address";

export interface SnapshotRow {
  table: string;
  record_id: string;
  /** Прежние значения строки. `null` — записи не было, её создал импорт. */
  before: Record<string, unknown> | null;
}

/**
 * Что записать в строку при возврате снимка. Снимки пишутся целой строкой, но
 * схема с тех пор могла измениться: снимок ДО 215 знает только `address` одной
 * строкой, а адрес теперь живёт в трёх колонках. Вернув лишь `address`, откат
 * оставил бы address_* от импорта, а карточка и анкета читают именно их — и
 * «откат» молча не вернул бы адрес (/qa 01.10). Поэтому, если в снимке есть
 * `address` и нет ни одной из трёх колонок, три колонки разбираются из него тем
 * же правилом, что и миграция 215 (split_address_line ↔ splitAddressLine).
 *
 * Та же беда с переименованием колонок: снимок ДО 270 знает `gls_tour_number`,
 * а колонка теперь `client_tour_number` — старое имя PostgREST отверг бы целиком.
 */
export function restorePatch(
  table: string,
  before: Record<string, unknown>,
  skip: ReadonlySet<string>,
): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(before)) {
    if (!skip.has(key)) patch[key] = value;
  }
  const split = ["address_street", "address_postal_code", "address_city"];
  if (table === "employees" && "address" in before && !split.some((k) => k in before)) {
    const raw = typeof before.address === "string" ? before.address : "";
    const parts = raw.trim() ? splitAddressLine(raw) : { street: "", postalCode: "", city: "" };
    patch.address_street = parts.street;
    patch.address_postal_code = parts.postalCode;
    patch.address_city = parts.city;
  }
  for (const [oldKey, newKey] of RENAMED_COLUMNS[table] ?? []) {
    if (!(oldKey in patch)) continue;
    if (!(newKey in before)) patch[newKey] = patch[oldKey];
    delete patch[oldKey];
  }
  return patch;
}

/** Колонки, переименованные после того, как снимки начали писаться (270: GLS → client). */
const RENAMED_COLUMNS: Readonly<Record<string, ReadonlyArray<readonly [string, string]>>> = {
  vehicles: [["gls_tour_number", "client_tour_number"]],
};

export interface RollbackPlan {
  /** Вернуть прежние значения. */
  restore: SnapshotRow[];
  /** Созданные импортом — в архив, НЕ удалять. */
  archive: SnapshotRow[];
  /** Сколько затронутых записей правили руками после импорта. */
  editedAfter: number;
}

/**
 * Момент в миллисекундах или `null`, если строку прочитать не удалось.
 *
 * Сравнивать отметки как строки нельзя: Postgres отдаёт `+00:00` и
 * микросекунды, а момент импорта у нас помечен `Z`. Посимвольно
 * `2026-09-10T09:59:59.999999+00:00` больше, чем `2026-09-10T10:00:00.000Z`, —
 * и в предупреждение попала бы правка, которой не было.
 */
function moment(iso: string | undefined): number | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? null : ms;
}

export function planRollback(
  snapshots: SnapshotRow[],
  updatedAt: ReadonlyMap<string, string>,
  importedAt: string,
): RollbackPlan {
  const importedMs = moment(importedAt);
  const restore: SnapshotRow[] = [];
  const archive: SnapshotRow[] = [];
  let editedAfter = 0;

  for (const row of snapshots) {
    // Созданные импортом уходят в архив, а не в удаление: в проекте архив
    // вместо удаления везде, и у заведённого импортом сотрудника к моменту
    // отката уже может висеть выданная одежда или отметки в других таблицах.
    if (row.before === null) archive.push(row);
    else restore.push(row);

    const currentMs = moment(updatedAt.get(row.record_id));
    // Записи нет в карте — считаем неправленой. «Нет» здесь значит «удалена или
    // не видна нам», а не «изменена»: выдумывать правку и пугать числом хуже,
    // чем промолчать. Из плана такую строку не выбрасываем — она может лежать в
    // архиве, и восстановление прежних значений для неё по-прежнему осмысленно.
    if (currentMs === null || importedMs === null) continue;
    // Строго больше: правка ровно в момент импорта — это сам импорт, он и
    // проставил `updated_at`. Нестрогое сравнение назвало бы правкой каждую
    // затронутую строку, и предупреждению перестали бы верить.
    if (currentMs > importedMs) editedAfter += 1;
  }

  return { restore, archive, editedAfter };
}

/**
 * Сколько дней доступен откат. Срок не в том, что данные «портятся», а в том,
 * что они обживаются: через месяц поверх импорта уже лежит месяц работы, и
 * откат станет хуже любой ошибки самого импорта.
 */
export const ROLLBACK_DAYS = 30;

/** Почему кнопки отката нет. `null` — откатить можно. */
export type RollbackBlock = "already" | "expired" | null;

export function rollbackBlock(
  run: { created_at: string; rolled_back_at: string | null },
  now: Date,
): RollbackBlock {
  // «Уже откачено» проверяем первым: у старой откаченной загрузки верны обе
  // причины, но человеку нужно услышать ту, что объясняет исчезнувшую кнопку.
  // Повторный откат вернул бы снятое ПЕРЕД импортом поверх восстановленного —
  // и унёс бы всё, что сделали после отката.
  if (run.rolled_back_at) return "already";
  const createdMs = moment(run.created_at);
  // Дату прочитать не удалось — закрываем. Открытый откат по неизвестному
  // сроку опаснее лишнего отказа: отказ человек оспорит, потерянные данные нет.
  if (createdMs === null) return "expired";
  const ageDays = (now.getTime() - createdMs) / 86_400_000;
  return ageDays > ROLLBACK_DAYS ? "expired" : null;
}

/**
 * Чем кончилась запись одной строки отката. UPDATE без `.select("id")` не
 * отличает «вернул» от «не нашёл»: отказ RLS или удалённая после импорта строка —
 * это ноль строк без ошибки, и откат рапортовал «возвращено: N», вернув меньше.
 * Считать можно только `written`.
 */
export type RowWrite = "written" | "missing" | "failed";

export function rowWrite(data: readonly unknown[] | null | undefined, error: unknown): RowWrite {
  if (error) return "failed";
  return data?.length ? "written" : "missing";
}

/** Ключ объяснения для строки, которую откат не нашёл (ноль строк без ошибки). */
export const ROW_MISSING_KEY = "importRollbackRowNotRestored";

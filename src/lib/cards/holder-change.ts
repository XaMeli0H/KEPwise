// src/lib/cards/holder-change.ts — строки журнала передач при смене держателя вне мастера передачи.
// Резолвер заправок (fuel-audit/resolve.ts) берёт держателя только из журнала, поэтому каждая смена
// current_holder_id обязана оставить в нём след (решение контролёра 21). Без I/O.
//
// Пометки — КЛЮЧИ словаря, а не готовый текст: запись читают в шести локалях, и текст берётся на
// языке того, кто действие сделал (как `cardReturnedOnArchive` у увольнения, решение 23).

/** Пометка строки issued при заведении карты с держателем (решение 14, как бэкфилл 151). */
export const CARD_CREATED_NOTE_KEY = "fcNoteCreated";
/** Пометка строк, записанных при смене держателя импортом файла. */
export const IMPORT_HOLDER_NOTE_KEY = "fcNoteImport";
/** Пометка строк, записанных откатом импорта. */
export const IMPORT_ROLLBACK_NOTE_KEY = "fcNoteImportRollback";

export type HolderHandoverRow = {
  action: "returned" | "issued";
  employee_id: string;
  occurred_on: string;
  note: string;
};

/**
 * Смена держателя prev → next одной датой: сначала returned прежнему, потом issued новому.
 * Без изменения — пусто. Порядок важен: в один день резолвер берёт созданную последней, поэтому
 * писать строки нужно по одной, в этом порядке, а не одной пакетной вставкой (равный created_at).
 */
export function holderChangeHandovers(
  prev: string | null,
  next: string | null,
  date: string,
  note: string,
): HolderHandoverRow[] {
  if ((prev ?? null) === (next ?? null)) return [];
  const rows: HolderHandoverRow[] = [];
  if (prev) rows.push({ action: "returned", employee_id: prev, occurred_on: date, note });
  if (next) rows.push({ action: "issued", employee_id: next, occurred_on: date, note });
  return rows;
}

/** Пометка строк, записанных переездом сотрудника в другую локацию (132/150). */
export const MOVED_NOTE_KEY = "fcNoteMoved";

/**
 * Номера карт, по которым надо перепривязать заправки, когда номер карты изменился:
 * файл импорта завёл или переписал карту, откат импорта вернул прежний номер из снимка.
 *
 * Возвращает и СТАРЫЙ, и НОВЫЙ, и вот почему. Строки старого номера привязаны к этой
 * карте и должны от неё отцепиться, а строки нового лежат как «карта неизвестна» с
 * `card_id = null` — по `card_id` их не найти вовсе: резолвер ищет карту по
 * `card_number_raw` (`pickCard`). Номер не изменился — пусто, пересчитывать нечего.
 *
 * Правило живёт здесь, а не в двух ветках записи: у импорта и у его отката оно одно, и
 * разъехавшись, оно разъедется молча (пункты 16 и 18).
 */
export function changedCardNumbers(before: unknown, after: unknown): string[] {
  const clean = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const from = clean(before);
  const to = clean(after);
  if (from === to) return [];
  return [from, to].filter((n) => n !== "");
}

export type MovedCard = { id: string; organization_id: string; current_holder_id: string | null };
export type MovedCardReturn = { cardId: string; orgId: string; row: HolderHandoverRow };

/**
 * Переезд сотрудника (`move_employee_to_location`) снимает его карты в ПОКИНУТЫХ локациях
 * одним update — без строки в журнале. А держателя заправки резолвер читает ТОЛЬКО по
 * журналу: без записи `returned` новые и пересчитанные заправки так и остаются за уехавшим,
 * чьё имя из чужой локации уже не читается, и строка выглядит как «водитель —», а не
 * «держатель неизвестен». Карты целевой локации едут с человеком и остаются за ним.
 *
 * `allowedOrgIds` — локации КОМПАНИИ того, кто делает переезд (белый список, не фильтр
 * «на всякий случай»). Id сотрудника приходит от клиента, а RLS чтения карт стоит на
 * `member_org_ids()` — она не ограничена одной компанией. Без этого списка админ компании
 * А, оставшийся активным членом какой-нибудь локации компании Б, мог бы получить запись
 * журнала и пересчёт в чужой компании под сервисным ключом, мимо её прав и биллинга.
 */
export function movedCardReturns(
  cards: MovedCard[],
  employeeId: string,
  targetOrgId: string,
  date: string,
  note: string,
  allowedOrgIds: string[],
): MovedCardReturn[] {
  const allowed = new Set(allowedOrgIds);
  return cards
    .filter(
      (c) =>
        c.current_holder_id === employeeId &&
        c.organization_id !== targetOrgId &&
        allowed.has(c.organization_id),
    )
    .map((c) => ({
      cardId: c.id,
      orgId: c.organization_id,
      // Возврат без выдачи: карта осталась в прежней локации, на базе.
      row: holderChangeHandovers(employeeId, null, date, note)[0],
    }));
}

/**
 * Ключ пометки возврата, когда статус карты снимает держателя (решение контролёра 22). Иначе
 * заправки по утерянной карте тихо приписались бы прежнему держателю — ровно тот случай, ради
 * которого аудит. null — статус держателя не снимает.
 */
export function statusReturnNoteKey(status: string): string | null {
  if (status === "lost") return "fcNoteLost";
  if (status === "blocked") return "fcNoteBlocked";
  if (status === "archived") return "fcNoteArchived";
  return null;
}

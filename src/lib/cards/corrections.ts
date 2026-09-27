// Исправления по топливной карте (198, решения владельца 28.09) — чистая логика без I/O:
//   • перенос карты в другую локацию компании (move_fuel_card_to_location);
//   • отмена ошибочной передачи (void_fuel_card_handover).
// Слой данных приносит строки, действие зовёт функцию базы; здесь — какие локации
// предлагать, какую запись можно отменить и как перевести отказ базы в слова.
import { handoverBeforeLast } from "./logic";

/** Членство человека в локации — ровно то, что нужно, чтобы решить «может ли он там писать в „Топливо“». */
export type FuelMembership = {
  organization_id: string;
  is_owner: boolean | null;
  module_access: Record<string, unknown> | null;
};

/**
 * Право записи «Топливо» в локации по строке членства — зеркало `edit_org_ids('fuel')` и
 * `admin_org_ids()` (116). Биллинг-гейт у локаций общий с компанией и проверяется отдельно
 * (`canEditModule` в действии).
 */
export function canEditFuelIn(m: FuelMembership): boolean {
  if (m.is_owner) return true;
  const access = m.module_access ?? {};
  return access.admin === "edit" || access.fuel === "edit";
}

/**
 * Куда можно перенести карту: другие локации своей компании, где у человека есть право
 * записи «Топливо». Пустой список — пункт меню не показываем: одна локация или права нет.
 */
export function cardMoveTargets<T extends { id: string }>(
  depots: T[],
  currentOrgId: string,
  memberships: FuelMembership[],
): T[] {
  const editable = new Set(memberships.filter(canEditFuelIn).map((m) => m.organization_id));
  return depots.filter((d) => d.id !== currentOrgId && editable.has(d.id));
}

/** Код отказа базы при переносе → ключ словаря. */
export function moveCardErrorKey(message: string): string {
  if (message.includes("card_held")) return "errCardHeldMove";
  if (message.includes("card_number_taken")) return "errCardNumberTakenTarget";
  if (message.includes("same_location")) return "errSameLocation";
  if (message.includes("other_company")) return "errOtherCompany";
  if (message.includes("forbidden")) return "errNoRightsHere";
  if (message.includes("not_found")) return "notFound";
  return "error";
}

/** Код отказа базы при отмене передачи → ключ словаря. */
export function voidHandoverErrorKey(message: string): string {
  if (message.includes("operation_split")) return "errVoidOperationSplit";
  if (message.includes("not_latest")) return "errVoidNotLatest";
  if (message.includes("moved_after")) return "errVoidMovedAfter";
  if (message.includes("already_voided")) return "errVoidAlready";
  if (message.includes("void_reason_required")) return "errVoidReasonRequired";
  if (message.includes("card_not_active")) return "errVoidCardNotActive";
  if (message.includes("holder_unavailable")) return "errVoidHolderUnavailable";
  if (message.includes("forbidden")) return "errNoRightsHere";
  if (message.includes("not_found")) return "notFound";
  return "error";
}

export const VOID_REASON_MAX = 500;

/** Причина отмены: 1–500 знаков после обрезки пробелов (та же планка, что в базе). */
export function cleanVoidReason(value: unknown): string | null {
  const s = typeof value === "string" ? value.trim() : "";
  return s.length >= 1 && s.length <= VOID_REASON_MAX ? s : null;
}

type JournalRow = {
  id: string;
  occurred_on: string;
  created_at: string;
  voided_at: string | null;
};

/**
 * Какую запись журнала можно отменить: последнюю НЕотменённую — в том же порядке, что и
 * функция базы (дата на бумаге, потом момент ввода, потом id). Отменять из середины
 * нельзя: после неё уже были другие передачи. null — журнал пуст или всё отменено.
 */
export function voidableHandoverId(rows: JournalRow[]): string | null {
  const live = rows.filter((r) => !r.voided_at);
  if (!live.length) return null;
  const sorted = [...live].sort((a, b) => {
    if (a.occurred_on !== b.occurred_on) return a.occurred_on < b.occurred_on ? 1 : -1;
    const ta = Date.parse(a.created_at);
    const tb = Date.parse(b.created_at);
    if (ta !== tb) return tb - ta;
    return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
  });
  return sorted[0].id;
}

/**
 * Кто станет держателем после отмены записи — для подтверждения ДО нажатия. Отменили
 * выдачу — карта на базе; отменили возврат — карта снова у того, от кого её приняли.
 * `null` — на базе.
 */
export function holderAfterVoid(row: { action: "issued" | "returned"; employee_id: string | null }): string | null {
  return row.action === "returned" ? row.employee_id : null;
}

/**
 * Почему последнюю запись нельзя отменить — тот же порядок проверок, что в функции базы
 * `void_fuel_card_handover` (QA 28.09, R4): экран не обещает «Отменить запись» там, где база
 * откажет, а сразу говорит причину. null — отменить можно.
 *   • `moved` — запись сделана до переноса карты в эту локацию (moved_after);
 *   • `notActive` — отмена вернула бы карту водителю, а карта не «в работе» (card_not_active);
 *   • `holderGone` — тот, к кому вернулась бы карта, уволен или не в этой локации
 *     (holder_unavailable).
 */
export type VoidBlock = "moved" | "notActive" | "holderGone";

export const VOID_BLOCK_KEY: Record<VoidBlock, string> = {
  moved: "errVoidMovedAfter",
  notActive: "errVoidCardNotActive",
  holderGone: "errVoidHolderUnavailable",
};

export function voidBlocker(input: {
  handoverCreatedAt: string;
  /** Момент последнего переноса карты (любого), null — не переносили. */
  lastMoveAt: string | null;
  /** К кому вернётся карта после отмены; null — на базу. */
  holderAfterId: string | null;
  cardStatus: string;
  /** Тот, к кому вернётся карта, — в штате этой локации и не в архиве. */
  holderAfterAvailable: boolean;
}): VoidBlock | null {
  if (input.lastMoveAt && Date.parse(input.lastMoveAt) > Date.parse(input.handoverCreatedAt)) return "moved";
  if (input.holderAfterId) {
    if (input.cardStatus !== "active") return "notActive";
    if (!input.holderAfterAvailable) return "holderGone";
  }
  return null;
}

/**
 * Нижняя граница даты передачи (QA 28.09, T2): не раньше последней неотменённой записи и не
 * раньше дня переноса карты в эту локацию — то же правило, что триггер 195/198
 * (`fuel_card_move_day`). null — границы нет.
 */
export function handoverDateFloor(lastOn: string | null | undefined, movedOn: string | null | undefined): string | null {
  const days = [lastOn, movedOn].filter((d): d is string => !!d);
  return days.length ? days.reduce((max, d) => (d > max ? d : max)) : null;
}

/** Дата передачи против обеих границ → код словаря; null — дата подходит. */
export function handoverDateError(occurredOn: string, lastOn: string | null, movedOn: string | null): string | null {
  if (handoverBeforeLast(occurredOn, lastOn)) return "errHandoverBeforeLast";
  if (movedOn && occurredOn < movedOn) return "errHandoverBeforeMove";
  return null;
}

/** Отказ базы о дате передачи → код словаря; null — отказ не про дату. */
export function handoverDateDbErrorKey(message: string): string | null {
  if (message.includes("handover_before_move")) return "errHandoverBeforeMove";
  if (message.includes("handover_before_last")) return "errHandoverBeforeLast";
  return null;
}

type MoveLite = { from_org_id: string | null; label_before: string | null };

/**
 * Метку какой можно предложить вернуть при переносе в `targetId` (QA 28.09, U4): последний
 * перенос привёз карту сюда именно оттуда и снял там метку, а у карты сейчас метки нет.
 * Свободна ли метка в целевой локации — отдельная проверка (и ещё раз — в базе).
 */
export function restorableLabel(latestMove: MoveLite | null, targetId: string, cardLabel: string | null): string | null {
  if (!latestMove || (cardLabel ?? "") !== "") return null;
  const label = (latestMove.label_before ?? "").trim();
  return latestMove.from_org_id === targetId && label ? label : null;
}

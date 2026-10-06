// История топливной карты одной лентой (решение владельца 27.09): передачи под
// подпись и просмотры PIN — вместе, новые сверху. Чистая логика без I/O: слой
// данных приносит строки, экран рисует события.
//
// Смены статуса сегодня не журналируются (fuel_cards.status правится на месте),
// поэтому в ленте их нет — выдумывать их по косвенным признакам нельзя. Когда
// появится журнал статусов, он станет третьим источником здесь (qa/decisions.md).
import { dateIn } from "@/lib/i18n/datetime";
import type { FuelCardHandover, FuelCardMove, FuelCardPinAccess } from "@/types/database";

/**
 * Заметка, которую миграция 151 поставила передачам «держатель при заведении» — по-русски
 * и в базе навсегда (журнал append-only, HGB 10 лет). Переписывать строку нельзя, поэтому
 * перевод — на экране: лента показывает подпись на языке интерфейса (спек 2026-10-06, B5).
 */
export const MIGRATION_151_HOLDER_NOTE = "Миграция 151: держатель при заведении, передача не записывалась";

/** Служебная заметка передачи → ключ подписи; заметка человека — `null` (показывается как есть). */
export function handoverNoteKey(note: string | null | undefined): string | null {
  return note?.trim() === MIGRATION_151_HOLDER_NOTE ? "fcEvMigratedHolder" : null;
}

/** Сколько последних событий показывает сама карточка; остальное — «Вся история». */
export const CARD_HISTORY_PREVIEW = 5;

export type HandoverHistoryInput = FuelCardHandover & {
  employeeName: string | null;
  authorName: string;
  /** Оформила поддержка KEPwise (платформенный вход в фирму) — экран пишет это, а не имя. */
  authorIsSupport?: boolean;
  /** Кто отменил запись (198); пусто — не отменяли или имя не прочиталось. */
  voidedByName?: string;
  voidedBySupport?: boolean;
};
export type PinHistoryInput = FuelCardPinAccess & { userName: string; userIsSupport?: boolean };
/** Перенос карты между локациями (198): имена локаций — снимком, автор — именем. */
export type MoveHistoryInput = FuelCardMove & { authorName: string; authorIsSupport?: boolean };

/** Отмена ошибочной записи (198): строка остаётся в ленте зачёркнутой, с причиной. */
export type HandoverVoid = { at: string; reason: string; byName: string; bySupport: boolean };

export type CardHistoryEvent =
  | {
      kind: "handover";
      id: string;
      /** День события в календаре компании — передача датируется днём, не моментом. */
      day: string;
      /** Момент записи — порядок внутри одного дня. */
      at: string;
      action: "issued" | "returned";
      employeeName: string | null;
      driverSigned: boolean;
      companySigned: boolean;
      companySignerName: string | null;
      source: "human" | "system";
      authorName: string;
      authorIsSupport: boolean;
      note: string;
      /** Замена карты (124): две строки одной операции отменяются вместе. */
      operationId: string | null;
      /** Отменена как ошибочная (198); null — действует. */
      voided: HandoverVoid | null;
    }
  | {
      kind: "move";
      id: string;
      day: string;
      at: string;
      /** Пусто — основная локация без своего имени; экран пишет «Основная». */
      fromName: string;
      toName: string;
      /** Метка «KURIER N», снятая из-за занятости в новой локации; пусто — не снимали. */
      labelBefore: string;
      /** Метка, возвращённая при переносе обратно; пусто — не возвращали. */
      labelRestored: string;
      authorName: string;
      authorIsSupport: boolean;
    }
  | {
      kind: "pin";
      id: string;
      day: string;
      at: string;
      userName: string;
      userIsSupport: boolean;
    };

/**
 * Сливает передачи и просмотры PIN в одну ленту, новые сверху.
 *
 * Порядок — сначала по дню в календаре компании, потом по моменту записи.
 * Передачу оформляют задним числом (дата на бумаге раньше даты ввода), поэтому
 * сравнивать её `created_at` с моментом просмотра PIN напрямую нельзя: выдача
 * от понедельника, внесённая в среду, встала бы выше просмотра во вторник.
 */
export function mergeCardHistory(
  handovers: HandoverHistoryInput[],
  pins: PinHistoryInput[],
  tz: string | null | undefined,
  moves: MoveHistoryInput[] = [],
): CardHistoryEvent[] {
  const events: CardHistoryEvent[] = [
    ...handovers.map((h) => ({
      kind: "handover" as const,
      id: h.id,
      day: h.occurred_on,
      at: h.created_at,
      action: h.action,
      employeeName: h.employeeName,
      driverSigned: !!h.signature_path,
      companySigned: !!h.company_signature_path,
      companySignerName: h.company_signer_name,
      source: h.source,
      authorName: h.authorName,
      authorIsSupport: h.authorIsSupport === true,
      note: h.note,
      operationId: h.operation_id ?? null,
      voided: h.voided_at
        ? {
            at: h.voided_at,
            reason: h.void_reason ?? "",
            byName: h.voidedByName ?? "",
            bySupport: h.voidedBySupport === true,
          }
        : null,
    })),
    ...moves.map((m) => ({
      kind: "move" as const,
      id: m.id,
      day: dateIn(m.created_at, tz),
      at: m.created_at,
      fromName: m.from_name,
      toName: m.to_name,
      labelBefore: m.label_before,
      labelRestored: m.label_restored ?? "",
      authorName: m.authorName,
      authorIsSupport: m.authorIsSupport === true,
    })),
    ...pins.map((p) => ({
      kind: "pin" as const,
      id: p.id,
      day: dateIn(p.occurred_at, tz),
      at: p.occurred_at,
      userName: p.userName,
      userIsSupport: p.userIsSupport === true,
    })),
  ];
  return events.sort((a, b) => {
    if (a.day !== b.day) return a.day < b.day ? 1 : -1;
    const ta = Date.parse(a.at);
    const tb = Date.parse(b.at);
    if (ta !== tb) return tb - ta;
    return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
  });
}

/** Что стоит в шапке карточки вместо «⋯»: меню, пометка «только чтение» или ничего. */
export type CardMenuMode = "menu" | "readOnly" | "none";

/**
 * `canEdit` — право записи с учётом подписки (canEditModule); `hasEditRight` —
 * то же право без биллинг-гейта. Пустое меню при read_only выглядело бы
 * поломкой, поэтому человек с правом видит короткое «только чтение»; у кого
 * права записи нет вовсе — ни меню, ни пометки.
 */
export function cardMenuMode(canEdit: boolean, hasEditRight: boolean): CardMenuMode {
  if (canEdit) return "menu";
  return hasEditRight ? "readOnly" : "none";
}

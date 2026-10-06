// src/lib/inventory/count-screen-types.ts — форма данных экрана счёта.
// Отдельно от count-screen-data.ts (server-only): типы нужны и клиенту.
import type { EntryLite } from "@/lib/inventory/count-logic";
import type { CountStatus, ItemKind, ItemUnit, LineSource } from "@/types/inventory";

export interface CountScreenLine {
  id: string;
  source: LineSource;
  kind: ItemKind;
  number: string;
  name: string;
  serial: string | null;
  unit: ItemUnit;
  placeId: string | null;
  placeName: string | null;
  placeDetail: string | null;
  /** «Должно быть» у вещи по количеству; null — слепой счёт или штучная. */
  expectedQty: number | null;
  /** Вещь числилась пропавшей ещё до пересчёта. */
  wasMissing: boolean;
}

export interface CountScreenData {
  countId: string;
  title: string;
  status: CountStatus;
  blind: boolean;
  instruction: string;
  /** Живые строки (без снятых и привязанных «та же вещь»). */
  lines: CountScreenLine[];
  /** Отметки сервера; отметки привязанных строк уже переписаны на целевую. */
  entries: EntryLite[];
  /** Неархивные места локации. */
  places: { id: string; name: string }[];
  /** Область пересчёта; null — вся локация. */
  scopePlaceIds: string[] | null;
  /** Пересчёт уже был на проверке: счёт сейчас — Nachzählung. */
  reviewStarted: boolean;
}

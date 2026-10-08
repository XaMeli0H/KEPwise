// src/lib/inventory/count-screen-types.ts — форма данных экрана счёта.
// Отдельно от count-screen-data.ts (server-only): типы нужны и клиенту.
import type { EntryLite } from "@/lib/inventory/count-logic";
import type { CountRole } from "@/lib/inventory/count-roles";
import type { PickerLocation } from "@/lib/inventory/place-options";
import type { CountStatus, ItemKind, ItemUnit, LineSource } from "@/types/inventory";

/** Место на экране счёта: `name` — полная подпись. */
export interface CountScreenPlace {
  id: string;
  name: string;
}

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
  /**
   * Места, где человек может отмечать: неархивные места рамки, которые он видит, в
   * порядке дерева, с полной подписью. Место находки и место новой вещи — только из них
   * (база: place_not_in_count / no_right).
   */
  places: CountScreenPlace[];
  /** Видимые места рамки (вкладки), в порядке дерева; null — старый пересчёт на всю локацию. */
  scopePlaceIds: string[] | null;
  /** У фирмы больше одной локации: подпись новой комнаты — «Локация · Комната». */
  multiLocation: boolean;
  /**
   * Места-локации рамки, видимые человеку: «Новое место» на экране счёта заводит комнату
   * только в них (база допишет её в рамку). Общее место здесь не заводят — в рамку оно
   * не попадёт.
   */
  createLocations: PickerLocation[];
  /** Роль в пересчёте: считающий видит только строки своих мест. */
  role: CountRole;
  /** Пересчёт уже был на проверке: счёт сейчас — Nachzählung. */
  reviewStarted: boolean;
}

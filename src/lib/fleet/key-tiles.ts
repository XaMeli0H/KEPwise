// Отбор плиток ключевых цифр машины для ПК (задача 6b) — чистые правила без
// i18n и без базы: отдаёт КЛЮЧИ подписей, страница переводит. Плитки — ПК-вид
// фактов, которые уже есть в шапке и блоке документов карточки; новых данных
// здесь не бывает. Нет данных — нет плитки (не «0 km»), ни одной — пустой список.
import { documentStatus, DOCUMENT_STATUS_KEY } from "@/lib/personnel/documents";
import { VEHICLE_DOC_KEY } from "@/lib/reports/labels";
import { formatDate } from "@/lib/i18n/datetime";
import type { Locale } from "@/lib/i18n/messages";

export type KeyTileSpec = {
  labelKey: string;
  value: string;
  subKey?: string;
  tone?: "warning" | "danger";
};

/** Порог «жёлтого» до ТО — тот же, что у стадии yellow в `calc_health_status`. */
export const SERVICE_WARN_KM = 2000;

/** Одна строка километров для факта шапки и плитки — разойтись им негде. */
export const formatKm = (km: number, locale: Locale) => `${km.toLocaleString(locale)} km`;

export function vehicleKeyTiles({
  odometer,
  untilServiceKm,
  docs,
  today,
  locale,
}: {
  /** `vehicles.current_odometer`; 0 у импорта без пробега — плитки нет. */
  odometer: number;
  /** `vehicle_health.km_until_service`, когда первое ТО внесено; иначе null. */
  untilServiceKm: number | null;
  /** Документы машины — тот же список, что в блоке документов. */
  docs: { doc_type: string; expires_on: string | null }[];
  today: string;
  locale: Locale;
}): KeyTileSpec[] {
  const tiles: KeyTileSpec[] = [];
  if (odometer > 0) tiles.push({ labelKey: "odometer", value: formatKm(odometer, locale) });
  if (untilServiceKm != null) {
    tiles.push({
      labelKey: "untilService",
      value: formatKm(untilServiceKm, locale),
      tone: untilServiceKm <= SERVICE_WARN_KM ? "warning" : undefined,
    });
  }
  // Ближайший срок — минимум по дате среди документов со сроком (истёкшие
  // тоже: блок красит их красным, плитка зеркалит блок).
  const nearest = docs
    .filter((d): d is { doc_type: string; expires_on: string } => !!d.expires_on)
    .sort((a, b) => a.expires_on.localeCompare(b.expires_on))[0];
  if (nearest) {
    const status = documentStatus(nearest.expires_on, today);
    tiles.push({
      labelKey: VEHICLE_DOC_KEY[nearest.doc_type] ?? "otherDoc",
      // `tz` null — ровно как в блоке документов.
      value: formatDate(nearest.expires_on, null, locale),
      subKey: DOCUMENT_STATUS_KEY[status],
      tone: status === "expired" ? "danger" : status === "expiring" ? "warning" : undefined,
    });
  }
  return tiles;
}

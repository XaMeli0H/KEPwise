// Отбор плиток ключевых цифр машины для ПК (задача 6b) — чистые правила без
// i18n и без базы: отдаёт КЛЮЧИ подписей, страница переводит. Плитки — ПК-вид
// фактов, которые уже есть в шапке и блоке документов карточки; новых данных
// здесь не бывает. Нет данных — нет плитки (не «0 km»), ни одной — пустой список.
import { documentStatus, DOCUMENT_STATUS_KEY } from "@/lib/personnel/documents";
import { VEHICLE_DOC_KEY } from "@/lib/reports/labels";
import { SERVICE_DOC_TYPES } from "@/lib/fleet/service-doc-types";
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
/** Порог «красного» до ТО — как красная ступень `calc_health_status` (миграция 173). */
export const SERVICE_DANGER_KM = 500;

/**
 * Тон «до ТО» — один для факта шапки и плитки (T-2, 04.10): красный от 500 км
 * включительно (и в минусе — ТО просрочено), жёлтый до 2000, выше — без тона.
 */
export function serviceTone(km: number): KeyTileSpec["tone"] {
  if (km <= SERVICE_DANGER_KM) return "danger";
  if (km <= SERVICE_WARN_KM) return "warning";
  return undefined;
}

/** Одна строка километров для факта шапки и плитки — разойтись им негде. */
export const formatKm = (km: number, locale: Locale) => `${km.toLocaleString(locale)} km`;

type DatedDoc = { doc_type: string; expires_on: string };

/**
 * Ближайший срок документа (R23, 04.10). Правило:
 *   1. документы без срока не считаются;
 *   2. у одного типа — только ПОСЛЕДНИЙ срок: новая HU не отменяет запись старой,
 *      и минимум застревал бы на прошлогодней (исключение — `other`: разные
 *      бумаги под одним типом, каждая сама по себе);
 *   3. истёкшие гарантия и пакет обслуживания — не долг, как в ленте напоминаний
 *      (`SERVICE_DOC_TYPES`), иначе плитка стояла бы на гарантии 2020 года;
 *   4. из оставшихся — минимум по дате (истёкшие прочие остаются: блок красит их
 *      красным, плитка зеркалит блок).
 */
export function nearestVehicleDoc(
  docs: { doc_type: string; expires_on: string | null }[],
  today: string,
): DatedDoc | null {
  const latestByType = new Map<string, DatedDoc>();
  const others: DatedDoc[] = [];
  for (const d of docs) {
    if (!d.expires_on) continue;
    const dated: DatedDoc = { doc_type: d.doc_type, expires_on: d.expires_on };
    if (d.doc_type === "other") {
      others.push(dated);
      continue;
    }
    const cur = latestByType.get(d.doc_type);
    if (!cur || dated.expires_on > cur.expires_on) latestByType.set(d.doc_type, dated);
  }
  return (
    [...latestByType.values(), ...others]
      .filter((d) => !(SERVICE_DOC_TYPES.has(d.doc_type) && d.expires_on < today))
      .sort((a, b) => a.expires_on.localeCompare(b.expires_on))[0] ?? null
  );
}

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
      tone: serviceTone(untilServiceKm),
    });
  }
  const nearest = nearestVehicleDoc(docs, today);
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

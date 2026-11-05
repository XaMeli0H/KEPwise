// События Digitaler Fahrzeugschein (283) в ленте истории машины и в разделе досье.
// Чистая функция: журнал → строки ленты, без запросов.
import type { VehicleHistoryEvent } from "@/lib/fleet/history";
import { t, tFormat, type Locale } from "@/lib/i18n/messages";
import type { DfzEventKind, VehicleDfzEvent } from "@/types/database";

const TITLE_KEY: Record<DfzEventKind, string> = {
  qr_issued: "histDfzQrIssued",
  qr_discarded: "histDfzQrDiscarded",
  activated: "histDfzActivated",
  invalidated: "histDfzInvalidated",
  holder_phone_changed: "histDfzPhoneChanged",
  copy_issued: "histDfzCopyIssued",
  copy_confirmed: "histDfzCopyConfirmed",
  copy_revoked: "histDfzCopyRevoked",
  copy_waived: "histDfzCopyWaived",
};

/** Текст события; `name` подставляется в копиях (в досье — псевдоним, если имена скрыты). */
export function dfzEventTitle(kind: DfzEventKind, name: string, tr: (key: string, params?: Record<string, string>) => string): string {
  return tr(TITLE_KEY[kind], { name });
}

/** События копий — со значком человека, события оригинала — со значком файла. */
const isCopy = (k: DfzEventKind) => k.startsWith("copy_");
const DANGER: ReadonlySet<DfzEventKind> = new Set(["invalidated", "holder_phone_changed"]);

/**
 * Одна строка ленты на строку журнала. Отменённые остаются — с пометкой «Storniert»,
 * как отменённые карты в истории сотрудника (журнал append-only).
 * `sort` — дата события в полдень, как у других событий без времени (обход).
 */
export function dfzHistoryEvents(
  events: VehicleDfzEvent[],
  employees: Map<string, string>,
  locale: Locale,
  // Пояс не нужен: occurred_on — календарный день; параметр оставлен ради единого вида вызова.
  _tz?: string | null,
): VehicleHistoryEvent[] {
  return events.map((e) => {
    const name = e.employee_id ? (employees.get(e.employee_id) ?? "—") : "—";
    const voided = e.voided_at ? t(locale, "empHistCardVoided") : "";
    return {
      sort: `${e.occurred_on}T12:00:00`,
      date: e.occurred_on,
      icon: isCopy(e.kind) ? "user" : "file",
      tone: DANGER.has(e.kind) ? "danger" : undefined,
      title: dfzEventTitle(e.kind, name, (k, p) => (p ? tFormat(locale, k, p) : t(locale, k))),
      detail: [voided, e.note].filter(Boolean).join(" · "),
      author: undefined,
    };
  });
}

// Адрес выгрузки досье из выбора на экране сборки. Контракт маршрута —
// parseDossierParams (params.ts); тест сверяет, что маршрут читает адрес ровно так.
//
// Модуль клиентский: params.ts здесь только типами — его рантайм тянет messages.ts
// (все шесть словарей) в бандл браузера. Порядок разделов приходит аргументом.
import type { AttachmentLevel, VehicleSectionId } from "./params";

export type DossierFormState = {
  vehicleId: string;
  periodMode: "all" | "range";
  from: string;
  to: string;
  locale: string;
  format: "pdf" | "xlsx";
  attachments: AttachmentLevel;
  names: boolean;
  sections: readonly VehicleSectionId[];
};

type SectionMeta = { id: VehicleSectionId; internal: boolean };

/**
 * Что не так с периодом «с… по…» (для «всей истории» — ничего):
 * - `missing` — обе даты пусты: иначе ушла бы вся история под видом периода;
 * - `conflict` — «с» позже «по»;
 * - `future` — дата позже сегодняшнего дня (`today` — localToday() устройства).
 * Сравнение строк YYYY-MM-DD лексикографическое — оно же календарное.
 */
export type PeriodIssue = "missing" | "conflict" | "future";

export const PERIOD_ISSUE_KEY: Record<PeriodIssue, string> = {
  missing: "rptPickDates",
  conflict: "errDatesConflict",
  future: "rptErrDateFuture",
};

export function periodIssue(mode: "all" | "range", from: string, to: string, today: string): PeriodIssue | null {
  if (mode === "all") return null;
  if (!from && !to) return "missing";
  if (from && to && from > to) return "conflict";
  if ((to && to > today) || (from && from > today)) return "future";
  return null;
}

/** Кнопка «Скачать» доступна: машина выбрана и с периодом всё в порядке. */
export function canDownload(vehicleId: string | null, issue: PeriodIssue | null): boolean {
  return Boolean(vehicleId) && issue === null;
}

/**
 * Разделы при первом открытии: всё, кроме внутренних (ремонты с суммами, топливо).
 * Внутреннее попадает в файл только осознанной галочкой — файл наружу не отозвать.
 */
export function defaultSections(all: readonly SectionMeta[]): VehicleSectionId[] {
  return all.filter((s) => !s.internal).map((s) => s.id);
}

export function dossierQuery(state: DossierFormState, order: readonly SectionMeta[]): string {
  const q = new URLSearchParams();
  q.set("vehicle", state.vehicleId);
  if (state.periodMode === "range") {
    if (state.from) q.set("from", state.from);
    if (state.to) q.set("to", state.to);
  }
  q.set("locale", state.locale);
  q.set("format", state.format);
  // Excel вложений не несёт: маршрут и так сбросит, но адрес не должен обманывать.
  q.set("attachments", state.format === "xlsx" ? "none" : state.attachments);
  if (state.names) q.set("names", "1");
  const wanted = new Set(state.sections);
  q.set("sections", order.filter((s) => wanted.has(s.id)).map((s) => s.id).join(","));
  return q.toString();
}

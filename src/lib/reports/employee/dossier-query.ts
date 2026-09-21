// Адрес выгрузки досье сотрудника из выбора на экране сборки. Контракт маршрута —
// parseEmployeeDossierParams (params.ts); тест сверяет, что маршрут читает адрес ровно так.
//
// Модуль клиентский: params.ts здесь только типами — его рантайм тянет messages.ts
// (все шесть словарей) в бандл браузера. Порядок разделов приходит аргументом.
//
// Проверка периода общая с досье машины (periodIssue / PERIOD_ISSUE_KEY / canDownload):
// правила «нужна хотя бы одна дата», «с позже по», «дата в будущем» одни и те же, и
// расходиться им нельзя — иначе одна форма ругается, а вторая молчит.
import { canDownload, PERIOD_ISSUE_KEY, periodIssue, type PeriodIssue } from "@/lib/reports/vehicle/dossier-query";
import type { EmployeeSectionId } from "./params";

export { canDownload, PERIOD_ISSUE_KEY, periodIssue };
export type { PeriodIssue };

export type EmployeeDossierFormState = {
  employeeId: string;
  periodMode: "all" | "range";
  from: string;
  to: string;
  locale: string;
  format: "pdf" | "xlsx";
  names: boolean;
  sections: readonly EmployeeSectionId[];
};

type SectionMeta = { id: EmployeeSectionId; internal: boolean };

/**
 * Разделы при первом открытии: всё, кроме внутренних (штрафы и ДТП — оценка
 * поведения человека). Внутреннее попадает в файл только осознанной галочкой —
 * файл наружу не отозвать.
 */
export function defaultEmployeeSections(all: readonly SectionMeta[]): EmployeeSectionId[] {
  return all.filter((s) => !s.internal).map((s) => s.id);
}

export function employeeDossierQuery(state: EmployeeDossierFormState, order: readonly SectionMeta[]): string {
  const q = new URLSearchParams();
  q.set("employee", state.employeeId);
  if (state.periodMode === "range") {
    if (state.from) q.set("from", state.from);
    if (state.to) q.set("to", state.to);
  }
  q.set("locale", state.locale);
  q.set("format", state.format);
  if (state.names) q.set("names", "1");
  const wanted = new Set(state.sections);
  q.set("sections", order.filter((s) => wanted.has(s.id)).map((s) => s.id).join(","));
  return q.toString();
}

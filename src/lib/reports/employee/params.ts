// Параметры досье сотрудника из адреса выгрузки — зеркало params.ts досье машины.
// Всё, что пришло из URL, проверяется здесь: кривое — ошибка, неизвестное — отбрасывается.
//
// Отличие от машины: вложений (схемы, фото) у досье человека нет — подписи живут в
// акте передачи и в Nachweis инструктажа, и вшивать их в личное дело незачем. Поэтому
// в параметрах нет `attachments`, а галочка имён управляет именами ДРУГИХ людей
// (вторая сторона передачи): имя самого человека в его же деле стоит всегда.
import type { Locale } from "@/lib/i18n/messages";
import { REPORT_LOCALE } from "@/lib/report/report-locale";
import type { ReportPeriod } from "@/lib/reports/period";

export type EmployeeSectionId =
  | "timeline" | "absences" | "fines" | "accidents" | "handovers" | "documents" | "briefings";

export type EmployeeDossierParams = {
  employeeId: string;
  period: ReportPeriod;
  locale: Locale;
  format: "pdf" | "xlsx";
  /** Имена ДРУГИХ людей в документе (вторая сторона передачи, инструктор). */
  showNames: boolean;
  sections: EmployeeSectionId[];
};

/**
 * Права, от которых зависит состав документа. Данные читаются сервисным ключом, то есть
 * в обход RLS, поэтому эти два ограничения — единственные: что человек не видит в
 * карточке сотрудника, того не должно быть и в файле.
 * - `incidents` — штрафы и ДТП (право «ДТП и штрафы», как `canSeeIncidents` карточки);
 *   без него разделов нет ВОВСЕ, а не «0 штрафов»: ноль у водителя с тремя штрафами — ложь;
 * - `sickLeave` — больничные (ст. 9 DSGVO): провайдеру закрыты политикой 038, значит
 *   и сервисным ключом их для него не читаем.
 */
export type EmployeeDossierRights = { incidents: boolean; sickLeave: boolean; personal: boolean };

/** Порядок в документе = порядок здесь. Сводка не раздел: она всегда. */
export const EMPLOYEE_SECTIONS: readonly {
  id: EmployeeSectionId;
  titleKey: string;
  descKey: string;
  internal: boolean;
  personal: boolean;
  /** Раздел показывается и строится только при этом праве. */
  needs?: keyof EmployeeDossierRights;
}[] = [
  { id: "timeline", titleKey: "rptSecTimeline", descKey: "rptSecEmpTimelineDesc", internal: false, personal: true },
  { id: "absences", titleKey: "rptSecEmpAbsences", descKey: "rptSecEmpAbsencesDesc", internal: false, personal: true },
  // Штрафы и ДТП — внутреннее: это оценка поведения человека, и уходить наружу она
  // должна только осознанной галочкой (то же правило, что у ремонтов и топлива машины).
  { id: "fines", titleKey: "incFines", descKey: "rptSecEmpFinesDesc", internal: true, personal: true, needs: "incidents" },
  { id: "accidents", titleKey: "incAccidents", descKey: "rptSecEmpAccidentsDesc", internal: true, personal: true, needs: "incidents" },
  { id: "handovers", titleKey: "rptSecEmpHandovers", descKey: "rptSecEmpHandoversDesc", internal: false, personal: true },
  { id: "documents", titleKey: "documents", descKey: "rptSecEmpDocumentsDesc", internal: false, personal: true },
  { id: "briefings", titleKey: "rptSecEmpBriefings", descKey: "rptSecEmpBriefingsDesc", internal: false, personal: false },
];

/** Разделы, которые человеку с такими правами вообще доступны. */
export function allowedEmployeeSections(rights: EmployeeDossierRights): EmployeeSectionId[] {
  return EMPLOYEE_SECTIONS.filter((s) => !s.needs || rights[s.needs]).map((s) => s.id);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Настоящая календарная дата: 2026-02-31 форму проходит, но такого дня нет. */
function isIsoDate(v: string): boolean {
  const m = ISO.exec(v);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const x = new Date(Date.UTC(y, mo - 1, d));
  return x.getUTCFullYear() === y && x.getUTCMonth() === mo - 1 && x.getUTCDate() === d;
}

export function parseEmployeeDossierParams(
  q: URLSearchParams,
  // Язык человека больше не влияет: досье всегда по-немецки (23.10); параметр оставлен ради вызовов.
  _fallbackLocale: Locale,
  rights: EmployeeDossierRights,
): EmployeeDossierParams | { error: "employee" | "period" | "format" } {
  const employeeId = q.get("employee") ?? "";
  if (!UUID.test(employeeId)) return { error: "employee" };
  const from = q.get("from") || null;
  const to = q.get("to") || null;
  if ((from && !isIsoDate(from)) || (to && !isIsoDate(to)) || (from && to && from > to)) return { error: "period" };
  const fmt = q.get("format") ?? "pdf";
  if (fmt !== "pdf" && fmt !== "xlsx") return { error: "format" };
  // Досье — документ для немецкого рынка (решение владельца 23.10): собирается по-немецки,
  // какой бы язык ни стоял у человека и что бы ни пришло в `locale` адреса. Экран выбора
  // разделов остаётся на языке пользователя — он не часть документа.
  const locale: Locale = REPORT_LOCALE;
  const wanted = new Set((q.get("sections") ?? "").split(",").filter(Boolean));
  // Права режут список ЗДЕСЬ, а не в построителе: раздел без права не должен доехать
  // ни до сборщика (лишний запрос чужих данных), ни до журнала выгрузки.
  const allowed = new Set(allowedEmployeeSections(rights));
  const sections = EMPLOYEE_SECTIONS.map((s) => s.id).filter((id) => wanted.has(id) && allowed.has(id));
  return { employeeId, period: { from, to }, locale, format: fmt, showNames: q.get("names") === "1", sections };
}

// Параметры досье машины из адреса выгрузки (спек § 5.1, § 6.2). Всё, что пришло
// из URL, проверяется здесь: кривое — ошибка, неизвестное — отбрасывается.
import type { Locale } from "@/lib/i18n/messages";
import { REPORT_LOCALE } from "@/lib/report/report-locale";
import type { ReportPeriod } from "@/lib/reports/period";

export type VehicleSectionId =
  | "timeline" | "drivers" | "damage" | "accidents" | "fines" | "odometer" | "repairs" | "service_plan"
  | "fuel" | "documents" | "insurance" | "inspections" | "statuses" | "dfz";
export type AttachmentLevel = "none" | "sketches" | "all";
export type DossierParams = {
  vehicleId: string;
  period: ReportPeriod;
  locale: Locale;
  format: "pdf" | "xlsx";
  attachments: AttachmentLevel;
  showNames: boolean;
  sections: VehicleSectionId[];
};

/**
 * Права, от которых зависит состав досье машины. «Отчёты» открывают досье целиком,
 * но ДТП и штрафы машины — только при праве «ДТП и штрафы» (решение владельца 28.09),
 * как и в карточке машины. Данные читаются сервисным ключом, в обход RLS: это
 * ограничение — единственное. Право считается в локации САМОЙ машины.
 */
export type VehicleDossierRights = { incidents: boolean };

/** Порядок в документе = порядок здесь (спек § 6.2). Сводка не раздел: она всегда. */
export const VEHICLE_SECTIONS: readonly {
  id: VehicleSectionId;
  titleKey: string;
  descKey: string;
  internal: boolean;
  personal: boolean;
  /**
   * Раздел заполняется только при этом праве. Без права раздел НЕ падает ошибкой
   * и не печатает «0»: на экране он недоступен с пояснением, а в файле вместо
   * строк стоит пометка «нет права» (ноль у машины с тремя ДТП был бы ложью).
   */
  needs?: keyof VehicleDossierRights;
}[] = [
  { id: "timeline", titleKey: "rptSecTimeline", descKey: "rptSecTimelineDesc", internal: false, personal: false },
  { id: "drivers", titleKey: "rptSecDrivers", descKey: "rptSecDriversDesc", internal: false, personal: true },
  { id: "damage", titleKey: "rptSecDamage", descKey: "rptSecDamageDesc", internal: false, personal: true },
  // ДТП и штрафы — внутреннее (как ремонты и топливо): суммы и вина уходят наружу
  // только осознанной галочкой. Личное: в строках — водитель.
  { id: "accidents", titleKey: "incAccidents", descKey: "rptSecVehAccidentsDesc", internal: true, personal: true, needs: "incidents" },
  { id: "fines", titleKey: "incFines", descKey: "rptSecVehFinesDesc", internal: true, personal: true, needs: "incidents" },
  { id: "odometer", titleKey: "rptSecOdometer", descKey: "rptSecOdometerDesc", internal: false, personal: false },
  { id: "repairs", titleKey: "rptSecRepairs", descKey: "rptSecRepairsDesc", internal: true, personal: false },
  { id: "service_plan", titleKey: "rptSecServicePlan", descKey: "rptSecServicePlanDesc", internal: false, personal: false },
  { id: "fuel", titleKey: "rptSecFuel", descKey: "rptSecFuelDesc", internal: true, personal: false },
  { id: "documents", titleKey: "rptSecDocuments", descKey: "rptSecDocumentsDesc", internal: false, personal: false },
  { id: "insurance", titleKey: "rptSecInsurance", descKey: "rptSecInsuranceDesc", internal: false, personal: false },
  { id: "inspections", titleKey: "rptSecInspections", descKey: "rptSecInspectionsDesc", internal: false, personal: false },
  { id: "statuses", titleKey: "rptSecStatuses", descKey: "rptSecStatusesDesc", internal: false, personal: false },
  // Digitaler Fahrzeugschein (283): оригинал и Kopie у водителей. Внутреннее — не для покупателя;
  // имена держателей идут через people.name (без галочки — «Водитель N»).
  { id: "dfz", titleKey: "dossierDfzTitle", descKey: "dossierDfzDesc", internal: true, personal: false },
];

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

export function parseDossierParams(
  q: URLSearchParams,
  // Язык человека больше не влияет: досье всегда по-немецки (23.10); параметр оставлен ради вызовов.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  _fallbackLocale: Locale,
): DossierParams | { error: "vehicle" | "period" | "format" | "sections" } {
  const vehicleId = q.get("vehicle") ?? "";
  if (!UUID.test(vehicleId)) return { error: "vehicle" };
  const from = q.get("from") || null;
  const to = q.get("to") || null;
  if ((from && !isIsoDate(from)) || (to && !isIsoDate(to)) || (from && to && from > to)) return { error: "period" };
  const fmt = q.get("format") ?? "pdf";
  if (fmt !== "pdf" && fmt !== "xlsx") return { error: "format" };
  // Досье — документ для немецкого рынка (решение владельца 23.10): собирается по-немецки,
  // какой бы язык ни стоял у человека и что бы ни пришло в `locale` адреса. Экран выбора
  // разделов остаётся на языке пользователя — он не часть документа.
  const locale: Locale = REPORT_LOCALE;
  const att = q.get("attachments");
  // Excel вложений не несёт: уровень сбрасывается, а не остаётся обманчивым.
  const attachments: AttachmentLevel = fmt === "xlsx" ? "none" : att === "sketches" || att === "all" ? att : "none";
  const wanted = new Set((q.get("sections") ?? "").split(",").filter(Boolean));
  const sections = VEHICLE_SECTIONS.map((s) => s.id).filter((id) => wanted.has(id));
  return { vehicleId, period: { from, to }, locale, format: fmt, attachments, showNames: q.get("names") === "1", sections };
}

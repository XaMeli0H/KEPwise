// Параметры досье машины из адреса выгрузки (спек § 5.1, § 6.2). Всё, что пришло
// из URL, проверяется здесь: кривое — ошибка, неизвестное — отбрасывается.
import { LOCALES, type Locale } from "@/lib/i18n/messages";
import type { ReportPeriod } from "@/lib/reports/period";

export type VehicleSectionId =
  | "timeline" | "drivers" | "damage" | "odometer" | "repairs" | "service_plan"
  | "fuel" | "documents" | "insurance" | "inspections" | "statuses";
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

/** Порядок в документе = порядок здесь (спек § 6.2). Сводка не раздел: она всегда. */
export const VEHICLE_SECTIONS: readonly {
  id: VehicleSectionId;
  titleKey: string;
  descKey: string;
  internal: boolean;
  personal: boolean;
}[] = [
  { id: "timeline", titleKey: "rptSecTimeline", descKey: "rptSecTimelineDesc", internal: false, personal: false },
  { id: "drivers", titleKey: "rptSecDrivers", descKey: "rptSecDriversDesc", internal: false, personal: true },
  { id: "damage", titleKey: "rptSecDamage", descKey: "rptSecDamageDesc", internal: false, personal: true },
  { id: "odometer", titleKey: "rptSecOdometer", descKey: "rptSecOdometerDesc", internal: false, personal: false },
  { id: "repairs", titleKey: "rptSecRepairs", descKey: "rptSecRepairsDesc", internal: true, personal: false },
  { id: "service_plan", titleKey: "rptSecServicePlan", descKey: "rptSecServicePlanDesc", internal: false, personal: false },
  { id: "fuel", titleKey: "rptSecFuel", descKey: "rptSecFuelDesc", internal: true, personal: false },
  { id: "documents", titleKey: "rptSecDocuments", descKey: "rptSecDocumentsDesc", internal: false, personal: false },
  { id: "insurance", titleKey: "rptSecInsurance", descKey: "rptSecInsuranceDesc", internal: false, personal: false },
  { id: "inspections", titleKey: "rptSecInspections", descKey: "rptSecInspectionsDesc", internal: false, personal: false },
  { id: "statuses", titleKey: "rptSecStatuses", descKey: "rptSecStatusesDesc", internal: false, personal: false },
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
  fallbackLocale: Locale,
): DossierParams | { error: "vehicle" | "period" | "format" | "sections" } {
  const vehicleId = q.get("vehicle") ?? "";
  if (!UUID.test(vehicleId)) return { error: "vehicle" };
  const from = q.get("from") || null;
  const to = q.get("to") || null;
  if ((from && !isIsoDate(from)) || (to && !isIsoDate(to)) || (from && to && from > to)) return { error: "period" };
  const fmt = q.get("format") ?? "pdf";
  if (fmt !== "pdf" && fmt !== "xlsx") return { error: "format" };
  const loc = q.get("locale");
  const locale = (LOCALES as string[]).includes(loc ?? "") ? (loc as Locale) : fallbackLocale;
  const att = q.get("attachments");
  // Excel вложений не несёт: уровень сбрасывается, а не остаётся обманчивым.
  const attachments: AttachmentLevel = fmt === "xlsx" ? "none" : att === "sketches" || att === "all" ? att : "none";
  const wanted = new Set((q.get("sections") ?? "").split(",").filter(Boolean));
  const sections = VEHICLE_SECTIONS.map((s) => s.id).filter((id) => wanted.has(id));
  return { vehicleId, period: { from, to }, locale, format: fmt, attachments, showNames: q.get("names") === "1", sections };
}

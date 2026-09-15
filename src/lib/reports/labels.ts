// Подписи значений базы — существующие ключи экранов, а не вторые копии.
import { insuranceKindInfo } from "@/lib/insurance/kinds";

export const VEHICLE_STATUS_KEY: Record<string, string> = {
  active: "active",
  at_base: "atBase",
  in_maintenance: "inMaintenance",
  out_of_service: "outOfService",
  reserved: "reserved",
};

export const VEHICLE_DOC_KEY: Record<string, string> = {
  registration: "vdocRegistration",
  accounting_control: "vdocAccounting",
  insurance: "vdocInsurance",
  tuv_hu: "vdocTuvHu",
  leasing: "vdocLeasing",
  warranty: "vdocWarranty",
  maintenance_package: "vdocMaintenancePackage",
  other: "otherDoc",
};

// archive_replacement — существующий ключ replaceReasonArchive (handover-report-html.ts,
// fleet/replace), а не новый: смысл и текст уже есть в шести локалях.
export const HANDOVER_REASON_KEY: Record<string, string> = {
  scheduled: "replaceReasonScheduled",
  accident: "replaceReasonAccident",
  breakdown: "replaceReasonBreakdown",
  reassignment: "replaceReasonReassignment",
  other: "replaceReasonOther",
  archive_replacement: "replaceReasonArchive",
};

export const FAULT_KEY: Record<string, string> = {
  ours: "dmgFaultOurs",
  third_party: "dmgFaultThird",
  unknown: "dmgFaultUnknown",
};

// Фолбэк — labelKey вида "other" в справочнике (optionOther), а не несуществующий
// ключ "other": insuranceKindInfo для незнакомого значения возвращает undefined.
export function insuranceKindKey(kind: string): string {
  return insuranceKindInfo(kind)?.labelKey ?? "optionOther";
}

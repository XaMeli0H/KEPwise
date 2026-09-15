// Единый источник набора модулей для пикеров прав и сводок доступа.
// Лежит в plain-модуле (без "use client"), чтобы серверные компоненты могли
// импортировать константы напрямую (из клиентского модуля RSC получил бы
// только client reference, а не сам объект).

import type { ModuleAccess } from "@/types/database";

// Функциональные модули с реальным UI (порядок как в ответственных).
export const MODULES = [
  "fleet", "inspection", "maintenance", "claims", "hr", "scheduling", "fuel", "compliance", "insurance", "reports",
  // Разделы настроек (145): до 14.09 все они были закрыты одним «админом».
  "team", "responsibilities", "depots", "telematics", "onboarding", "billing", "org",
] as const;

/** Разделы настроек — в пикере идут отдельной группой, после рабочих. */
export const SETTINGS_MODULES = [
  "team", "responsibilities", "depots", "telematics", "onboarding", "billing", "org",
] as const;

/** Модули, у которых есть только «нет / просмотр»: отчёт — чтение (спек досье § 8). */
export const VIEW_ONLY_MODULES: ReadonlySet<string> = new Set(["reports"]);

/**
 * Что право открывает и чем рискуешь. По две-три строки, не инструкция:
 * человек должен за пять секунд понять, что отдаёт.
 *
 * В рисках — ТОЛЬКО необратимое или видное другим. «Может нажать кнопку» — шум,
 * а от шума перестают читать, и тогда подсказка вреднее её отсутствия.
 */
export const MODULE_HELP: Record<string, { opens: string; risk: string }> = {
  fleet: { opens: "helpFleetOpens", risk: "helpFleetRisk" },
  inspection: { opens: "helpInspectionOpens", risk: "helpInspectionRisk" },
  maintenance: { opens: "helpMaintenanceOpens", risk: "helpMaintenanceRisk" },
  claims: { opens: "helpClaimsOpens", risk: "helpClaimsRisk" },
  hr: { opens: "helpHrOpens", risk: "helpHrRisk" },
  scheduling: { opens: "helpSchedulingOpens", risk: "helpSchedulingRisk" },
  fuel: { opens: "helpFuelOpens", risk: "helpFuelRisk" },
  compliance: { opens: "helpComplianceOpens", risk: "helpComplianceRisk" },
  insurance: { opens: "helpInsuranceOpens", risk: "helpInsuranceRisk" },
  reports: { opens: "helpReportsOpens", risk: "helpReportsRisk" },
  team: { opens: "helpTeamOpens", risk: "helpTeamRisk" },
  responsibilities: { opens: "helpRespOpens", risk: "helpRespRisk" },
  depots: { opens: "helpDepotsOpens", risk: "helpDepotsRisk" },
  telematics: { opens: "helpTelemOpens", risk: "helpTelemRisk" },
  onboarding: { opens: "helpOnboardingOpens", risk: "helpOnboardingRisk" },
  billing: { opens: "helpBillingOpens", risk: "helpBillingRisk" },
  org: { opens: "helpOrgOpens", risk: "helpOrgRisk" },
};

// Ярлык модуля: ключ "inspection" в i18n = «Повреждения», а модуль — обход (walkaround).
export const MODULE_LABEL: Record<string, string> = {
  inspection: "walkaround",
  reports: "reportsNav",
  team: "team",
  responsibilities: "responsibilities",
  depots: "depots",
  telematics: "telemTitle",
  onboarding: "onboarding",
  billing: "billingMyTitle",
  org: "settings",
};

// Сводка прав для свёрнутой строки списка участников. Считаем ТОЛЬКО прикладные
// модули из MODULES: admin — не модуль, а ai/ai_usage живут по своим правилам
// (у ai инвертированная семантика: отсутствие ключа = разрешено).
export function summarizeAccess(
  access: ModuleAccess,
  isOwner: boolean,
): { key: string; count: number } {
  if (isOwner) return { key: "ownerFullAccess", count: 0 };
  const count = MODULES.filter((m) => access[m]).length;
  return count === 0
    ? { key: "noModuleAccess", count: 0 }
    : { key: "moduleAccessCount", count };
}

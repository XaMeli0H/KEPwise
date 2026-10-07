// Единый источник набора модулей для пикеров прав и сводок доступа.
// Лежит в plain-модуле (без "use client"), чтобы серверные компоненты могли
// импортировать константы напрямую (из клиентского модуля RSC получил бы
// только client reference, а не сам объект).

import type { ModuleAccess } from "@/types/database";

// Функциональные модули с реальным UI (порядок как в ответственных).
export const MODULES = [
  "fleet", "kepgeo", "inspection", "maintenance", "inventory", "claims", "hr", "worktime", "scheduling", "fuel", "compliance", "marktzugang", "insurance", "incidents", "reports",
  // Разделы настроек (145): до 14.09 все они были закрыты одним «админом».
  "team", "responsibilities", "depots", "telematics", "onboarding", "billing", "org",
] as const;

/** Разделы настроек — в пикере идут отдельной группой, после рабочих. */
export const SETTINGS_MODULES = [
  "team", "responsibilities", "depots", "telematics", "onboarding", "billing", "org",
] as const;

/** Модули, у которых есть только «нет / просмотр»: отчёт — чтение (спек досье § 8). */
export const VIEW_ONLY_MODULES: ReadonlySet<string> = new Set([
  "reports",
  // «KEPgeo» с 183 имеет уровень «изменять»: блокировать/разблокировать,
  // обновить, ссылка клиенту (спек 26.09, § 2.6). Настройки подключения —
  // по-прежнему право «Телематика».
]);

/**
 * Понижает `edit` до `view` для модулей из `VIEW_ONLY_MODULES`.
 *
 * Пикер не даёт выбрать `edit` для такого модуля (см. `ModuleAccessPicker`), но
 * пикер — это подсказка, а не граница: server action зовут и напрямую, с любым
 * телом. Без этой чистки `updateMemberAccess`/`inviteToOrg` записали бы
 * `reports: "edit"`, и `hasModuleAccess`/`canExportReports` сочли бы это тем же,
 * что `"view"` (право «Отчёты» — только чтение по решению спека), но в базе и
 * в сводке для человека лежало бы враньё об уровне доступа.
 */
export function normalizeViewOnly(access: ModuleAccess): ModuleAccess {
  const next: Record<string, unknown> = { ...access };
  for (const key of VIEW_ONLY_MODULES) {
    if (next[key] === "edit") next[key] = "view";
  }
  return next as ModuleAccess;
}

/**
 * Что право открывает и чем рискуешь. По две-три строки, не инструкция:
 * человек должен за пять секунд понять, что отдаёт.
 *
 * В рисках — ТОЛЬКО необратимое или видное другим. «Может нажать кнопку» — шум,
 * а от шума перестают читать, и тогда подсказка вреднее её отсутствия.
 */
export const MODULE_HELP: Record<string, { opens: string; risk: string }> = {
  fleet: { opens: "helpFleetOpens", risk: "helpFleetRisk" },
  kepgeo: { opens: "helpKepgeoOpens", risk: "helpKepgeoRisk" },
  inspection: { opens: "helpInspectionOpens", risk: "helpInspectionRisk" },
  maintenance: { opens: "helpMaintenanceOpens", risk: "helpMaintenanceRisk" },
  inventory: { opens: "helpInventoryOpens", risk: "helpInventoryRisk" },
  claims: { opens: "helpClaimsOpens", risk: "helpClaimsRisk" },
  hr: { opens: "helpHrOpens", risk: "helpHrRisk" },
  worktime: { opens: "helpWorktimeOpens", risk: "helpWorktimeRisk" },
  scheduling: { opens: "helpSchedulingOpens", risk: "helpSchedulingRisk" },
  fuel: { opens: "helpFuelOpens", risk: "helpFuelRisk" },
  compliance: { opens: "helpComplianceOpens", risk: "helpComplianceRisk" },
  marktzugang: { opens: "helpMarktzugangOpens", risk: "helpMarktzugangRisk" },
  insurance: { opens: "helpInsuranceOpens", risk: "helpInsuranceRisk" },
  incidents: { opens: "helpIncidentsOpens", risk: "helpIncidentsRisk" },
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
  kepgeo: "kepgeoNav",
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

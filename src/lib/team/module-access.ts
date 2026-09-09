// Единый источник набора модулей для пикеров прав и сводок доступа.
// Лежит в plain-модуле (без "use client"), чтобы серверные компоненты могли
// импортировать константы напрямую (из клиентского модуля RSC получил бы
// только client reference, а не сам объект).

import type { ModuleAccess } from "@/types/database";

// Функциональные модули с реальным UI (порядок как в ответственных).
export const MODULES = ["fleet", "inspection", "maintenance", "claims", "hr", "scheduling", "fuel", "compliance", "insurance"] as const;

// Ярлык модуля: ключ "inspection" в i18n = «Повреждения», а модуль — обход (walkaround).
export const MODULE_LABEL: Record<string, string> = { inspection: "walkaround" };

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

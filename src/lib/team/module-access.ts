// Единый источник набора модулей для пикеров прав и сводок доступа.
// Лежит в plain-модуле (без "use client"), чтобы серверные компоненты могли
// импортировать константы напрямую (из клиентского модуля RSC получил бы
// только client reference, а не сам объект).

// Функциональные модули с реальным UI (порядок как в ответственных).
export const MODULES = ["fleet", "inspection", "maintenance", "claims", "hr", "scheduling", "fuel", "compliance"] as const;

// Ярлык модуля: ключ "inspection" в i18n = «Повреждения», а модуль — обход (walkaround).
export const MODULE_LABEL: Record<string, string> = { inspection: "walkaround" };

// src/lib/export/list-access.ts — по какому праву выдаётся PDF-список раздела.
//
// Раздел «Сотрудники» открывают и «Персонал», и «Автопарк»: пункт «Список в PDF»
// в его «⋯» видят оба, значит и маршрут обязан пускать обоих (/qa 02.10 —
// водитель автопарка видел пункт и получал «Нет права на эту выгрузку»).
import type { SessionContext } from "@/types/database";
import { hasModuleAccess, isAdmin } from "@/lib/auth/session";

/** Первое право раздела, которое у человека есть; нет ни одного — первое (решат «Отчёты»). */
export function listModuleFor(session: SessionContext, modules: string[]): string {
  return modules.find((m) => isAdmin(session) || hasModuleAccess(session, m)) ?? modules[0];
}

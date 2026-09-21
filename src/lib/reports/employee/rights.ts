// Права, от которых зависит состав досье сотрудника. Ровно то же правило, что на
// карточке сотрудника (`canSeeIncidents`, `canSeeSickLeave` в employees/[id]/page.tsx):
// чего человек не видит на экране, того не должно быть и в файле.
//
// Право «Отчёты» (canExportReports) открывает досье как таковое — это гард маршрута.
// Здесь решается только СОСТАВ документа.
//
// Две функции, и это не дубль:
//   • `employeeDossierRights(session)` — по АКТИВНОЙ локации; на неё опирается экран
//     подготовки досье (какие разделы вообще предложить отметить);
//   • `dossierRightsOfMembership(...)` — по локации САМОГО СОТРУДНИКА; по ней решает
//     выгрузка, потому что человек может работать в другом депо той же компании.
import { hasModuleAccess, isAdmin } from "@/lib/auth/session";
import type { SessionContext } from "@/types/database";
import type { EmployeeDossierRights } from "./params";

/** Членство человека в ОДНОЙ локации — ровно то, что нужно для состава досье. */
export type DossierMembership = {
  is_owner: boolean;
  is_active: boolean;
  module_access: Record<string, unknown> | null;
};

/**
 * Состав досье по членству в КОНКРЕТНОЙ локации.
 *
 * Зачем отдельно от `employeeDossierRights`: досье читает человека там, где он
 * работает, а права у запрашивающего в каждой локации СВОИ. Бухгалтер с полным
 * `hr` в Берлине и одними «Отчётами» в Гамбурге до 20.09 выгружал гамбургского
 * водителя с берлинскими правами — потому что состав считался по активной
 * локации, а не по локации человека. Данные читаются сервисным ключом, RLS их не
 * поправит: здесь единственная граница.
 *
 * Провайдер (`isPlatformAdmin`) — как и на экране: видит всё, кроме больничных
 * (ст. 9 DSGVO, им его закрывает и политика 038).
 */
export function dossierRightsOfMembership(
  membership: DossierMembership | null,
  opts: { isPlatformAdmin: boolean },
): EmployeeDossierRights {
  if (opts.isPlatformAdmin) return { incidents: true, sickLeave: false, personal: true };
  // Нет членства или оно выключено — прав нет никаких. Fail-closed: «не нашли
  // строку» здесь значит «не открываем», а не «наверное, можно».
  if (!membership || !membership.is_active) {
    return { incidents: false, sickLeave: false, personal: false };
  }
  const access = membership.module_access ?? {};
  const admin = membership.is_owner || access.admin === "edit";
  const has = (module: string) => {
    if (admin) return true;
    const level = access[module];
    return level === "view" || level === "edit";
  };
  return {
    incidents: has("incidents"),
    sickLeave: has("hr") || has("scheduling") || has("fleet"),
    personal: has("hr") || has("fleet") || has("scheduling") || has("compliance"),
  };
}

export function employeeDossierRights(session: SessionContext): EmployeeDossierRights {
  return {
    // Штрафы и ДТП человека видит только право «ДТП и штрафы»: кадровик с полным
    // `hr`, но без него, строк не читает и на экране.
    incidents: isAdmin(session) || hasModuleAccess(session, "incidents"),
    // Больничные: политика `sick leaves select` (116) открывает их hr, scheduling
    // или fleet и закрывает провайдеру (038). Сервисный ключ RLS обходит, поэтому
    // правило повторено здесь целиком — бухгалтер с одним «Отчёты» на экране
    // больничных не видит, и в файле их быть не должно (ст. 9 DSGVO).
    sickLeave:
      !session.isPlatformAdmin &&
      (isAdmin(session) ||
        hasModuleAccess(session, "hr") ||
        hasModuleAccess(session, "scheduling") ||
        hasModuleAccess(session, "fleet")),
    // Само личное дело (строка сотрудника, документы) — по политике `employees
    // select`: fleet, hr, scheduling или compliance. «Отчёты» без единого из них
    // открывают досье машины (решение 15.09), но не папку человека.
    personal:
      isAdmin(session) ||
      hasModuleAccess(session, "hr") ||
      hasModuleAccess(session, "fleet") ||
      hasModuleAccess(session, "scheduling") ||
      hasModuleAccess(session, "compliance"),
  };
}

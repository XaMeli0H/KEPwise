// src/lib/auth/home.ts — куда сажать человека, если он попал не в свой раздел.
//
// Раньше все «нет права → redirect("/fleet")», а /fleet без права на автопарк
// отправлял на /login, а /login вошедшего — снова на /fleet. Пока у всех был
// автопарк, петля не замыкалась; с миграцией 115 появились роли «только
// топливо» и «только мастерская» — и они входили в бесконечную перезагрузку.
//
// Без I/O: порядок — что человек, скорее всего, пришёл делать.
import { hasModuleAccess } from "@/lib/auth/session";
import { cabinetHref } from "@/lib/auth/admin-host";
import { FUEL_HOME } from "@/lib/layout/desktop";
import type { SessionContext } from "@/types/database";

// «Сотрудники» первыми (решение владельца №261, 30.11): день начинают с людей.
const HOMES: [module: string, path: string][] = [
  ["hr", "/employees"],
  ["fleet", "/fleet"],
  ["kepgeo", "/kepgeo"],
  ["fuel", FUEL_HOME],
  ["maintenance", "/workshop"],
  ["scheduling", "/scheduling"],
  ["claims", "/complaints"],
  ["inspection", "/inspection"],
  ["insurance", "/insurance"],
  ["incidents", "/incidents"],
  ["marktzugang", "/marktzugang"],
  ["inventory", "/inventory"],
  ["worktime", "/worktime"],
  ["compliance", "/compliance-management"],
];

/** Домашняя страница по правам; `/tools` открыт всем членам организации. */
export function homePathFor(has: (module: string) => boolean): string {
  return HOMES.find(([module]) => has(module))?.[1] ?? "/tools";
}

/**
 * `host` — хост запроса (`requestHost(await headers())`), если вызывающему он
 * известен: платформенный без компании на клиентском хосте едет в кабинет на
 * админском (абсолютный URL, redirect его умеет), а не в 404. Без хоста — как
 * раньше, `/platform` (на клиентском хосте это страница со ссылкой в кабинет).
 */
export function homePath(session: SessionContext, host?: string | null): string {
  if (!session.organization) {
    if (!session.isPlatformAdmin) return "/login";
    return host === undefined ? "/platform" : cabinetHref(host);
  }
  return homePathFor((module) => hasModuleAccess(session, module));
}

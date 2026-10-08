import "server-only";

import { cache } from "react";
import { ActionError } from "@/lib/actions/action-error";
import { isAllScope, scopeOrgIds } from "@/lib/auth/scope";
import { awayPeriods } from "@/lib/fleet/driver-away";
import { loadAwayRows } from "@/lib/fleet/driver-away-server";
import { fleetListRight, loadFleetRoster } from "@/lib/fleet/fleet-view";
import { holidaysBetween, holidaysByOrg, resolveFederalState } from "@/lib/scheduling/holidays";
import type { SessionContext } from "@/types/database";
import { dailyFreeVehicles, type FreeVehicleDay } from "./free-vehicles";

/** Окно графика «Свободные машины по дням»: сегодня и ещё 13 дней. */
const WINDOW_DAYS = 14;

/**
 * «Свободные машины по дням» (05.10). Новых запросов к базе нет: машины и стадии —
 * из списка парка, отпуска и больничные — та же выборка, по которой список считает
 * «Свободны сегодня» (`loadAwayRows`, cache). Поэтому «сейчас N» графика сходится со
 * списком по построению; единственное расхождение по определению — машина «Сервис»
 * без водителя на линии (в графике есть, в списке у неё плитка «Сервис»).
 *
 * Отпуска и больничные читаются так же, как для подписи машины: сервисным ключом после
 * гарда (у провайдера — его клиентом, больничные база ему не отдаёт). Наружу уходит
 * только «в отпуске» / «отсутствует» по дням и по машинам — без имён и без причины.
 * Ошибка чтения роняет блок, а не рисует нули: пустой слой читался бы как «все на линии».
 *
 * «Все локации» (07.10): машины и отпуска — уже по всем депо (список парка и
 * `loadAwayRows` берут их из scopeOrgIds), а праздники — по земле депо каждой машины
 * (своя у депо, иначе компании): у одной фирмы депо бывают в разных землях.
 */
export const loadFreeVehiclesDaily = cache(async (session: SessionContext): Promise<FreeVehicleDay[]> => {
  const organization = session.organization;
  if (!organization) throw new Error("free_vehicles_without_organization");
  // Второй слой: загрузчик не полагается на гард страницы.
  if (!fleetListRight(session)) throw new ActionError("Forbidden");
  const roster = await loadFleetRoster(session);
  const away = await loadAwayRows(session, roster.today);
  if (away.error) throw new Error(`free_vehicles_away_failed: ${away.error}`);

  // Неделя и праздники — как у графика отсутствий (одна настройка на компанию).
  const week = session.company?.vacation_week ?? organization.vacation_week;
  const year = Number(roster.today.slice(0, 4));
  // Окно может перейти через Новый год.
  if (isAllScope(session)) {
    const byOrg = holidaysByOrg(scopeOrgIds(session, "fleet"), session.depots, session.company, year, year + 1);
    return dailyFreeVehicles(roster.stages, awayPeriods(away.leaves, away.sick), roster.today, {
      days: WINDOW_DAYS,
      week,
      holidays: new Map(),
      holidaysByOrg: byOrg,
    });
  }
  const state = resolveFederalState(organization, session.company);
  const holidays = holidaysBetween(year, year + 1, state);
  return dailyFreeVehicles(roster.stages, awayPeriods(away.leaves, away.sick), roster.today, { days: WINDOW_DAYS, week, holidays });
});

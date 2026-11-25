// Строки дашборда парка из уже прочитанных данных списка (ПК 05.10, задача 7):
// «Свободны сегодня» и ТО по пробегу. Чистые функции — без запросов, чтобы
// проверить правила отдельно от загрузчика.
import { hasServiceBase } from "@/lib/maintenance/calc";
import type { VehicleStage, VehicleStageFilter } from "./stage";

export type FreeRow = { id: string; plate: string; reason: string };

/**
 * Свободные машины: стадия «free» (стоит без водителя или за отсутствующим).
 * Причина — подпись отсутствия водителя, иначе «без водителя».
 */
export function freeToday(
  rows: { id: string; plate: string; stage: VehicleStageFilter; awayText: string | null }[],
  noDriverText: string,
): FreeRow[] {
  return rows.filter((r) => r.stage === "free").map((r) => ({ id: r.id, plate: r.plate, reason: r.awayText ?? noDriverText }));
}

/**
 * ТО по пробегу: только машины с внесённой базой (`hasServiceBase`) — у импорта
 * без первого ТО база считает огромный минус и горела бы просрочкой (23.09).
 *
 * Кто попадает в группу:
 * - машина в сервисной стадии (`service_soon` / `service_overdue` — шесть стадий, не
 *   плитка: плитки «Сервис» с 20.10 нет);
 * - машина на ремонте или сломанная, у которой ТО ПРОСРОЧЕНО (`serviceOverdue` —
 *   красный сигнал базы). Решение владельца №31 от 25.11.2026: такая машина стоит
 *   вверху списка с красной пометкой, и блок на том же экране не должен про неё
 *   молчать. «Скоро ТО» у машины в ремонте в группу по-прежнему не идёт: пока ремонт
 *   не закрыт, это не дело. Напоминания (колокольчик, письма) о такой машине молчат
 *   как раньше — `SERVICE_QUIET_STATUSES` в `reminders/query.ts`.
 */
export function serviceRows(
  vehicles: {
    id: string;
    plate: string;
    last_service_odometer: number | null;
    stage: VehicleStage;
    /** ТО просрочено по данным базы (`isServiceOverdue`) — нужно только для машин в ремонте и сломанных. */
    serviceOverdue?: boolean;
  }[],
  kmUntilService: Map<string, number>,
): { id: string; plate: string; kmLeft: number }[] {
  const out: { id: string; plate: string; kmLeft: number }[] = [];
  for (const v of vehicles) {
    const km = kmUntilService.get(v.id);
    const inServiceStage = v.stage === "service_soon" || v.stage === "service_overdue";
    const overdueInRepair = (v.stage === "in_repair" || v.stage === "broken") && v.serviceOverdue === true;
    if ((!inServiceStage && !overdueInRepair) || km === undefined || !hasServiceBase(v.last_service_odometer)) continue;
    out.push({ id: v.id, plate: v.plate, kmLeft: km });
  }
  return out;
}

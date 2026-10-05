// Строки дашборда парка из уже прочитанных данных списка (ПК 05.10, задача 7):
// «Свободны сегодня» и ТО по пробегу. Чистые функции — без запросов, чтобы
// проверить правила отдельно от загрузчика.
import { hasServiceBase } from "@/lib/maintenance/calc";
import type { VehicleStageFilter } from "./stage";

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
 * без первого ТО база считает огромный минус и горела бы просрочкой (23.09) — и
 * только со стадией «service» (та же, что плитка «Сервис» и ссылка заголовка
 * /fleet?stage=service): машина на ремонте или сломанная в группу не попадает,
 * иначе число в карточке не сойдётся со списком по ссылке.
 */
export function serviceRows(
  vehicles: { id: string; plate: string; last_service_odometer: number | null; stage: VehicleStageFilter }[],
  kmUntilService: Map<string, number>,
): { id: string; plate: string; kmLeft: number }[] {
  const out: { id: string; plate: string; kmLeft: number }[] = [];
  for (const v of vehicles) {
    const km = kmUntilService.get(v.id);
    if (v.stage !== "service" || km === undefined || !hasServiceBase(v.last_service_odometer)) continue;
    out.push({ id: v.id, plate: v.plate, kmLeft: km });
  }
  return out;
}

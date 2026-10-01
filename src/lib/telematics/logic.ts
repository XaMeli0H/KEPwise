// Чистая логика синка пробегов: что из показаний провайдера действительно
// пишем в историю. Без I/O — колокейт-тесты в logic.test.ts.

export interface OdometerUpdate {
  vehicleId: string;
  odometer: number;
}

// Показание с «не той» машины (перепутан маппинг) выдаёт скачок в десятки
// тысяч км — такое не пишем, лучше молча пропустить и оставить ручной пробег.
export const MAX_FORWARD_JUMP_KM = 100_000;

/**
 * Пробеги к записи: только вперёд (одометр не убывает), только осмысленные
 * значения, без гигантских скачков. Машины без маппинга или без показания
 * просто пропускаются.
 */
export function computeOdometerUpdates(
  vehicles: { id: string; currentOdometer: number }[],
  mapping: { vehicleId: string; externalId: string }[],
  readings: Map<string, number>,
): OdometerUpdate[] {
  const extByVehicle = new Map(mapping.map((m) => [m.vehicleId, m.externalId]));
  const updates: OdometerUpdate[] = [];
  for (const v of vehicles) {
    const extId = extByVehicle.get(v.id);
    if (!extId) continue;
    const raw = readings.get(extId);
    if (raw === undefined || !Number.isFinite(raw)) continue;
    const km = Math.round(raw);
    if (km <= 0) continue;
    if (km <= v.currentOdometer) continue; // назад не ездим
    if (v.currentOdometer > 0 && km - v.currentOdometer > MAX_FORWARD_JUMP_KM) continue;
    updates.push({ vehicleId: v.id, odometer: km });
  }
  return updates;
}

/**
 * Почему ручной синк не забрал слот (0 строк у условного UPDATE, аудит 27.09).
 * Отметка прошлого запуска свежее кулдауна — честный «слишком часто»; старая
 * или пустая — UPDATE отказала политика (RLS молчит нулём строк), и человеку
 * нельзя говорить «подожди».
 */
export function manualClaimRefusal(lastManualAt: string | null, nowMs: number, cooldownMs: number): "telemRateLimit" | "forbidden" {
  const last = lastManualAt ? Date.parse(lastManualAt) : Number.NaN;
  return Number.isFinite(last) && nowMs - last < cooldownMs ? "telemRateLimit" : "forbidden";
}

/**
 * Больше за сутки по щитку не проезжают (порог владельца 26.09): рост сверх
 * этого — чужая машина или сбой шины, в журнал не пишем.
 */
export const MAX_CAN_KM_PER_DAY = 1_500;

/** Щиток CAN одной машины из последней точки KEPgeo. */
export interface CanOdometerReading {
  vehicleId: string;
  odometerKm: number;
}

/** Последняя точка телематики в журнале машины. */
export interface LastTelematicsPoint {
  odometer: number;
  recordedAt: string;
  /** День записи (YYYY-MM-DD) в часовом поясе фирмы. */
  day: string;
}

/**
 * Какие показания щитка писать в журнал пробега (фикс 29.09).
 *
 * До этого пробег KEPgeo брался раз в сутки из последней записи трекера — а
 * ночью в ней щитка нет (CAN лишь в каждой третьей записи), и в журнал не
 * попадало ничего. Теперь пишем из синка карты, где щиток бывает днём.
 * Правила:
 *  - только вперёд: не выше — не пишем (опечатку вверх правят руками, 157);
 *  - одна точка телематики на машину в сутки по часовому поясу фирмы —
 *    первое показание дня, то есть пробег на конец прошлого дня;
 *  - от прошлой точки телематики не больше 1500 км на каждые сутки между
 *    ними; первая точка машины — любой рост в пределах MAX_FORWARD_JUMP_KM
 *    (решение владельца 27.09: первая сверка любой величины).
 */
export function canOdometerUpdates(
  readings: CanOdometerReading[],
  currentOdometer: ReadonlyMap<string, number>,
  lastPoint: ReadonlyMap<string, LastTelematicsPoint>,
  today: string,
  nowMs: number,
): OdometerUpdate[] {
  const out: OdometerUpdate[] = [];
  const seen = new Set<string>();
  for (const r of readings) {
    if (seen.has(r.vehicleId)) continue;
    if (!Number.isFinite(r.odometerKm)) continue;
    const km = Math.round(r.odometerKm);
    if (km <= 0) continue;
    const current = currentOdometer.get(r.vehicleId);
    if (current === undefined) continue; // машина в архиве или чужая
    if (km <= current) continue;
    const last = lastPoint.get(r.vehicleId);
    if (last) {
      if (last.day === today) continue;
      const days = Math.max(1, Math.ceil((nowMs - Date.parse(last.recordedAt)) / 86_400_000));
      if (km - last.odometer > MAX_CAN_KM_PER_DAY * days) continue;
    } else if (current > 0 && km - current > MAX_FORWARD_JUMP_KM) {
      continue;
    }
    seen.add(r.vehicleId);
    out.push({ vehicleId: r.vehicleId, odometer: km });
  }
  return out;
}

/**
 * Сводка сшивки для настроек (01.10): ручного сопоставления больше нет —
 * машина находит трекер по госномеру, как на карте. Источник — строки
 * `vehicle_positions`, которые крон уже сшил (`assignVehicles`), поэтому
 * экран не может разойтись с картой и ночным пробегом.
 *
 *  - `matched` — машины парка, у которых есть точка;
 *  - `noTracker` — машины без точки: трекера нет или номер в KEPgeo иной;
 *  - `unknownTrackers` — трекеры, чей номер не нашёлся в парке. Номер
 *    архивной машины сюда не попадает: «проверь номер» было бы ложным следом;
 *  - `duplicateTrackers` — второй трекер на номер, который в парке есть:
 *    машине достаётся самый свежий, остальные молча не считаются.
 */
export interface FleetMatchSummary {
  matched: number;
  noTracker: { id: string; label: string }[];
  unknownTrackers: { externalId: string; plate: string }[];
  duplicateTrackers: { externalId: string; plate: string }[];
}

export function fleetMatchSummary(
  vehicles: { id: string; label: string; plateKey: string; archived: boolean }[],
  positions: { externalId: string; plate: string; plateKey: string; vehicleId: string | null }[],
): FleetMatchSummary {
  const withPoint = new Set(positions.map((p) => p.vehicleId).filter(Boolean));
  const archivedPlates = new Set(vehicles.filter((v) => v.archived && v.plateKey).map((v) => v.plateKey));
  const active = vehicles.filter((v) => !v.archived);
  const fleetPlates = new Set(active.map((v) => v.plateKey).filter(Boolean));
  const loose = positions
    .filter((p) => !p.vehicleId && !archivedPlates.has(p.plateKey))
    .sort((a, b) => a.plate.localeCompare(b.plate));
  const pick = (list: typeof loose) => list.map(({ externalId, plate }) => ({ externalId, plate }));
  return {
    matched: active.filter((v) => withPoint.has(v.id)).length,
    noTracker: active.filter((v) => !withPoint.has(v.id)).map(({ id, label }) => ({ id, label })),
    unknownTrackers: pick(loose.filter((p) => !fleetPlates.has(p.plateKey))),
    duplicateTrackers: pick(loose.filter((p) => fleetPlates.has(p.plateKey))),
  };
}

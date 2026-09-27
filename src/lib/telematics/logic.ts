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

/** Метры → километры, если провайдер отдаёт метры (Geotab). */
export function metersToKm(value: number): number {
  return value / 1000;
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

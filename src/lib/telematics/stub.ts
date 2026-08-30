// Стаб-провайдер: детерминированные «живые» пробеги без внешнего API.
// Нужен, чтобы обкатать весь конвейер (настройки → маппинг → крон → карточка
// машины) до получения реальных ключей Reveal/Geotab. Пробег каждого юнита
// растёт ~3 км/час (≈72 км/сутки), база зависит от id юнита — значения
// стабильны между вызовами и растут день ото дня.

import type { TelematicsDriver, TelematicsVehicle } from "./types";

const UNIT_COUNT = 12;

function hash(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  // Скрэмбл (золотое сечение): соседние id (…-01, …-02) дают далёкие базы,
  // иначе у всех демо-машин почти одинаковый пробег.
  return Math.abs(Math.imul(h, 2654435761));
}

// Часы от начала 2026 — чтобы базовые пробеги выглядели правдоподобно.
const EPOCH_2026 = Date.UTC(2026, 0, 1);

export function stubOdometer(externalId: string, now = Date.now()): number {
  // База выше сидовых пробегов (81–122 тыс.), чтобы первый же синк на
  // пилотных данных дал видимые обновления в карточках машин.
  const base = 90_000 + (hash(externalId) % 60_000);
  const hours = Math.max(0, Math.floor((now - EPOCH_2026) / 3_600_000));
  return base + hours * 3;
}

export function createStubDriver(): TelematicsDriver {
  const vehicles: TelematicsVehicle[] = Array.from({ length: UNIT_COUNT }, (_, i) => {
    const n = String(i + 1).padStart(2, "0");
    return { externalId: `STUB-${n}`, name: `Demo Unit ${n}`, plate: `MZ-KW ${100 + i}` };
  });

  return {
    async listVehicles() {
      return vehicles;
    },
    async getOdometers(externalIds) {
      const out = new Map<string, number>();
      for (const id of externalIds) out.set(id, stubOdometer(id));
      return out;
    },
  };
}

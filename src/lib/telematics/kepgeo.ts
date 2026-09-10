// Драйвер KEPgeo — собственная телематика на Traccar с трекерами Teltonika.
//
// Отличие от Reveal и Geotab: KEPgeo отдаёт не сырой ответ телематики, а
// собственный контракт, где **единица стоит в имени поля**: odometerMeters,
// speedKmh, fuelLiters. Это не украшение — это устранение целого класса
// ошибок, каждая из которых проходит молча.
//
// Прежняя версия драйвера разбирала ответ Traccar сама и ошибалась дважды:
//
//   * читала `odometer`, считая его показанием приборов. На живом сервере это
//     пробег с установки трекера: 2 840 км там, где на приборах 187 075.
//     Число правдоподобное — подмену никто бы не заметил.
//   * искала литры в `fuelLiters`, а Traccar такого поля не заводит вовсе:
//     литры лежат в `fuel`. Топливо не пришло бы никогда.
//
// Оба разошедшихся места теперь на стороне KEPgeo, в одном модуле, и
// проверены живым прогоном. Здесь остаётся только чтение готовых чисел.
//
// Авторизация: служебный ключ в заголовке `Authorization: Bearer`. Ключ
// выдаётся на фирму, не привязан к человеку и не протухает: логин и пароль
// живого сотрудника этой системе больше не нужны.
import { odometerKm } from "./readings";
import type {
  TelematicsConfig,
  TelematicsCredentials,
  TelematicsDriver,
  TelematicsReading,
  TelematicsVehicle,
} from "./types";

/** Машина в контракте KEPgeo. Чего нет — того нет: поля просто отсутствуют. */
interface KepgeoVehicle {
  /** Постоянный номер машины в KEPgeo, переживающий замену трекера. */
  id?: string;
  plate?: string;
  name?: string;
  trackerId?: string;
  trackerModel?: string;
  /** Читается ли топливо у этой машины: у неверной модели устройства — нет. */
  canReadFuel?: boolean;
  tankLiters?: number;
  tankLitersDerived?: boolean;
}

/** Машина, которая в связь не идёт, и почему. */
interface KepgeoProblem {
  name?: string;
  trackerId?: string;
  reason?: string;
}

interface KepgeoReading {
  vehicleId?: string;
  fixTime?: string;
  odometerMeters?: number;
  odometerSource?: "dashboard" | "traccar";
  speedKmh?: number;
  ignition?: boolean;
  moving?: boolean;
  fuelPercent?: number;
  fuelLiters?: number;
  totalFuelUsedLiters?: number;
}

/** Число или ничего. Ноль — это ноль, а не «нет данных». */
function num(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

export function createKepgeoDriver(
  config: TelematicsConfig,
  creds: TelematicsCredentials,
): TelematicsDriver {
  const base = (config.baseUrl || "").replace(/\/+$/, "");
  const key = creds.apiKey?.trim();

  async function get<T>(path: string): Promise<T> {
    if (!base) throw new Error("KEPgeo: keine Adresse");
    // Проверяется до запроса: без ключа ходить некуда, и пустой заголовок
    // выглядел бы у той стороны как попытка подбора.
    if (!key) throw new Error("KEPgeo: kein Schlüssel");
    const res = await fetch(`${base}${path}`, {
      headers: { authorization: `Bearer ${key}`, accept: "application/json" },
    });
    if (!res.ok) {
      // 429 отличается от 401 намеренно: «слишком часто» лечится паузой, а не
      // перевыпуском ключа. Смешать их значило бы менять ключ на ровном месте.
      if (res.status === 429) throw new Error("KEPgeo: zu viele Anfragen");
      if (res.status === 401) throw new Error("KEPgeo: Schlüssel ungültig");
      throw new Error(`KEPgeo: ${path} ${res.status}`);
    }
    return (await res.json()) as T;
  }

  async function listVehicles(): Promise<TelematicsVehicle[]> {
    const тело = await get<{ vehicles?: KepgeoVehicle[]; problems?: KepgeoProblem[] }>(
      "/v1/vehicles",
    );
    // Машины, которые в связь не идут, KEPgeo называет отдельно — с причиной.
    // Молчаливое исчезновение машины из списка хуже любой ошибки: человек
    // ищет её месяцами и не находит, куда смотреть.
    for (const беда of тело.problems ?? []) {
      console.warn(
        `KEPgeo: машина «${беда.name ?? беда.trackerId}» не участвует в связи (${беда.reason})`,
      );
    }
    return (тело.vehicles ?? [])
      .map((v) => ({
        // Постоянный номер машины, а не номер трекера: сгоревший трекер
        // меняют, и по номеру железа история пробега оборвалась бы.
        externalId: String(v.id ?? ""),
        name: v.name ?? "",
        plate: v.plate ?? v.name ?? "",
      }))
      .filter((v) => v.externalId);
  }

  async function readings(externalIds: string[]): Promise<Map<string, TelematicsReading>> {
    const out = new Map<string, TelematicsReading>();
    if (externalIds.length === 0) return out;
    // Спрашиваем поимённо: на трёхстах машинах отдавать всё разом — лишний
    // трафик каждые несколько минут.
    const запрос = externalIds
      .map((id) => `vehicle=${encodeURIComponent(id)}`)
      .join("&");
    const тело = await get<{ readings?: KepgeoReading[] }>(`/v1/readings?${запрос}`);

    for (const r of тело.readings ?? []) {
      if (!r.vehicleId) continue;
      const reading: TelematicsReading = {
        // Метры — и это сказано в имени поля, а не в документации.
        odometerRaw: num(r.odometerMeters),
        odometerUnit: "m",
        fuelPercent: num(r.fuelPercent),
        fuelLiters: num(r.fuelLiters),
        totalFuelUsedLiters: num(r.totalFuelUsedLiters),
        // Уже километры в час: KEPgeo перевёл их у себя. Второй перевод
        // сделал бы из пятидесяти километров девяносто три.
        speedKmh: num(r.speedKmh),
        moving: typeof r.moving === "boolean" ? r.moving : undefined,
        at: r.fixTime ?? null,
      };
      reading.odometerKm = odometerKm(reading) ?? undefined;
      out.set(r.vehicleId, reading);
    }
    return out;
  }

  return {
    listVehicles,
    getReadings: readings,
    async getOdometers(externalIds) {
      const out = new Map<string, number>();
      for (const [id, r] of await readings(externalIds)) {
        if (r.odometerKm != null) out.set(id, r.odometerKm);
      }
      return out;
    },
  };
}

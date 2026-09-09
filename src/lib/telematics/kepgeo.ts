// Драйвер KEPgeo — собственная телематика на Traccar с трекерами Teltonika.
//
// Отличие от Reveal и Geotab: KEPgeo отдаёт не только пробег, но и уровень
// топлива. По шине CAN через ECAN02 приходят и проценты, и литры — литры
// точнее и сразу сравнимы с заправочным чеком, поэтому берём их, когда есть.
//
// Авторизация: POST /api/login (логин и пароль) → сессионная кука, дальше
// GET /api/devices и GET /api/positions. Живого прогона с трекерами ещё не
// было — железо в пути; расхождения формата всплывут в last_sync_message, как
// и у Reveal.
import { odometerKm } from "./readings";
import type {
  TelematicsConfig,
  TelematicsCredentials,
  TelematicsDriver,
  TelematicsReading,
  TelematicsVehicle,
} from "./types";

interface KepgeoDevice {
  id?: number | string;
  uniqueId?: string;
  name?: string;
  attributes?: Record<string, unknown>;
}

interface KepgeoPosition {
  deviceId?: number | string;
  speed?: number;
  deviceTime?: string;
  fixTime?: string;
  serverTime?: string;
  attributes?: Record<string, unknown>;
}

/** Число из атрибутов Traccar: приходит и числом, и строкой. */
function num(value: unknown): number | undefined {
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (typeof value === "string" && value.trim()) {
    const n = Number(value);
    return Number.isFinite(n) ? n : undefined;
  }
  return undefined;
}

export function createKepgeoDriver(
  config: TelematicsConfig,
  creds: TelematicsCredentials,
): TelematicsDriver {
  const base = (config.baseUrl || "").replace(/\/+$/, "");
  const { username, password } = creds;
  let cookie: string | null = null;

  async function login(): Promise<string> {
    if (cookie) return cookie;
    if (!base) throw new Error("KEPgeo: keine Adresse");
    if (!username || !password) throw new Error("KEPgeo: kein Benutzer/Passwort");
    const res = await fetch(`${base}/api/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: username, password }),
    });
    if (!res.ok) throw new Error(`KEPgeo: Login ${res.status}`);
    // Сессия живёт в куке; заголовок отдаёт её одной строкой.
    const set = res.headers.get("set-cookie");
    if (!set) throw new Error("KEPgeo: keine Sitzung");
    cookie = set.split(";")[0];
    return cookie;
  }

  async function get<T>(path: string): Promise<T> {
    const res = await fetch(`${base}${path}`, {
      headers: { cookie: await login(), accept: "application/json" },
    });
    if (!res.ok) throw new Error(`KEPgeo: ${path} ${res.status}`);
    return (await res.json()) as T;
  }

  async function listVehicles(): Promise<TelematicsVehicle[]> {
    const devices = await get<KepgeoDevice[]>("/api/devices");
    return (devices ?? []).map((d) => ({
      // uniqueId — заводской номер трекера, он же ключ связи с машиной.
      externalId: String(d.uniqueId ?? d.id ?? ""),
      name: d.name ?? "",
      // Госномер в Traccar кладут в атрибут; если его нет — берём имя.
      plate: String(d.attributes?.plate ?? d.attributes?.licensePlate ?? d.name ?? ""),
    })).filter((v) => v.externalId);
  }

  /** Свежие точки по всем устройствам, разложенные по внешнему id. */
  async function readings(externalIds: string[]): Promise<Map<string, TelematicsReading>> {
    const wanted = new Set(externalIds);
    const [devices, positions] = await Promise.all([
      get<KepgeoDevice[]>("/api/devices"),
      get<KepgeoPosition[]>("/api/positions"),
    ]);
    // Позиция ссылается на числовой id устройства, а связь у нас по uniqueId.
    const idToExternal = new Map(
      (devices ?? []).map((d) => [String(d.id), String(d.uniqueId ?? d.id ?? "")]),
    );

    const out = new Map<string, TelematicsReading>();
    for (const p of positions ?? []) {
      const externalId = idToExternal.get(String(p.deviceId));
      if (!externalId || !wanted.has(externalId)) continue;
      const a = p.attributes ?? {};

      // Пробег: два разных числа с разными единицами, и перепутать их нельзя.
      // `totalDistance` Traccar накапливает сам, всегда в метрах.
      // `odometer` приходит от устройства в ЕГО единицах и, если машина отдаёт
      // шину, это настоящий одометр. Какое из них верно для конкретного парка,
      // выясняется на живом железе — до тех пор берём документированное.
      const deviceOdo = num(a.odometer);
      const totalMeters = num(a.totalDistance);
      const useDevice = deviceOdo != null && config.odometerFromDevice === true;

      const speedKnots = num(p.speed);
      const reading: TelematicsReading = {
        odometerRaw: useDevice ? deviceOdo : totalMeters,
        odometerUnit: useDevice ? config.odometerUnit ?? "km" : "m",
        fuelPercent: num(a.fuelLevel),
        // Литры приходят отдельным параметром, когда его читает ECAN02
        // (Teltonika AVL 84, точность 0,1 л). `fuel` не берём: у разных
        // устройств это то литры, то проценты.
        fuelLiters: num(a.fuelLiters),
        // Накопительный счётчик расхода (AVL 86, Total Fuel Used). Считает
        // блок управления по форсункам — для аудита это точное число, в
        // отличие от уровня в баке.
        totalFuelUsedLiters: num(a.fuelConsumption) ?? num(a.totalFuelUsed) ?? num(a.fuelUsed),
        // Traccar отдаёт скорость в узлах — переводим, иначе «10» прочитается
        // как «стоит», хотя это восемнадцать километров в час.
        speedKmh: speedKnots != null ? Math.round(speedKnots * 1.852) : undefined,
        // Зажигание надёжнее скорости: заглушённая машина точно не едет.
        moving: typeof a.ignition === "boolean" ? a.ignition && (speedKnots ?? 0) > 1 : undefined,
        at: p.fixTime ?? p.deviceTime ?? p.serverTime ?? null,
      };
      reading.odometerKm = odometerKm(reading) ?? undefined;
      out.set(externalId, reading);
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

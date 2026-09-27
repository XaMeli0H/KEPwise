// Драйвер Verizon Connect Reveal (REST). Написан по публичной документации
// Fleetmatics/Reveal REST API; живой прогон с ключами клиента ещё не делался —
// формат ответов и базовый хост могут потребовать точечной правки (поэтому
// baseUrl вынесен в config, а все расхождения всплывут в last_sync_message).
//
// Авторизация: GET {base}/token с Basic-auth API-пользователя → токен;
// дальше заголовки `Authorization: Atmosphere atmosphere_app_id=..., Bearer ...`.

import { TELEMATICS_FETCH_TIMEOUT_MS } from "./budget";
import type { TelematicsConfig, TelematicsCredentials, TelematicsDriver, TelematicsVehicle } from "./types";

const DEFAULT_BASE_URL = "https://fim.api.eu.fleetmatics.com";

interface RevealVehicle {
  VehicleNumber?: string;
  Number?: string;
  Name?: string;
  RegistrationNumber?: string;
}

export function createRevealDriver(
  config: TelematicsConfig,
  creds: TelematicsCredentials,
): TelematicsDriver {
  const base = (config.baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, "");
  const { username, password, appId } = creds;
  let token: string | null = null;

  async function getToken(): Promise<string> {
    if (token) return token;
    if (!username || !password) throw new Error("Reveal: kein API-Benutzer/Passwort");
    const res = await fetch(`${base}/token`, {
      headers: {
        Authorization: `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`,
      },
      cache: "no-store",
      // Зависший провайдер не должен съесть бюджет крона (аудит 27.09, M3).
      signal: AbortSignal.timeout(TELEMATICS_FETCH_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`Reveal token: HTTP ${res.status}`);
    token = (await res.text()).trim().replace(/^"|"$/g, "");
    if (!token) throw new Error("Reveal token: leere Antwort");
    return token;
  }

  async function apiGet(path: string, retried = false): Promise<unknown> {
    const t = await getToken();
    const res = await fetch(`${base}${path}`, {
      headers: {
        Accept: "application/json",
        Authorization: `Atmosphere atmosphere_app_id=${appId ?? ""}, Bearer ${t}`,
      },
      cache: "no-store",
      // Зависший провайдер не должен съесть бюджет крона (аудит 27.09, M3).
      signal: AbortSignal.timeout(TELEMATICS_FETCH_TIMEOUT_MS),
    });
    if (res.status === 401) {
      if (retried) throw new Error(`Reveal ${path}: HTTP 401 (nach Token-Refresh)`);
      token = null; // токен протух — одна повторная попытка со свежим
      return apiGet(path, true);
    }
    if (!res.ok) throw new Error(`Reveal ${path}: HTTP ${res.status}`);
    return res.json();
  }

  return {
    async listVehicles() {
      const data = (await apiGet("/rad/v1/vehicles")) as RevealVehicle[];
      if (!Array.isArray(data)) throw new Error("Reveal: unerwartetes Format der Fahrzeugliste");
      return data
        .map((v): TelematicsVehicle => {
          const externalId = String(v.VehicleNumber ?? v.Number ?? "").trim();
          return {
            externalId,
            name: String(v.Name ?? externalId),
            plate: String(v.RegistrationNumber ?? ""),
          };
        })
        .filter((v) => v.externalId);
    },

    async getOdometers(externalIds, opts) {
      const out = new Map<string, number>();
      // Отдельный статус на юнит; для флота до ~60 машин при суточном цикле
      // это заведомо ниже лимитов Reveal.
      for (const extId of externalIds) {
        // Бюджет крона: время вышло — отдаём то, что успели.
        if (opts?.deadline?.expired()) break;
        try {
          const status = (await apiGet(
            `/rad/v1/vehicles/${encodeURIComponent(extId)}/status`,
          )) as Record<string, unknown>;
          const raw = Number(
            status.CurrentOdometer ?? status.Odometer ?? status.OdometerInKilometres,
          );
          if (!Number.isFinite(raw) || raw <= 0) continue;
          // Некоторые аккаунты отдают метры — эвристика: юниты >10 млн считаем метрами.
          out.set(extId, raw > 10_000_000 ? raw / 1000 : raw);
        } catch {
          // юнит без данных не валит весь синк
        }
      }
      return out;
    },
  };
}

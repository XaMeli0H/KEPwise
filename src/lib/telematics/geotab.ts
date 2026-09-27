// Драйвер Geotab (MyGeotab JSON-RPC). Проверяется в бесплатной песочнице
// Geotab до миграции клиента с Verizon Connect. Одометр — StatusData с
// диагностикой DiagnosticOdometerAdjustmentId (значение в метрах); запрос
// точкой во времени (fromDate = toDate = сейчас) отдаёт актуальное значение.

import { TELEMATICS_FETCH_TIMEOUT_MS } from "./budget";
import { metersToKm } from "./logic";
import type { TelematicsConfig, TelematicsCredentials, TelematicsDriver, TelematicsVehicle } from "./types";

const DEFAULT_SERVER = "my.geotab.com";
const ODOMETER_DIAGNOSTIC = "DiagnosticOdometerAdjustmentId";

interface GeotabDevice {
  id?: string;
  name?: string;
  licensePlate?: string;
}

interface GeotabStatusData {
  data?: number;
}

export function createGeotabDriver(
  config: TelematicsConfig,
  creds: TelematicsCredentials,
): TelematicsDriver {
  let server = (config.server || DEFAULT_SERVER).replace(/^https?:\/\//, "").replace(/\/+$/, "");
  const database = config.database ?? "";
  let sessionCreds: Record<string, unknown> | null = null;

  async function rpc(method: string, params: Record<string, unknown>): Promise<unknown> {
    const res = await fetch(`https://${server}/apiv1`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ method, params }),
      cache: "no-store",
      // Зависший провайдер не должен съесть бюджет крона (аудит 27.09, M3).
      signal: AbortSignal.timeout(TELEMATICS_FETCH_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`Geotab ${method}: HTTP ${res.status}`);
    const body = (await res.json()) as { result?: unknown; error?: { message?: string } };
    if (body.error) throw new Error(`Geotab ${method}: ${body.error.message ?? "Fehler"}`);
    return body.result;
  }

  async function authenticate(): Promise<Record<string, unknown>> {
    if (sessionCreds) return sessionCreds;
    if (!creds.username || !creds.password || !database) {
      throw new Error("Geotab: Datenbank/Benutzer/Passwort fehlen");
    }
    const result = (await rpc("Authenticate", {
      database,
      userName: creds.username,
      password: creds.password,
    })) as { credentials?: Record<string, unknown>; path?: string };
    if (!result?.credentials) throw new Error("Geotab: Authentifizierung fehlgeschlagen");
    // Geotab может перенаправить на конкретный сервер базы клиента — но только
    // в пределах их домена (иначе редиректу не верим, останемся на исходном).
    if (result.path && result.path !== "ThisServer") {
      const redirect = String(result.path).replace(/^https?:\/\//, "").replace(/\/.*$/, "");
      if (redirect.endsWith(".geotab.com")) server = redirect;
    }
    sessionCreds = result.credentials;
    return sessionCreds;
  }

  async function call(method: string, params: Record<string, unknown>): Promise<unknown> {
    const credentials = await authenticate();
    try {
      return await rpc(method, { ...params, credentials });
    } catch (e) {
      // Сессия могла протухнуть — один повтор со свежей авторизацией.
      if (String(e).includes("InvalidUserException")) {
        sessionCreds = null;
        const fresh = await authenticate();
        return rpc(method, { ...params, credentials: fresh });
      }
      throw e;
    }
  }

  return {
    async listVehicles() {
      const devices = (await call("Get", {
        typeName: "Device",
        resultsLimit: 1000,
      })) as GeotabDevice[];
      if (!Array.isArray(devices)) throw new Error("Geotab: unerwartetes Geräteformat");
      return devices
        .map((d): TelematicsVehicle => ({
          externalId: String(d.id ?? "").trim(),
          name: String(d.name ?? d.id ?? ""),
          plate: String(d.licensePlate ?? ""),
        }))
        .filter((v) => v.externalId);
    },

    async getOdometers(externalIds, opts) {
      const now = new Date().toISOString();
      const out = new Map<string, number>();
      // Бюджет крона: один multicall на все машины — вышло время, не начинаем.
      if (opts?.deadline?.expired()) return out;
      // multicall: один HTTP-запрос на все юниты.
      const calls = externalIds.map((id) => [
        "Get",
        {
          typeName: "StatusData",
          search: {
            deviceSearch: { id },
            diagnosticSearch: { id: ODOMETER_DIAGNOSTIC },
            fromDate: now,
            toDate: now,
          },
        },
      ]);
      const results = (await call("ExecuteMultiCall", { calls })) as GeotabStatusData[][];
      if (!Array.isArray(results)) return out;
      results.forEach((rows, i) => {
        const meters = Number(rows?.[0]?.data);
        if (Number.isFinite(meters) && meters > 0) {
          out.set(externalIds[i], metersToKm(meters));
        }
      });
      return out;
    },
  };
}

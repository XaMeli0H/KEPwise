// Драйвер KEPgeo — собственная телематика на Traccar с трекерами Teltonika.
//
// Главное свойство: KEPgeo отдаёт не сырой ответ телематики, а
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
import { parseCan } from "./can";
import { validKepgeoBaseUrl } from "./hosts";
import { odometerKm } from "./readings";
import type {
  TelematicsConfig,
  TelematicsPosition,
  TelematicsCredentials,
  TelematicsDriver,
  TelematicsProblem,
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

function bool(value: unknown): boolean | undefined {
  return typeof value === "boolean" ? value : undefined;
}

/** Процент в пределах 0–100; всё остальное — «не знаем». */
export function percent(value: unknown): number | undefined {
  const v = num(value);
  return v !== undefined && v >= 0 && v <= 100 ? v : undefined;
}

/** Тело ошибки, если это JSON; иначе null — текст ошибки нам не нужен. */
async function safeBody(res: Response): Promise<Record<string, unknown> | null> {
  try {
    const body: unknown = await res.json();
    return body && typeof body === "object" ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Ответ дольше — считаем, что KEPgeo не отвечает; крон укладывается в 55 с. */
export const KEPGEO_TIMEOUT_MS = 15_000;
/**
 * Команды ждут дольше чтения (спек 26.09, § 7): блокировка подтверждается по
 * реле, и Telematic сам держит запрос до ответа трекера. 15 с рвали бы связь
 * раньше подтверждения, и каждая вторая команда кончалась бы «не подтверждено».
 */
export const KEPGEO_COMMAND_TIMEOUT_MS = 45_000;

/**
 * Почему `/v1` отказал — коды, которые различает и статус подключения, и
 * действие: 401 лечится перевыпуском ключа, 403 `disabled|expired` — комната
 * выключена хостом или истёк срок (лечится у платформы, не ключом), 429 —
 * паузой. Смешать их значило бы менять ключ на ровном месте.
 */
export type KepgeoDenyReason = "key" | "disabled" | "expired" | "forbidden" | "rate";

/** Маркер в тексте статуса синка: по нему `readKepgeoStatus` восстанавливает причину. */
export const KEPGEO_DENY_MARK: Record<KepgeoDenyReason, string> = {
  key: "[kepgeo:key]",
  disabled: "[kepgeo:disabled]",
  expired: "[kepgeo:expired]",
  forbidden: "[kepgeo:forbidden]",
  rate: "[kepgeo:rate]",
};

/** Ошибка `/v1` со статусом и разобранным телом: действие решает по ней исход. */
export class KepgeoApiError extends Error {
  readonly status: number;
  /** `reason` из тела ответа (409/403), если было. */
  readonly reason: string | null;
  readonly retryAfterS: number | null;
  readonly deny: KepgeoDenyReason | null;
  constructor(status: number, path: string, body: Record<string, unknown> | null) {
    const reason = typeof body?.reason === "string" ? body.reason : null;
    const deny = denyReason(status, reason);
    super(
      deny === "key"
        ? `KEPgeo: Schlüssel ungültig ${KEPGEO_DENY_MARK.key}`
        : deny === "disabled"
          ? `KEPgeo: Zugang vom Anbieter deaktiviert ${KEPGEO_DENY_MARK.disabled}`
          : deny === "expired"
            ? `KEPgeo: Laufzeit abgelaufen ${KEPGEO_DENY_MARK.expired}`
            : deny === "rate"
              ? `KEPgeo: zu viele Anfragen ${KEPGEO_DENY_MARK.rate}`
              : deny === "forbidden"
                ? `KEPgeo: fremdes Fahrzeug ${KEPGEO_DENY_MARK.forbidden}`
                : `KEPgeo: ${path} ${status}`,
    );
    this.name = "KepgeoApiError";
    this.status = status;
    this.reason = reason;
    this.deny = deny;
    const retry = body?.retryAfterS;
    this.retryAfterS = typeof retry === "number" && Number.isFinite(retry) ? retry : null;
  }
}

/** Чистое правило: статус + reason → причина отказа (тест в kepgeo.test.ts). */
export function denyReason(status: number, reason: string | null): KepgeoDenyReason | null {
  if (status === 401) return "key";
  if (status === 429) return "rate";
  if (status === 403) {
    if (reason === "disabled") return "disabled";
    if (reason === "expired") return "expired";
    return "forbidden";
  }
  return null;
}

/** Причина отказа по тексту статуса синка (positions_message) — для пилюли экрана. */
export function denyReasonFromMessage(message: string | null | undefined): KepgeoDenyReason | null {
  if (!message) return null;
  for (const [reason, mark] of Object.entries(KEPGEO_DENY_MARK) as [KepgeoDenyReason, string][]) {
    if (message.includes(mark)) return reason;
  }
  return null;
}

/**
 * `X-Actor: <user_id>|<почта>` — кто нажал в KEPwise; уходит в журнал Telematic.
 * Только ASCII (спек 26.09, решение 7): нелатинская буква в заголовке ломает
 * fetch («Invalid header value») и журнал той стороны. Имя в заголовок не
 * кладём — оно живёт в нашем журнале команд.
 */
export function actorHeader(userId: string, email: string): string {
  const ascii = (v: string) => v.replace(/[^\x21-\x7e]/g, "").replace(/\|/g, "");
  return `${ascii(userId)}|${ascii(email)}`;
}

/** Кто нажал — для заголовка `X-Actor`. */
export interface KepgeoActor {
  userId: string;
  email: string;
}

/** Исход команды блокировки/разблокировки, как его различает лист машины. */
export type KepgeoBlockResult =
  | { outcome: "ok"; relay: boolean; confirmedAt: string | null }
  | { outcome: "queued" }
  | { outcome: "refused"; reason: string; retryAfterS: number | null }
  | { outcome: "unconfirmed" };

export type KepgeoRefreshResult =
  | { ok: true; sentAt: string | null }
  | { ok: false; reason: string; retryAfterS: number | null };

export interface KepgeoShare {
  key: string;
  url: string;
  expiresAt: string;
  by: string;
}

/** Команды `/v1` по машине — отдельно от чтения: у них свой таймаут и `X-Actor`. */
export interface KepgeoCommands {
  blockVehicle(externalId: string): Promise<KepgeoBlockResult>;
  unblockVehicle(externalId: string): Promise<KepgeoBlockResult>;
  refreshVehicle(externalId: string): Promise<KepgeoRefreshResult>;
  /** Адреса по точкам (≤ 25); null там, где Telematic адреса не знает. */
  addresses(points: { lat: number; lon: number }[]): Promise<(string | null)[]>;
  /** Секунды пути до точки или null, если у провайдера выключены маршруты. */
  eta(externalId: string, lat: number, lon: number): Promise<number | null>;
  listShares(externalId: string): Promise<KepgeoShare[]>;
  createShare(externalId: string, hours: number): Promise<KepgeoShare>;
  deleteShare(key: string): Promise<void>;
}

/**
 * Адрес сверяется с белым списком ПЕРЕД каждым запросом, а не только при сохранении.
 * `config.baseUrl` лежит в строке связи, и до миграции 287 её мог править сам клиент
 * прямым запросом к API: сервер после этого слал ключ фирмы заголовком на чужой сервер
 * (проверка безопасности 12.11). Проверка при сохранении стоит на одном пути записи;
 * эта — на единственном пути, которым ключ покидает сервер.
 */
function assertKepgeoBase(base: string): void {
  if (validKepgeoBaseUrl(base) || isLocalStandBase(base)) return;
  throw new Error("KEPgeo: Adresse nicht erlaubt");
}

/**
 * Локальный стенд на ПРОД-сборке (`npm run start`, `qa:routes`, съёмка витрины): `NODE_ENV`
 * там `production`, и белый список отверг бы адрес локального Telematic — все экраны KEPgeo
 * отвечали бы 500 (обход 13.11).
 *
 * Стенд объявляет переменная `KEPGEO_LOCAL_BASE_URL` в `.env.local`, и только если она сама
 * указывает на петлю. На объявленном стенде проходит ЛЮБОЙ адрес петли, а не один: у фирмы
 * сида это локальный Telematic (:8090), у витринной — подставной провайдер съёмки на соседнем
 * порту (`scripts/showcase/mock-kepgeo.ts`), и оба живут под одной сборкой. На Vercel
 * переменной нет — петля там закрыта; выставленная туда по ошибке не откроет ничего, кроме
 * самой машины функции.
 */
export function isLocalStandBase(base: string, configured: string | undefined = process.env.KEPGEO_LOCAL_BASE_URL): boolean {
  return isLoopbackUrl(configured || "") && isLoopbackUrl(base);
}

function isLoopbackUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return host === "127.0.0.1" || host === "localhost";
  } catch {
    return false;
  }
}

export function createKepgeoDriver(
  config: TelematicsConfig,
  creds: TelematicsCredentials,
): TelematicsDriver {
  const base = (config.baseUrl || "").replace(/\/+$/, "");
  const key = creds.apiKey?.trim();

  async function get<T>(path: string): Promise<T> {
    if (!base) throw new Error("KEPgeo: keine Adresse");
    assertKepgeoBase(base);
    // Проверяется до запроса: без ключа ходить некуда, и пустой заголовок
    // выглядел бы у той стороны как попытка подбора.
    if (!key) throw new Error("KEPgeo: kein Schlüssel");
    // Таймаут обязателен: без него повисший VPS держал запрос дольше лимита
    // функции, крон умирал до записи статуса, и фирмы после повисшей не
    // синкались вовсе — в базе при этом стояло «ok» (прогон 25.09).
    let res: Response;
    try {
      res = await fetch(`${base}${path}`, {
        headers: { authorization: `Bearer ${key}`, accept: "application/json" },
        signal: AbortSignal.timeout(KEPGEO_TIMEOUT_MS),
      });
    } catch (e) {
      const name = (e as { name?: string })?.name;
      if (name === "TimeoutError" || name === "AbortError") throw new Error("KEPgeo: keine Antwort (Timeout)");
      throw e;
    }
    if (!res.ok) throw new KepgeoApiError(res.status, path, await safeBody(res));
    return (await res.json()) as T;
  }

  // Машины, которые в связь не идут, KEPgeo называет отдельно — с причиной.
  // Молчаливое исчезновение машины из списка хуже любой ошибки: человек ищет
  // её месяцами и не находит, куда смотреть. Список запоминается от последнего
  // /v1/vehicles: настройки показывают его рядом с результатом проверки связи.
  let lastProblems: TelematicsProblem[] | null = null;

  async function listVehicles(): Promise<TelematicsVehicle[]> {
    const тело = await get<{ vehicles?: KepgeoVehicle[]; problems?: KepgeoProblem[] }>(
      "/v1/vehicles",
    );
    lastProblems = (тело.problems ?? []).map((беда) => ({
      name: беда.name ?? беда.trackerId ?? "?",
      reason: беда.reason ?? "unknown",
    }));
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
        // Метры — и это сказано в имени поля, а не в документации. Только
        // пробег со щитка: без obdOdometer Telematic подставляет totalDistance
        // Traccar («с установки трекера») с odometerSource "traccar" — такое
        // число в журнал одометра не пишем, оно не пробег машины. Источник не
        // назван (старый Telematic) — верим, как раньше.
        odometerRaw: r.odometerSource === "traccar" ? undefined : num(r.odometerMeters),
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

  /** Точка в контракте KEPgeo: чего нет — того нет. Телеметрия — спек 26.09, § 4. */
  interface KepgeoPosition {
    vehicleId?: string;
    plate?: string;
    lat?: number;
    lon?: number;
    courseDeg?: number;
    speedKmh?: number;
    ignition?: boolean;
    moving?: boolean;
    fixTime?: string;
    relay?: boolean | null;
    powerV?: number | null;
    fuelPercent?: number | null;
    chargePercent?: number | null;
    charging?: boolean | null;
    online?: boolean | null;
    lastUpdate?: string | null;
    /** ТОЛЬКО obdOdometer (CAN): totalDistance — не пробег. */
    odometerKm?: number | null;
    blockedByScheduleAt?: string | null;
    /** Данные шины CAN (с 26.09): только ключи со значениями; шина молчит — null. */
    can?: unknown;
  }

  async function positions(): Promise<TelematicsPosition[]> {
    // Весь парк одним запросом, в отличие от показаний: карту открывают на
    // весь парк и обновляют каждые полминуты, и запрос на машину упёрся бы в
    // предел частоты на первом же диспетчере.
    const тело = await get<{ positions?: KepgeoPosition[] }>("/v1/positions");
    const out: TelematicsPosition[] = [];
    for (const p of тело.positions ?? []) {
      const lat = num(p.lat);
      const lon = num(p.lon);
      // Без номера сшить со своим парком нечем, без координат нечего рисовать.
      // KEPgeo такие строки не отдаёт вовсе, но верить чужой стороне на слово
      // здесь нельзя: цена ошибки — машина на карте не там, где она есть.
      if (!p.vehicleId || !p.plate || lat === undefined || lon === undefined) continue;
      out.push({
        externalId: p.vehicleId,
        plate: p.plate,
        lat,
        lon,
        courseDeg: num(p.courseDeg),
        speedKmh: num(p.speedKmh),
        ignition: typeof p.ignition === "boolean" ? p.ignition : undefined,
        moving: typeof p.moving === "boolean" ? p.moving : undefined,
        at: p.fixTime ?? null,
        relay: bool(p.relay),
        powerV: num(p.powerV),
        // Проценты — в пределах шкалы: у части устройств Traccar `fuel` — литры,
        // и число вроде 340 переполнило бы numeric(5,1) в базе, роняя upsert
        // всей фирмы (сторож миграции 183). Мусор → «не знаем», не ошибка.
        fuelPercent: percent(p.fuelPercent),
        chargePercent: percent(p.chargePercent),
        charging: bool(p.charging),
        online: bool(p.online),
        lastUpdate: typeof p.lastUpdate === "string" ? p.lastUpdate : undefined,
        // Пробег — только тот, что контракт назвал odometerKm (CAN). Ничего
        // другого из точки пробегом не считаем — см. шапку про totalDistance.
        odometerKm: num(p.odometerKm),
        blockedByScheduleAt: typeof p.blockedByScheduleAt === "string" ? p.blockedByScheduleAt : undefined,
        // Шина CAN — через проверку: числа в своих пределах, VIN из 17 знаков,
        // незнакомые ключи отброшены (can.ts).
        can: parseCan(p.can) ?? undefined,
      });
    }
    return out;
  }

  async function listProblems(): Promise<TelematicsProblem[]> {
    if (lastProblems === null) await listVehicles();
    return lastProblems ?? [];
  }

  return {
    listVehicles,
    listProblems,
    getReadings: readings,
    getPositions: positions,
    async getOdometers(externalIds) {
      const out = new Map<string, number>();
      for (const [id, r] of await readings(externalIds)) {
        if (r.odometerKm != null) out.set(id, r.odometerKm);
      }
      return out;
    },
  };
}

/**
 * Команды `/v1` по машине от имени человека (спек 26.09, § 4). Отдельная
 * фабрика, а не методы драйвера: у команд свой таймаут (45 с), обязательный
 * `X-Actor`, и они нужны только KEPgeo — общий интерфейс телематики их не знает.
 * Ожидаемые исходы (409 отказ по правилу, 202 очередь, 504 не подтверждено)
 * возвращаются значением; всё, что значит «связи нет» или «доступа нет»
 * (сеть, 401/403/429/5xx), — исключением `KepgeoApiError`/`Error`.
 */
export type KepgeoCallResult = { status: number; body: Record<string, unknown> | null };
export type KepgeoCall = (method: "POST" | "GET" | "PUT" | "DELETE", path: string, body?: unknown) => Promise<KepgeoCallResult>;

/**
 * Низкоуровневый вызов `/v1` от имени человека: ключ фирмы, `X-Actor`, таймаут.
 * Общий для команд карточки и для этапов 3–6 (история, события, зоны, отчёты,
 * трекеры), чтобы каждый модуль не заводил свой fetch с чуть другими ошибками.
 * Ожидаемые исходы (409 правило, 504 не подтверждено, 202 очередь) —
 * значением; «связи/доступа нет» (сеть, 401/403/429/5xx, 404) — исключением
 * `KepgeoApiError`/`Error`. `timeoutMs` — 45 с у команд, для чтения можно короче.
 */
export function createKepgeoCall(
  config: TelematicsConfig,
  creds: TelematicsCredentials,
  actor: KepgeoActor,
  timeoutMs: number = KEPGEO_COMMAND_TIMEOUT_MS,
): KepgeoCall {
  const base = (config.baseUrl || "").replace(/\/+$/, "");
  const key = creds.apiKey?.trim();
  const xActor = actorHeader(actor.userId, actor.email);
  return async function call(method, path, body) {
    if (!base) throw new Error("KEPgeo: keine Adresse");
    assertKepgeoBase(base);
    if (!key) throw new Error("KEPgeo: kein Schlüssel");
    let res: Response;
    try {
      res = await fetch(`${base}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${key}`,
          accept: "application/json",
          "x-actor": xActor,
          ...(body !== undefined ? { "content-type": "application/json" } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (e) {
      const name = (e as { name?: string })?.name;
      if (name === "TimeoutError" || name === "AbortError") throw new Error("KEPgeo: keine Antwort (Timeout)");
      throw e;
    }
    const parsed = res.status === 204 ? null : await safeBody(res);
    if (!res.ok && res.status !== 409 && res.status !== 504) throw new KepgeoApiError(res.status, path, parsed);
    return { status: res.status, body: parsed };
  };
}

export function createKepgeoCommands(
  config: TelematicsConfig,
  creds: TelematicsCredentials,
  actor: KepgeoActor,
): KepgeoCommands {
  const call = createKepgeoCall(config, creds, actor);

  const id = (externalId: string) => encodeURIComponent(externalId);

  function relayResult(r: { status: number; body: Record<string, unknown> | null }, expectRelay: boolean): KepgeoBlockResult {
    if (r.status === 409) {
      return { outcome: "refused", reason: typeof r.body?.reason === "string" ? r.body.reason : "refused", retryAfterS: num(r.body?.retryAfterS) ?? null };
    }
    if (r.status === 504) return { outcome: "unconfirmed" };
    if (r.status === 202 || r.body?.queued === true) return { outcome: "queued" };
    const relay = typeof r.body?.relay === "boolean" ? r.body.relay : expectRelay;
    return { outcome: "ok", relay, confirmedAt: typeof r.body?.confirmedAt === "string" ? r.body.confirmedAt : null };
  }

  return {
    async blockVehicle(externalId) {
      return relayResult(await call("POST", `/v1/vehicles/${id(externalId)}/block`), true);
    },
    async unblockVehicle(externalId) {
      return relayResult(await call("POST", `/v1/vehicles/${id(externalId)}/unblock`), false);
    },
    async refreshVehicle(externalId) {
      const r = await call("POST", `/v1/vehicles/${id(externalId)}/refresh`);
      if (r.status === 409 || r.status === 504) {
        return { ok: false, reason: typeof r.body?.reason === "string" ? r.body.reason : "refused", retryAfterS: num(r.body?.retryAfterS) ?? null };
      }
      return { ok: true, sentAt: typeof r.body?.sentAt === "string" ? r.body.sentAt : null };
    },
    async addresses(points) {
      if (points.length === 0) return [];
      const r = await call("POST", "/v1/addresses", { points: points.slice(0, 25) });
      const list = Array.isArray(r.body?.addresses) ? (r.body!.addresses as unknown[]) : [];
      return points.map((_, i) => (typeof list[i] === "string" && list[i] ? (list[i] as string) : null));
    },
    async eta(externalId, lat, lon) {
      const r = await call("POST", `/v1/vehicles/${id(externalId)}/eta`, { lat, lon });
      if (r.status === 409) return null;
      return num(r.body?.seconds) ?? null;
    },
    async listShares(externalId) {
      const r = await call("GET", `/v1/vehicles/${id(externalId)}/shares`);
      const raw = Array.isArray(r.body) ? (r.body as unknown[]) : Array.isArray(r.body?.shares) ? (r.body!.shares as unknown[]) : [];
      return raw.map(toShare).filter((s): s is KepgeoShare => s !== null);
    },
    async createShare(externalId, hours) {
      const r = await call("POST", `/v1/vehicles/${id(externalId)}/share`, { hours });
      if (r.status === 409) throw new KepgeoApiError(409, "/share", r.body);
      const share = toShare(r.body);
      if (!share) throw new Error("KEPgeo: share ohne Schlüssel");
      return share;
    },
    async deleteShare(key) {
      // 404 — ссылки уже нет (истекла или отозвана): для человека это тот же итог.
      // Любой другой не-2xx — ссылка жива, молча убирать её из списка нельзя.
      try {
        const r = await call("DELETE", `/v1/shares/${encodeURIComponent(key)}`);
        if (r.status < 200 || r.status >= 300) throw new KepgeoApiError(r.status, "/shares", r.body);
      } catch (e) {
        // call() бросает на 404 раньше, чем мы его увидим: ссылка истекла между списком и отзывом.
        if (e instanceof KepgeoApiError && e.status === 404) return;
        throw e;
      }
    },
  };
}

function toShare(raw: unknown): KepgeoShare | null {
  if (!raw || typeof raw !== "object") return null;
  const s = raw as Record<string, unknown>;
  if (typeof s.key !== "string" || !s.key) return null;
  return {
    key: s.key,
    url: typeof s.url === "string" ? s.url : "",
    expiresAt: typeof s.expiresAt === "string" ? s.expiresAt : "",
    by: typeof s.by === "string" ? s.by : "",
  };
}

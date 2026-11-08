// Хост-клиент KEPgeo: `/h1` Telematic (спек 2026-09-26, § 5).
//
// Через него платформа KEPwise заводит фирмы (комнаты Traccar), выпускает и
// отзывает ключи `/v1`, ведёт склад трекеров и раздаёт их фирмам. Ключ —
// отдельный `KEPGEO_HOST_KEY` из кабинета владельца (platform_secrets), не ключ
// фирмы и не токен пульта; в браузер он не уходит никогда — зовётся только из
// server actions после `requirePlatform()`.
//
// Ошибки типизированы: код — ключ словаря (`kgHost…`), чтобы экран показывал
// отказ словами, а не «Ошибка». `409 {reason}` Telematic проходит насквозь:
// известная причина получает свой ключ, неизвестная — общий `kgHostRefused` с
// сырой причиной рядом.
//
// Память процесса помнит время последнего удачного ответа: при недоступном
// Telematic кабинет говорит «нет связи с KEPgeo с HH:MM», а «последний
// паспорт» не хранит (спек § 7).
import { getSecret } from "@/lib/platform/secrets";
import { validKepgeoBaseUrl } from "./hosts";

export const KEPGEO_HOST_DEFAULT_URL = "https://geo-api.kepwise.de";
/** Тот же таймаут, что у драйвера фирмы: дольше — считаем, что KEPgeo не отвечает. */
export const KEPGEO_HOST_TIMEOUT_MS = 15_000;

export type KepgeoHostErrorCode =
  | "kgHostNoKey"
  | "kgHostBadUrl"
  | "kgHostNoLink"
  | "kgHostUnauthorized"
  | "kgHostNotFound"
  | "kgHostRateLimit"
  | "kgHostServerError"
  | "kgHostUnconfirmed"
  | "kgHostBadInput"
  | "kgHostBadAnswer"
  | "kgHostRefused"
  | "kgHostRelayUp"
  | "kgHostDeviceLimitHit"
  | "kgHostPlateRequired"
  | "kgHostImeiExists"
  | "kgHostNotInStock"
  | "kgHostOffline"
  | "kgHostOrgTaken"
  | "kgHostRoomMismatch"
  | "kgHostRoomDisabled";

/** Причины отказа Telematic → ключи словаря. Причина нормализуется: нижний регистр, `_`/пробел → `-`. */
const REASON_KEYS: Record<string, KepgeoHostErrorCode> = {
  relay: "kgHostRelayUp",
  "relay-up": "kgHostRelayUp",
  "relay-raised": "kgHostRelayUp",
  blocked: "kgHostRelayUp",
  limit: "kgHostDeviceLimitHit",
  "device-limit": "kgHostDeviceLimitHit",
  "limit-reached": "kgHostDeviceLimitHit",
  plate: "kgHostPlateRequired",
  "plate-required": "kgHostPlateRequired",
  "no-plate": "kgHostPlateRequired",
  exists: "kgHostImeiExists",
  duplicate: "kgHostImeiExists",
  "imei-exists": "kgHostImeiExists",
  "already-registered": "kgHostImeiExists",
  assigned: "kgHostNotInStock",
  "not-assigned": "kgHostNotInStock",
  "not-in-stock": "kgHostNotInStock",
  "in-room": "kgHostNotInStock",
  offline: "kgHostOffline",
  stale: "kgHostOffline",
  "org-taken": "kgHostOrgTaken",
  "kepwise-org-taken": "kgHostOrgTaken",
  "kepwiseorgid-taken": "kgHostOrgTaken",
  disabled: "kgHostRoomDisabled",
};

export function normalizeReason(reason: unknown): string | null {
  if (typeof reason !== "string") return null;
  const r = reason.trim().toLowerCase().replace(/[_\s]+/g, "-");
  return r || null;
}

/** Код словаря для `409 {reason}`; неизвестная причина — общий отказ. */
export function reasonToCode(reason: unknown): KepgeoHostErrorCode {
  const r = normalizeReason(reason);
  return (r ? REASON_KEYS[r] : undefined) ?? "kgHostRefused";
}

export class KepgeoHostError extends Error {
  readonly code: KepgeoHostErrorCode;
  readonly status: number | null;
  /** Сырая причина Telematic (для `kgHostRefused` показывается рядом с текстом). */
  readonly reason: string | null;
  constructor(code: KepgeoHostErrorCode, status: number | null = null, reason: string | null = null) {
    super(reason ? `${code}: ${reason}` : code);
    this.name = "KepgeoHostError";
    this.code = code;
    this.status = status;
    this.reason = reason;
  }
}

/** Код + причина из любой ошибки — для ответа server action `{ ok:false, error, reason }`. */
export function hostErrorParts(e: unknown): { error: string; reason: string | null } {
  if (e instanceof KepgeoHostError) return { error: e.code, reason: e.reason };
  return { error: "error", reason: e instanceof Error ? e.message : null };
}

// ─── Типы контракта § 5 ─────────────────────────────────────────────────────

export interface HostPassport {
  version: string | null;
  rooms: number | null;
  devices: number | null;
  online: number | null;
  scheduler: { running: boolean | null; lastRunAt: string | null };
  lastPositionAt: string | null;
}

export interface HostRoomKey {
  id: number | string;
  name: string | null;
  createdAt: string | null;
  lastUsedAt: string | null;
}

export interface HostRoom {
  id: number;
  name: string;
  contact: string | null;
  kepwiseOrgId: string | null;
  deviceLimit: number | null;
  userLimit: number | null;
  expiresAt: string | null;
  disabled: boolean;
  canBlock: boolean | null;
  lastSeen: string | null;
  createdAt: string | null;
  devices: number | null;
  users: number | null;
  keys: HostRoomKey[];
}

export interface HostDevice {
  id: number;
  imei: string;
  name: string | null;
  plate: string | null;
  model: string | null;
  brand: string | null;
  vehicleModel: string | null;
  roomId: number | null;
  roomName: string | null;
  /** `veh_N` в реестре — у фирмы; null на складе. */
  vehicleId: string | null;
  status: string | null;
  lastUpdate: string | null;
  relay: boolean | null;
  blockedByScheduleAt: string | null;
}

export interface HostUnknownDevice {
  imei: string;
  lastSeen: string | null;
  protocol: string | null;
  hits: number | null;
}

export interface HostJournalEntry {
  id: string;
  at: string | null;
  actor: string | null;
  action: string | null;
  roomId: number | null;
  deviceId: number | null;
  imei: string | null;
  message: string | null;
}

export interface CreateRoomInput {
  name: string;
  contact?: string | null;
  kepwiseOrgId: string;
  deviceLimit: number;
  userLimit: number;
  expiresAt?: string | null;
}

export interface UpdateRoomInput {
  name?: string;
  contact?: string | null;
  deviceLimit?: number;
  userLimit?: number;
  expiresAt?: string | null;
  kepwiseOrgId?: string | null;
}

export interface RegisterDeviceInput {
  imei: string;
  model?: string;
  name?: string | null;
}

export interface UpdateDeviceInput {
  name?: string | null;
  plate?: string | null;
  brand?: string | null;
  vehicleModel?: string | null;
}

/** Кто нажал в KEPwise — уходит заголовком `X-Actor` в журнал Telematic. */
export interface HostActor {
  userId: string;
  email: string;
}

/**
 * `X-Actor: <user_id>|<почта>` — только ASCII (спек, решение 7): нелатинский
 * символ в заголовке ломает fetch и журнал Telematic. Имя сюда не кладём, оно
 * живёт в журнале KEPwise.
 */
export function actorHeader(actor: HostActor): string {
  const ascii = (s: string) => s.replace(/[^\x21-\x7e]/g, "");
  return `${ascii(actor.userId)}|${ascii(actor.email)}`.slice(0, 200);
}

// ─── Память процесса: когда KEPgeo отвечал в последний раз ──────────────────

let lastOkAt: string | null = null;

/** ISO времени последнего удачного ответа `/h1`; null — в этом процессе связи ещё не было. */
export function hostLastOkAt(): string | null {
  return lastOkAt;
}

/** Только для тестов. */
export function resetHostMemory(): void {
  lastOkAt = null;
}

// ─── Разбор ответов: чего нет — того нет, но тип строгий ────────────────────

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const bool = (v: unknown): boolean | null => (typeof v === "boolean" ? v : null);
const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});

function parsePassport(raw: unknown): HostPassport {
  const p = rec(raw);
  const s = rec(p.scheduler);
  return {
    version: str(p.version),
    rooms: num(p.rooms),
    devices: num(p.devices),
    online: num(p.online),
    scheduler: { running: bool(s.running), lastRunAt: str(s.lastRunAt) },
    lastPositionAt: str(p.lastPositionAt),
  };
}

function parseKey(raw: unknown): HostRoomKey | null {
  const k = rec(raw);
  const id = typeof k.id === "number" || typeof k.id === "string" ? k.id : null;
  if (id === null) return null;
  return { id, name: str(k.name), createdAt: str(k.createdAt), lastUsedAt: str(k.lastUsedAt) };
}

function parseRoom(raw: unknown): HostRoom | null {
  const r = rec(raw);
  const id = num(r.id);
  if (id === null) return null;
  return {
    id,
    name: str(r.name) ?? `#${id}`,
    contact: str(r.contact),
    kepwiseOrgId: str(r.kepwiseOrgId),
    deviceLimit: num(r.deviceLimit),
    userLimit: num(r.userLimit),
    expiresAt: str(r.expiresAt),
    disabled: r.disabled === true,
    canBlock: bool(r.canBlock),
    lastSeen: str(r.lastSeen),
    createdAt: str(r.createdAt),
    devices: num(r.devices),
    users: num(r.users),
    keys: Array.isArray(r.keys) ? r.keys.map(parseKey).filter((k): k is HostRoomKey => k !== null) : [],
  };
}

function parseDevice(raw: unknown): HostDevice | null {
  const d = rec(raw);
  const id = num(d.id);
  const imei = str(d.imei) ?? (typeof d.imei === "number" ? String(d.imei) : null);
  if (id === null || !imei) return null;
  return {
    id,
    imei,
    name: str(d.name),
    plate: str(d.plate),
    model: str(d.model),
    brand: str(d.brand),
    vehicleModel: str(d.vehicleModel),
    roomId: num(d.roomId),
    roomName: str(d.roomName),
    vehicleId: str(d.vehicleId),
    status: str(d.status),
    lastUpdate: str(d.lastUpdate),
    relay: bool(d.relay),
    blockedByScheduleAt: str(d.blockedByScheduleAt),
  };
}

function parseUnknown(raw: unknown): HostUnknownDevice | null {
  const u = rec(raw);
  const imei = str(u.imei) ?? (typeof u.imei === "number" ? String(u.imei) : null);
  if (!imei) return null;
  return { imei, lastSeen: str(u.lastSeen) ?? str(u.lastSeenAt), protocol: str(u.protocol), hits: num(u.hits) ?? num(u.count) ?? num(u.attempts) };
}

function parseJournal(raw: unknown, i: number): HostJournalEntry {
  const j = rec(raw);
  const details = rec(j.details);
  return {
    id: String(j.id ?? `${str(j.at) ?? str(j.ts) ?? ""}#${i}`),
    at: str(j.at) ?? str(j.ts) ?? str(j.createdAt),
    actor: str(j.actor),
    action: str(j.action) ?? str(j.event),
    roomId: num(j.roomId) ?? num(details.roomId),
    deviceId: num(j.deviceId) ?? num(details.deviceId),
    imei: str(j.imei) ?? str(details.imei),
    message: str(j.message) ?? str(j.detail),
  };
}

/** Массив из ответа: либо сам ответ, либо поле с таким именем. */
function arrayOf(raw: unknown, field: string): unknown[] {
  if (Array.isArray(raw)) return raw;
  const v = rec(raw)[field];
  return Array.isArray(v) ? v : [];
}

// ─── Клиент ─────────────────────────────────────────────────────────────────

export interface KepgeoHostClient {
  passport(): Promise<HostPassport>;
  listRooms(): Promise<HostRoom[]>;
  createRoom(input: CreateRoomInput): Promise<HostRoom>;
  updateRoom(roomId: number, patch: UpdateRoomInput): Promise<HostRoom>;
  disableRoom(roomId: number): Promise<void>;
  enableRoom(roomId: number): Promise<void>;
  issueKey(roomId: number, name: string): Promise<{ id: number | string; key: string }>;
  revokeKey(roomId: number, keyId: number | string): Promise<void>;
  listDevices(): Promise<HostDevice[]>;
  registerDevice(input: RegisterDeviceInput): Promise<HostDevice>;
  updateDevice(deviceId: number, patch: UpdateDeviceInput): Promise<HostDevice>;
  assignDevice(deviceId: number, input: { roomId: number; plate: string }): Promise<HostDevice>;
  unassignDevice(deviceId: number): Promise<HostDevice>;
  unblockDevice(deviceId: number): Promise<{ relay: boolean | null; queued: boolean }>;
  deleteDevice(deviceId: number): Promise<void>;
  listUnknown(): Promise<HostUnknownDevice[]>;
  journal(range: { since: string; until?: string }): Promise<HostJournalEntry[]>;
}

export interface KepgeoHostOptions {
  key: string;
  actor: HostActor;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  /** Часы — для теста памяти «последний удачный ответ». */
  now?: () => Date;
}

/** Адрес `/h1`: env `KEPGEO_HOST_BASE_URL` (тот же allow-list, что у фирмы) или адрес по умолчанию. */
export function resolveHostBaseUrl(raw: string | undefined = process.env.KEPGEO_HOST_BASE_URL): string {
  const value = (raw ?? "").trim().replace(/\/+$/, "");
  if (!value) return KEPGEO_HOST_DEFAULT_URL;
  if (!validKepgeoBaseUrl(value)) throw new KepgeoHostError("kgHostBadUrl");
  return value;
}

export function createKepgeoHost(opts: KepgeoHostOptions): KepgeoHostClient {
  const base = resolveHostBaseUrl(opts.baseUrl ?? process.env.KEPGEO_HOST_BASE_URL);
  const key = opts.key.trim();
  const doFetch = opts.fetchImpl ?? fetch;
  const now = opts.now ?? (() => new Date());
  const actor = actorHeader(opts.actor);

  async function call<T = unknown>(method: "GET" | "POST" | "PUT" | "DELETE", path: string, body?: unknown): Promise<T> {
    // Проверяется до запроса: без ключа ходить некуда, а пустой заголовок
    // выглядел бы у той стороны как попытка подбора (и считался бы по IP).
    if (!key) throw new KepgeoHostError("kgHostNoKey");
    const headers: Record<string, string> = {
      authorization: `Bearer ${key}`,
      accept: "application/json",
    };
    // `X-Actor` — на записи; Telematic без него отвечает 400 (§ 4/5).
    if (method !== "GET") headers["x-actor"] = actor;
    if (body !== undefined) headers["content-type"] = "application/json";
    let res: Response;
    try {
      res = await doFetch(`${base}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(KEPGEO_HOST_TIMEOUT_MS),
      });
    } catch {
      // Таймаут, DNS, отказ соединения — для кабинета всё это «нет связи».
      throw new KepgeoHostError("kgHostNoLink");
    }
    let payload: unknown = null;
    const text = await res.text().catch(() => "");
    if (text) {
      try {
        payload = JSON.parse(text);
      } catch {
        payload = null;
      }
    }
    if (!res.ok) throw errorFor(res.status, payload);
    lastOkAt = now().toISOString();
    return payload as T;
  }

  function errorFor(status: number, payload: unknown): KepgeoHostError {
    const reason = normalizeReason(rec(payload).reason);
    switch (status) {
      case 400:
        return new KepgeoHostError("kgHostBadInput", status, reason);
      case 401:
      case 403:
        return new KepgeoHostError("kgHostUnauthorized", status, reason);
      case 404:
        return new KepgeoHostError("kgHostNotFound", status, reason);
      case 409:
        return new KepgeoHostError(reasonToCode(reason), status, reason);
      case 429:
        return new KepgeoHostError("kgHostRateLimit", status, reason);
      case 504:
        return new KepgeoHostError("kgHostUnconfirmed", status, reason);
      default:
        return new KepgeoHostError("kgHostServerError", status, reason);
    }
  }

  const roomOrThrow = (raw: unknown): HostRoom => {
    const room = parseRoom(rec(raw).room ?? raw);
    if (!room) throw new KepgeoHostError("kgHostBadAnswer");
    return room;
  };
  const deviceOrThrow = (raw: unknown): HostDevice => {
    const device = parseDevice(rec(raw).device ?? raw);
    if (!device) throw new KepgeoHostError("kgHostBadAnswer");
    return device;
  };

  return {
    passport: async () => parsePassport(await call("GET", "/h1/passport")),
    listRooms: async () =>
      arrayOf(await call("GET", "/h1/rooms"), "rooms").map(parseRoom).filter((r): r is HostRoom => r !== null),
    createRoom: async (input) => roomOrThrow(await call("POST", "/h1/rooms", input)),
    updateRoom: async (roomId, patch) => roomOrThrow(await call("PUT", `/h1/rooms/${roomId}`, patch)),
    disableRoom: async (roomId) => {
      await call("POST", `/h1/rooms/${roomId}/disable`);
    },
    enableRoom: async (roomId) => {
      await call("POST", `/h1/rooms/${roomId}/enable`);
    },
    issueKey: async (roomId, name) => {
      const raw = rec(await call("POST", `/h1/rooms/${roomId}/keys`, { name }));
      const id = typeof raw.id === "number" || typeof raw.id === "string" ? raw.id : null;
      const secret = str(raw.key);
      if (id === null || !secret) throw new KepgeoHostError("kgHostBadAnswer");
      return { id, key: secret };
    },
    revokeKey: async (roomId, keyId) => {
      await call("DELETE", `/h1/rooms/${roomId}/keys/${encodeURIComponent(String(keyId))}`);
    },
    listDevices: async () =>
      arrayOf(await call("GET", "/h1/devices"), "devices").map(parseDevice).filter((d): d is HostDevice => d !== null),
    registerDevice: async (input) =>
      deviceOrThrow(await call("POST", "/h1/devices", { model: "FMC150", ...input })),
    updateDevice: async (deviceId, patch) => deviceOrThrow(await call("PUT", `/h1/devices/${deviceId}`, patch)),
    assignDevice: async (deviceId, input) => deviceOrThrow(await call("POST", `/h1/devices/${deviceId}/assign`, input)),
    unassignDevice: async (deviceId) => deviceOrThrow(await call("POST", `/h1/devices/${deviceId}/unassign`)),
    unblockDevice: async (deviceId) => {
      const raw = rec(await call("POST", `/h1/devices/${deviceId}/unblock`));
      return { relay: bool(raw.relay), queued: raw.queued === true };
    },
    deleteDevice: async (deviceId) => {
      await call("DELETE", `/h1/devices/${deviceId}`);
    },
    listUnknown: async () =>
      arrayOf(await call("GET", "/h1/unknown"), "unknown").map(parseUnknown).filter((u): u is HostUnknownDevice => u !== null),
    journal: async ({ since, until }) => {
      // Telematic по умолчанию режет 500 строк — команды /v1 тоже пишутся сюда, за 30 дней их больше.
      const q = new URLSearchParams({ since, limit: "5000" });
      if (until) q.set("until", until);
      return arrayOf(await call("GET", `/h1/journal?${q.toString()}`), "entries").map(parseJournal);
    },
  };
}

/**
 * Клиент с ключом из кабинета владельца (`KEPGEO_HOST_KEY`: platform_secrets →
 * env). Без ключа — `kgHostNoKey`: кабинет объясняет, куда его вставить.
 */
export async function kepgeoHost(actor: HostActor): Promise<KepgeoHostClient> {
  const key = await getSecret("KEPGEO_HOST_KEY");
  if (!key) throw new KepgeoHostError("kgHostNoKey");
  return createKepgeoHost({ key, actor });
}

import "server-only";
import { connect, constants, type ClientHttp2Session } from "node:http2";
import { createPrivateKey, sign, type KeyObject } from "node:crypto";
import type { ApnsEnv } from "./apns-rules";

// Отправитель APNs (нативный push iOS). Ключ .p8 и идентификаторы заводит владелец
// в Vercel (APNS_KEY_ID, APNS_TEAM_ID, APNS_PRIVATE_KEY — Sensitive). Тема
// (`apns-topic`) — константа: опечатка в env дала бы отказ Apple на каждое устройство.
// Нет хотя бы одного — APNs выключен целиком и тихо (одно предупреждение на процесс).
// Ключ и токены устройств в лог не попадают.

export interface ApnsConfig {
  keyId: string;
  teamId: string;
  key: KeyObject;
}

/** Bundle ID приложения KEPwise — тема всех уведомлений APNs. */
export const APNS_TOPIC = "de.kepwise.app";

const HOSTS: Record<ApnsEnv, string> = {
  production: "api.push.apple.com",
  sandbox: "api.sandbox.push.apple.com",
};
const REQUEST_TIMEOUT_MS = 10_000;
/** Соединение, простоявшее дольше, мог молча убить NAT или заморозка инстанса — открываем новое. */
const SESSION_IDLE_MS = 3 * 60 * 1000;
/** Apple велит обновлять токен не чаще раза в 20 минут и не реже раза в час. */
const JWT_TTL_MS = 50 * 60 * 1000;

let warned = false;
// Разбор ключа — один раз на набор env (оболочка зовёт apnsConfig на каждой странице).
let memo: { raw: string; cfg: ApnsConfig | null } | null = null;

/** Key ID и Team ID — 10 знаков; кавычки, пробелы и переносы при вставке в Vercel срезаются. */
export function cleanAppleId(raw: string | undefined): string {
  return (raw ?? "").replace(/["'\s]/g, "").toUpperCase();
}

export function apnsConfig(): ApnsConfig | null {
  const keyId = cleanAppleId(process.env.APNS_KEY_ID);
  const teamId = cleanAppleId(process.env.APNS_TEAM_ID);
  const rawKey = process.env.APNS_PRIVATE_KEY?.trim() ?? "";
  const raw = JSON.stringify([keyId, teamId, rawKey]);
  if (memo && memo.raw === raw) return memo.cfg;
  const cfg = readApnsConfig(keyId, teamId, rawKey);
  memo = { raw, cfg };
  return cfg;
}

function readApnsConfig(keyId: string, teamId: string, rawKey: string): ApnsConfig | null {
  if (!keyId || !teamId || !rawKey) {
    if (!warned) {
      warned = true;
      console.warn("[push] APNS_KEY_ID / APNS_TEAM_ID / APNS_PRIVATE_KEY не заданы — APNs выключен");
    }
    return null;
  }
  const key = parseApnsKey(rawKey);
  if (!key) {
    if (!warned) {
      warned = true;
      console.warn(`[push] APNS_PRIVATE_KEY не читается как ключ — APNs выключен (${describeKeyShape(rawKey)})`);
    }
    return null;
  }
  return { keyId, teamId, key };
}

/**
 * Ключ .p8 в любом виде, в каком его вставляют в Vercel: многострочный PEM,
 * PEM с буквальными «\n», одной строкой без переносов, в кавычках, только
 * base64-тело без строк BEGIN/END. Тело PKCS#8 собирается заново по 64 знака.
 */
export function parseApnsKey(raw: string): KeyObject | null {
  const body = raw
    .trim()
    .replace(/^["']+|["']+$/g, "")
    .replace(/\\n/g, "\n")
    .replace(/-----(BEGIN|END)[A-Z ]*-----/g, "")
    .replace(/[^A-Za-z0-9+/=]/g, "");
  if (body.length < 40) return null;
  const pem = `-----BEGIN PRIVATE KEY-----\n${body.match(/.{1,64}/g)!.join("\n")}\n-----END PRIVATE KEY-----\n`;
  try {
    const key = createPrivateKey(pem);
    return key.asymmetricKeyType === "ec" ? key : null;
  } catch {
    return null;
  }
}

/** Что не так с ключом — без самого ключа: длина и есть ли строки BEGIN/END. */
function describeKeyShape(raw: string): string {
  const hasBegin = /-----BEGIN/.test(raw);
  const hasEnd = /-----END/.test(raw);
  return `длина ${raw.length}, BEGIN ${hasBegin ? "есть" : "нет"}, END ${hasEnd ? "есть" : "нет"}, переносов ${(raw.match(/\n/g) ?? []).length}`;
}

const b64url = (b: Buffer | string) => Buffer.from(b).toString("base64url");

let jwtCache: { id: string; token: string; at: number } | null = null;

/** Токен провайдера ES256, кеш на 50 минут. */
export function apnsProviderToken(cfg: Pick<ApnsConfig, "keyId" | "teamId" | "key">): string {
  const now = Date.now();
  const id = `${cfg.keyId}:${cfg.teamId}`;
  if (jwtCache && jwtCache.id === id && now - jwtCache.at < JWT_TTL_MS) return jwtCache.token;
  const head = b64url(JSON.stringify({ alg: "ES256", kid: cfg.keyId }));
  const claims = b64url(JSON.stringify({ iss: cfg.teamId, iat: Math.floor(now / 1000) }));
  const sig = sign("sha256", Buffer.from(`${head}.${claims}`), { key: cfg.key, dsaEncoding: "ieee-p1363" });
  const token = `${head}.${claims}.${b64url(sig)}`;
  jwtCache = { id, token, at: now };
  return token;
}

/** Apple отверг наш токен провайдера (истёк, отозван, часы) — следующий запрос подпишет новый. */
const PROVIDER_TOKEN_REASONS = new Set(["ExpiredProviderToken", "InvalidProviderToken"]);

// Подмена адреса и таймаута — только для тестов (локальный h2c-сервер).
let testTransport: { authority: string; timeoutMs: number } | null = null;

/** Только для тестов. */
export function setApnsTransportForTests(t: { authority: string; timeoutMs: number } | null): void {
  testTransport = t;
}

/** Только для тестов. */
export function resetApnsCachesForTests(): void {
  jwtCache = null;
  warned = false;
  memo = null;
  for (const e of sessions.values()) e.session.destroy();
  sessions.clear();
  testTransport = null;
}

const sessions = new Map<string, { session: ClientHttp2Session; lastUsed: number }>();

function dropSession(host: string, s?: ClientHttp2Session): void {
  const e = sessions.get(host);
  if (!e || (s && e.session !== s)) return;
  sessions.delete(host);
  if (!e.session.destroyed) e.session.destroy();
}

function sessionFor(host: string): ClientHttp2Session {
  const now = Date.now();
  const existing = sessions.get(host);
  if (existing && !existing.session.closed && !existing.session.destroyed && now - existing.lastUsed < SESSION_IDLE_MS) {
    existing.lastUsed = now;
    return existing.session;
  }
  if (existing) dropSession(host);
  const s = connect(testTransport?.authority ?? `https://${host}`);
  const drop = () => {
    const e = sessions.get(host);
    if (e && e.session === s) sessions.delete(host);
  };
  s.on("error", drop);
  s.on("close", drop);
  s.on("goaway", drop);
  s.unref(); // простаивающее соединение не держит процесс
  sessions.set(host, { session: s, lastUsed: now });
  return s;
}

/**
 * Одно уведомление на одно устройство. Никогда не бросает: сеть и таймаут —
 * `{status: null}`, дальше решает `classifyApnsResponse`.
 */
export function sendApns(
  token: string,
  env: ApnsEnv,
  body: object,
  opts: { collapseId: string; priority: 5 | 10; ttlSeconds: number },
): Promise<{ status: number | null; reason: string | null }> {
  return new Promise((resolve) => {
    const cfg = apnsConfig();
    if (!cfg) return resolve({ status: null, reason: null });
    let settled = false;
    const done = (r: { status: number | null; reason: string | null }) => {
      if (settled) return;
      settled = true;
      resolve(r);
    };
    try {
      const host = HOSTS[env];
      const session = sessionFor(host);
      const req = session.request({
        [constants.HTTP2_HEADER_METHOD]: "POST",
        [constants.HTTP2_HEADER_PATH]: `/3/device/${token}`,
        authorization: `bearer ${apnsProviderToken(cfg)}`,
        "apns-topic": APNS_TOPIC,
        "apns-push-type": "alert",
        "apns-priority": String(opts.priority),
        "apns-expiration": String(Math.floor(Date.now() / 1000) + opts.ttlSeconds),
        "apns-collapse-id": opts.collapseId.slice(0, 64),
        "content-type": "application/json",
      });
      req.setTimeout(testTransport?.timeoutMs ?? REQUEST_TIMEOUT_MS, () => {
        // Молчащее соединение считаем мёртвым: следующая отправка откроет новое.
        dropSession(host, session);
        done({ status: null, reason: null });
      });
      let status: number | null = null;
      const chunks: Buffer[] = [];
      req.on("response", (h) => {
        status = Number(h[constants.HTTP2_HEADER_STATUS]) || null;
      });
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        let reason: string | null = null;
        try {
          const j = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { reason?: unknown };
          if (typeof j.reason === "string") reason = j.reason;
        } catch {
          // 200 приходит с пустым телом
        }
        // Иначе кешированный токен отвергался бы все оставшиеся до 50 минут.
        if (status === 403 && reason !== null && PROVIDER_TOKEN_REASONS.has(reason)) {
          jwtCache = null;
          // Идентификаторы, не секреты: по ним видно, тот ли ключ и та ли команда в Vercel.
          console.error(
            `[push] apns ${reason}: kid=${cfg.keyId} iss=${cfg.teamId} host=${host} — проверь в Apple Developer → Keys: ключ ${cfg.keyId} существует, не отозван, у него включён APNs и окружение Production (или Sandbox & Production)`,
          );
        }
        done({ status, reason });
      });
      req.on("error", () => done({ status: null, reason: null }));
      req.end(JSON.stringify(body));
    } catch {
      done({ status: null, reason: null });
    }
  });
}

import "server-only";
import { connect, constants, type ClientHttp2Session } from "node:http2";
import { createPrivateKey, sign, type KeyObject } from "node:crypto";
import type { ApnsEnv } from "./apns-rules";

// Отправитель APNs (нативный push iOS). Ключ .p8 и идентификаторы заводит владелец
// в Vercel (APNS_KEY_ID, APNS_TEAM_ID, APNS_PRIVATE_KEY — Sensitive, APNS_BUNDLE_ID).
// Нет хотя бы одного — APNs выключен целиком и тихо (одно предупреждение на процесс).
// Ключ и токены устройств в лог не попадают.

export interface ApnsConfig {
  keyId: string;
  teamId: string;
  key: KeyObject;
  bundleId: string;
}

const HOSTS: Record<ApnsEnv, string> = {
  production: "api.push.apple.com",
  sandbox: "api.sandbox.push.apple.com",
};
const REQUEST_TIMEOUT_MS = 10_000;
/** Apple велит обновлять токен не чаще раза в 20 минут и не реже раза в час. */
const JWT_TTL_MS = 50 * 60 * 1000;

let warned = false;

export function apnsConfig(): ApnsConfig | null {
  const keyId = process.env.APNS_KEY_ID?.trim() ?? "";
  const teamId = process.env.APNS_TEAM_ID?.trim() ?? "";
  const rawKey = process.env.APNS_PRIVATE_KEY?.trim() ?? "";
  const bundleId = process.env.APNS_BUNDLE_ID?.trim() ?? "";
  if (!keyId || !teamId || !rawKey || !bundleId) {
    if (!warned) {
      warned = true;
      console.warn("[push] APNS_KEY_ID / APNS_TEAM_ID / APNS_PRIVATE_KEY / APNS_BUNDLE_ID не заданы — APNs выключен");
    }
    return null;
  }
  try {
    // Vercel нередко отдаёт многострочный ключ с буквальными «\n».
    const key = createPrivateKey(rawKey.replace(/\\n/g, "\n"));
    return { keyId, teamId, key, bundleId };
  } catch {
    if (!warned) {
      warned = true;
      console.warn("[push] APNS_PRIVATE_KEY не читается как ключ — APNs выключен");
    }
    return null;
  }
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

/** Только для тестов. */
export function resetApnsCachesForTests(): void {
  jwtCache = null;
  warned = false;
}

const sessions = new Map<string, ClientHttp2Session>();

function sessionFor(host: string): ClientHttp2Session {
  const existing = sessions.get(host);
  if (existing && !existing.closed && !existing.destroyed) return existing;
  const s = connect(`https://${host}`);
  const drop = () => {
    if (sessions.get(host) === s) sessions.delete(host);
  };
  s.on("error", drop);
  s.on("close", drop);
  s.on("goaway", drop);
  s.unref(); // простаивающее соединение не держит процесс
  sessions.set(host, s);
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
      const req = sessionFor(host).request({
        [constants.HTTP2_HEADER_METHOD]: "POST",
        [constants.HTTP2_HEADER_PATH]: `/3/device/${token}`,
        authorization: `bearer ${apnsProviderToken(cfg)}`,
        "apns-topic": cfg.bundleId,
        "apns-push-type": "alert",
        "apns-priority": String(opts.priority),
        "apns-expiration": String(Math.floor(Date.now() / 1000) + opts.ttlSeconds),
        "apns-collapse-id": opts.collapseId.slice(0, 64),
        "content-type": "application/json",
      });
      req.setTimeout(REQUEST_TIMEOUT_MS, () => {
        req.close(constants.NGHTTP2_CANCEL);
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
        done({ status, reason });
      });
      req.on("error", () => done({ status: null, reason: null }));
      req.end(JSON.stringify(body));
    } catch {
      done({ status: null, reason: null });
    }
  });
}

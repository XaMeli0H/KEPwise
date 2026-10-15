// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { generateKeyPairSync, verify } from "node:crypto";
import { createServer, type Http2Server } from "node:http2";
import type { AddressInfo } from "node:net";
import { apnsConfig, apnsProviderToken, resetApnsCachesForTests, sendApns, setApnsTransportForTests } from "./apns-server";

const ENV = ["APNS_KEY_ID", "APNS_TEAM_ID", "APNS_PRIVATE_KEY", "APNS_BUNDLE_ID"] as const;
const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();

function setEnv(key = pem) {
  process.env.APNS_KEY_ID = "KEY1234567";
  process.env.APNS_TEAM_ID = "TEAM123456";
  process.env.APNS_PRIVATE_KEY = key;
  process.env.APNS_BUNDLE_ID = "de.kepwise.app";
}

beforeEach(() => {
  resetApnsCachesForTests();
  for (const k of ENV) delete process.env[k];
});
afterEach(() => {
  vi.restoreAllMocks();
  for (const k of ENV) delete process.env[k];
});

describe("apnsConfig", () => {
  it("без env — null и одно предупреждение", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(apnsConfig()).toBeNull();
    expect(apnsConfig()).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
  });
  it("читает ключ, в том числе с буквальными \\n", () => {
    setEnv(pem.trim().replace(/\n/g, "\\n"));
    const cfg = apnsConfig();
    expect(cfg?.bundleId).toBe("de.kepwise.app");
    expect(cfg?.key.asymmetricKeyType).toBe("ec");
  });
  it("битый ключ — null", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    setEnv("not a key");
    expect(apnsConfig()).toBeNull();
  });
});

describe("apnsProviderToken", () => {
  it("kid в заголовке, подпись проверяется, кеш 50 минут", () => {
    setEnv();
    const cfg = apnsConfig()!;
    const t0 = 1_800_000_000_000;
    const now = vi.spyOn(Date, "now").mockReturnValue(t0);
    const token = apnsProviderToken(cfg);
    const [h, c, s] = token.split(".");
    expect(JSON.parse(Buffer.from(h, "base64url").toString())).toEqual({ alg: "ES256", kid: "KEY1234567" });
    expect(JSON.parse(Buffer.from(c, "base64url").toString())).toEqual({ iss: "TEAM123456", iat: t0 / 1000 });
    expect(
      verify("sha256", Buffer.from(`${h}.${c}`), { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(s, "base64url")),
    ).toBe(true);

    now.mockReturnValue(t0 + 49 * 60_000);
    expect(apnsProviderToken(cfg)).toBe(token);
    now.mockReturnValue(t0 + 51 * 60_000);
    expect(apnsProviderToken(cfg)).not.toBe(token);
  });
});

describe("sendApns (локальный h2c-сервер)", () => {
  let server: Http2Server;
  let sessionsSeen = 0;
  let mode: "silent" | "gone" = "silent";

  beforeEach(async () => {
    sessionsSeen = 0;
    server = createServer((req, res) => {
      req.resume();
      if (mode === "gone") {
        res.writeHead(410, { "content-type": "application/json" });
        res.end(JSON.stringify({ reason: "Unregistered" }));
      }
    });
    server.on("session", () => sessionsSeen++);
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    setApnsTransportForTests({ authority: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, timeoutMs: 150 });
    setEnv();
  });
  afterEach(async () => {
    resetApnsCachesForTests();
    await new Promise((r) => server.close(r));
  });

  const opts = { collapseId: "t", priority: 10 as const, ttlSeconds: 60 };

  it("молчащий сервер: status null в срок, следующая отправка — новая сессия", async () => {
    mode = "silent";
    const t0 = Date.now();
    expect(await sendApns("a".repeat(64), "production", {}, opts)).toEqual({ status: null, reason: null });
    expect(Date.now() - t0).toBeLessThan(2000);
    expect(sessionsSeen).toBe(1);
    await sendApns("a".repeat(64), "production", {}, opts);
    expect(sessionsSeen).toBe(2);
  });

  it("410 Unregistered разбирается", async () => {
    mode = "gone";
    expect(await sendApns("a".repeat(64), "production", {}, opts)).toEqual({ status: 410, reason: "Unregistered" });
  });
});

describe("apnsConfig — память", () => {
  it("два вызова с теми же env — ключ разобран один раз (тот же объект)", () => {
    setEnv();
    const a = apnsConfig();
    const b = apnsConfig();
    expect(a).not.toBeNull();
    expect(b).toBe(a);
  });
  it("env сменился — конфиг перечитан", () => {
    setEnv();
    const a = apnsConfig();
    process.env.APNS_BUNDLE_ID = "de.kepwise.other";
    const b = apnsConfig();
    expect(b).not.toBe(a);
    expect(b?.bundleId).toBe("de.kepwise.other");
  });
});

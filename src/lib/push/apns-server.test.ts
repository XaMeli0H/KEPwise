// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { generateKeyPairSync, verify } from "node:crypto";
import { createServer, type Http2Server } from "node:http2";
import type { AddressInfo } from "node:net";
import { apnsConfig, apnsProviderToken, cleanAppleId, parseApnsKey, resetApnsCachesForTests, sendApns, setApnsTransportForTests } from "./apns-server";

const ENV = ["APNS_KEY_ID", "APNS_TEAM_ID", "APNS_PRIVATE_KEY", "APNS_BUNDLE_ID"] as const;
// APNS_BUNDLE_ID в списке — чтобы убедиться, что он больше ни на что не влияет.
const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();

function setEnv(key = pem) {
  process.env.APNS_KEY_ID = "KEY1234567";
  process.env.APNS_TEAM_ID = "TEAM123456";
  process.env.APNS_PRIVATE_KEY = key;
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
  it("хватает трёх переменных (тема — константа)", () => {
    setEnv();
    expect(process.env.APNS_BUNDLE_ID).toBeUndefined();
    expect(apnsConfig()).not.toBeNull();
  });
  it("без env — null и одно предупреждение", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(apnsConfig()).toBeNull();
    expect(apnsConfig()).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
  });
  it("читает ключ, в том числе с буквальными \\n", () => {
    setEnv(pem.trim().replace(/\n/g, "\\n"));
    const cfg = apnsConfig();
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
  let mode: "silent" | "gone" | "ok" | "expired" = "silent";
  let seen: Record<string, unknown>[] = [];

  beforeEach(async () => {
    sessionsSeen = 0;
    seen = [];
    server = createServer((req, res) => {
      req.resume();
      seen.push({ ...req.headers });
      if (mode === "gone") {
        res.writeHead(410, { "content-type": "application/json" });
        res.end(JSON.stringify({ reason: "Unregistered" }));
      } else if (mode === "ok") {
        res.writeHead(200);
        res.end();
      } else if (mode === "expired") {
        res.writeHead(403, { "content-type": "application/json" });
        res.end(JSON.stringify({ reason: "ExpiredProviderToken" }));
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

  it("тема — константа de.kepwise.app, без APNS_BUNDLE_ID", async () => {
    mode = "ok";
    process.env.APNS_BUNDLE_ID = "de.kepwise.typo";
    expect(await sendApns("a".repeat(64), "production", {}, opts)).toEqual({ status: 200, reason: null });
    expect(seen[0]["apns-topic"]).toBe("de.kepwise.app");
  });

  it("403 ExpiredProviderToken — кеш JWT сброшен, следующий запрос с новым токеном", async () => {
    mode = "expired";
    await sendApns("a".repeat(64), "production", {}, opts);
    mode = "ok";
    await sendApns("a".repeat(64), "production", {}, opts);
    expect(seen).toHaveLength(2);
    expect(seen[1].authorization).not.toBe(seen[0].authorization);
  });

  it("обычный ответ кеш JWT не сбрасывает", async () => {
    mode = "ok";
    await sendApns("a".repeat(64), "production", {}, opts);
    await sendApns("a".repeat(64), "production", {}, opts);
    expect(seen[1].authorization).toBe(seen[0].authorization);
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
    process.env.APNS_TEAM_ID = "OTHER12345";
    const b = apnsConfig();
    expect(b).not.toBe(a);
    expect(b?.teamId).toBe("OTHER12345");
  });
});

describe("parseApnsKey — ключ в любом виде вставки", () => {
  const body = pem.replace(/-----(BEGIN|END) PRIVATE KEY-----/g, "").replace(/\s+/g, "");
  const cases: [string, string][] = [
    ["многострочный PEM", pem],
    ["буквальные \\n", pem.trim().replace(/\n/g, "\\n")],
    ["одной строкой через пробелы", pem.trim().replace(/\n/g, " ")],
    ["без переносов вовсе", pem.trim().replace(/\n/g, "")],
    ["в двойных кавычках", `"${pem.trim()}"`],
    ["только base64-тело", body],
    ["тело с переносами CRLF", pem.replace(/\n/g, "\r\n")],
  ];
  it.each(cases)("%s → ключ EC", (_name, raw) => {
    expect(parseApnsKey(raw)?.asymmetricKeyType).toBe("ec");
  });
  it("мусор → null", () => {
    expect(parseApnsKey("не ключ")).toBeNull();
    expect(parseApnsKey("A".repeat(200))).toBeNull();
  });
  it("RSA вместо ключа Apple → null", () => {
    const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    expect(parseApnsKey(rsa)).toBeNull();
  });
  it("предупреждение подсказывает форму, но не содержит ключа", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    setEnv("-----BEGIN PRIVATE KEY----- обрезано");
    expect(apnsConfig()).toBeNull();
    const msg = String(warn.mock.calls[0][0]);
    expect(msg).toMatch(/BEGIN есть, END нет/);
    expect(msg).not.toContain("обрезано");
  });
});

describe("cleanAppleId", () => {
  it("срезает кавычки, пробелы и переносы, приводит к верхнему регистру", () => {
    expect(cleanAppleId(' "sq59844s66"\n ')).toBe("SQ59844S66");
    expect(cleanAppleId("JL5G3GQ6ZB")).toBe("JL5G3GQ6ZB");
    expect(cleanAppleId(undefined)).toBe("");
  });
});

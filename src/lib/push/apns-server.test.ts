// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { generateKeyPairSync, verify } from "node:crypto";
import { apnsConfig, apnsProviderToken, resetApnsCachesForTests } from "./apns-server";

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

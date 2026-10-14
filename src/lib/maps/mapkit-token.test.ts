import { generateKeyPairSync, verify } from "node:crypto";
import { describe, expect, it } from "vitest";
import { MAPKIT_TOKEN_TTL_S, mapkitKeyFromEnv, signMapkitToken } from "./mapkit-token";

const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();

describe("mapkit token", () => {
  it("ES256-подпись проверяется открытым ключом, поля — те, что ждёт Apple", () => {
    const key = { teamId: "TEAM123456", keyId: "KEY1234567", privateKeyPem: pem };
    const token = signMapkitToken(key, "https://kepwise.de", 1_000);
    const [h, b, s] = token.split(".");
    expect(JSON.parse(Buffer.from(h, "base64url").toString())).toEqual({ alg: "ES256", kid: "KEY1234567", typ: "JWT" });
    expect(JSON.parse(Buffer.from(b, "base64url").toString())).toEqual({
      iss: "TEAM123456",
      iat: 1_000,
      exp: 1_000 + MAPKIT_TOKEN_TTL_S,
      origin: "https://kepwise.de",
    });
    const ok = verify("sha256", Buffer.from(`${h}.${b}`), { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(s, "base64url"));
    expect(ok).toBe(true);
  });

  it("без любой из трёх переменных карта не настроена", () => {
    const full = { APPLE_MAPKIT_TEAM_ID: "T", APPLE_MAPKIT_KEY_ID: "K", APPLE_MAPKIT_PRIVATE_KEY_B64: Buffer.from(pem).toString("base64") };
    expect(mapkitKeyFromEnv(full)?.privateKeyPem).toBe(pem);
    for (const k of Object.keys(full)) expect(mapkitKeyFromEnv({ ...full, [k]: "" })).toBeNull();
  });
});

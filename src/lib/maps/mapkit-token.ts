// Токен MapKit JS (Apple Maps на сайте): JWT, подписанный ключом из кабинета
// Apple Developer (Keys → «KEPwise MapKit», служба Maps). Ключ живёт только на
// сервере — в env APPLE_MAPKIT_PRIVATE_KEY_B64 (содержимое .p8 в base64, одной
// строкой), рядом APPLE_MAPKIT_KEY_ID и APPLE_MAPKIT_TEAM_ID.
//
// Токен короткий и привязан к адресу страницы (`origin`): чужой сайт им наш
// лимит Apple не потратит, а истёкший MapKit сам попросит заново.
import { createPrivateKey, sign } from "node:crypto";

export const MAPKIT_TOKEN_TTL_S = 30 * 60;

export interface MapkitKey {
  teamId: string;
  keyId: string;
  /** PEM ключа (.p8). */
  privateKeyPem: string;
}

/** Ключ из env; null — карта на этом окружении не настроена. */
export function mapkitKeyFromEnv(env: Record<string, string | undefined> = process.env): MapkitKey | null {
  const teamId = env.APPLE_MAPKIT_TEAM_ID?.trim();
  const keyId = env.APPLE_MAPKIT_KEY_ID?.trim();
  const b64 = env.APPLE_MAPKIT_PRIVATE_KEY_B64?.trim();
  if (!teamId || !keyId || !b64) return null;
  return { teamId, keyId, privateKeyPem: Buffer.from(b64, "base64").toString("utf8") };
}

const b64url = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");

export function signMapkitToken(key: MapkitKey, origin: string, nowS = Math.floor(Date.now() / 1000)): string {
  const head = b64url({ alg: "ES256", kid: key.keyId, typ: "JWT" });
  const body = b64url({ iss: key.teamId, iat: nowS, exp: nowS + MAPKIT_TOKEN_TTL_S, origin });
  // ES256 в JWT — подпись r‖s по 32 байта, не DER (ieee-p1363).
  const sig = sign("sha256", Buffer.from(`${head}.${body}`), {
    key: createPrivateKey(key.privateKeyPem),
    dsaEncoding: "ieee-p1363",
  }).toString("base64url");
  return `${head}.${body}.${sig}`;
}

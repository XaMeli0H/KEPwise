import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import type { TrackerOdometer } from "./odometer-prefill";

export const SNAPSHOT_TTL_MS = 24 * 3_600_000;

function derivedKey(): Buffer {
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceKey) throw new Error("SUPABASE_SERVICE_ROLE_KEY is not set");
  return createHmac("sha256", serviceKey).update("odometer-snapshot-v1").digest();
}

function mac(payload: string): Buffer {
  return createHmac("sha256", derivedKey()).update(payload).digest();
}

export function signSnapshot(
  vehicleId: string,
  reading: TrackerOdometer,
  now: number = Date.now(),
): string {
  const payload = Buffer.from(
    JSON.stringify({ v: vehicleId, k: reading.km, a: reading.at, i: now }),
  ).toString("base64url");
  return `${payload}.${mac(payload).toString("base64url")}`;
}

export function verifySnapshot(
  token: string | null | undefined,
  vehicleId: string,
  now: number = Date.now(),
): TrackerOdometer | null {
  if (!token) return null;
  try {
    const parts = token.split(".");
    if (parts.length !== 2) return null;
    const [payload, sig] = parts;
    const expected = mac(payload);
    const given = Buffer.from(sig, "base64url");
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
    const d = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (d.v !== vehicleId) return null;
    if (typeof d.k !== "number" || typeof d.a !== "string" || typeof d.i !== "number") return null;
    if (now - d.i > SNAPSHOT_TTL_MS) return null;
    return { km: d.k, at: d.a };
  } catch {
    return null;
  }
}

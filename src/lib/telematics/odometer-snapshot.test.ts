import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { SNAPSHOT_TTL_MS, signSnapshot, verifySnapshot } from "./odometer-snapshot";

const reading = { km: 152310, at: "2026-10-17T08:00:00.000Z" };
const NOW = 1_800_000_000_000;
let saved: string | undefined;

beforeEach(() => {
  saved = process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.SUPABASE_SERVICE_ROLE_KEY = "k";
});
afterEach(() => {
  if (saved === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  else process.env.SUPABASE_SERVICE_ROLE_KEY = saved;
});

describe("odometer snapshot", () => {
  it("round-trip", () => {
    const t = signSnapshot("v1", reading, NOW);
    expect(verifySnapshot(t, "v1", NOW + 1000)).toEqual(reading);
  });
  it("другая машина -> null", () => {
    expect(verifySnapshot(signSnapshot("v1", reading, NOW), "v2", NOW)).toBeNull();
  });
  it("просрочен -> null", () => {
    const t = signSnapshot("v1", reading, NOW);
    expect(verifySnapshot(t, "v1", NOW + SNAPSHOT_TTL_MS + 1)).toBeNull();
    expect(verifySnapshot(t, "v1", NOW + SNAPSHOT_TTL_MS)).toEqual(reading);
  });
  it("испорчен -> null", () => {
    const t = signSnapshot("v1", reading, NOW);
    const bad = t.slice(0, -2) + (t.endsWith("A") ? "B" : "A") + t.slice(-1);
    expect(verifySnapshot(bad, "v1", NOW)).toBeNull();
    const [p, s] = t.split(".");
    const bad2 = (p[0] === "A" ? "B" : "A") + p.slice(1) + "." + s;
    expect(verifySnapshot(bad2, "v1", NOW)).toBeNull();
  });
  it("пустой -> null", () => {
    expect(verifySnapshot(undefined, "v1", NOW)).toBeNull();
    expect(verifySnapshot(null, "v1", NOW)).toBeNull();
    expect(verifySnapshot("", "v1", NOW)).toBeNull();
    expect(verifySnapshot("abc", "v1", NOW)).toBeNull();
  });
  it("без ключа", () => {
    const t = signSnapshot("v1", reading, NOW);
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    expect(() => signSnapshot("v1", reading, NOW)).toThrow();
    expect(verifySnapshot(t, "v1", NOW)).toBeNull();
  });
});

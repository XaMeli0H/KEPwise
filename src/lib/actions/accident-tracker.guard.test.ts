// Место ДТП по трекеру (30.09): точка по времени ДТП, улица — не обязательна,
// без трекера и без точки — словами; права KEPgeo проверяет firmContext.
import { afterEach, describe, expect, it, vi } from "vitest";

const call = vi.fn();
const firmContext = vi.fn(async () => ({ call }));
let row: Record<string, unknown> | null = null;

vi.mock("@/lib/incidents/lookup-server", () => ({
  requireIncidentsEdit: async () => ({ organization: { id: "org1", timezone: "Europe/Berlin" } }),
}));
vi.mock("@/lib/telematics/kepgeo-guard", () => ({
  firmContext: (...a: unknown[]) => firmContext(...(a as [])),
  toActionError: (e: unknown) => e,
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({ select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: row }) }) }) }) }),
  }),
}));

const { accidentPlaceFromTracker } = await import("./accident-tracker");

afterEach(() => {
  vi.clearAllMocks();
  row = null;
});

const code = async (p: Promise<unknown>) => p.then(() => "ok", (e: { digest?: string; message?: string }) => e.digest ?? e.message);

describe("accidentPlaceFromTracker", () => {
  it("машина без трекера — accTrackerNone, провайдер не спрошен", async () => {
    expect(await code(accidentPlaceFromTracker({ vehicleId: "v1", momentIso: "2026-09-29T10:00:00Z" }))).toBe("accTrackerNone");
    expect(call).not.toHaveBeenCalled();
  });

  it("точка трека по времени ДТП и улица по ней; момент из формы — в поясе фирмы", async () => {
    row = { external_id: "veh_7", plate: "B-KW 7", lat: 1, lon: 1, fixed_at: "2026-09-20T00:00:00Z" };
    call.mockImplementation(async (method: string, path: string) =>
      method === "GET"
        ? { status: 200, body: { points: [{ lat: 52.51, lon: 13.4, fixTime: "2026-09-29T08:09:00Z" }, { lat: 52.6, lon: 13.5, fixTime: "2026-09-29T08:30:00Z" }] } }
        : { status: 200, body: { addresses: ["Friedrichstraße 10, 10117 Berlin"] } },
    );
    // 10:13 по Берлину = 08:13 UTC.
    const r = await accidentPlaceFromTracker({ vehicleId: "v1", moment: "2026-09-29T10:13" });
    expect(r).toMatchObject({ lat: 52.51, lon: 13.4, deltaMin: -4, address: "Friedrichstraße 10, 10117 Berlin", plate: "B-KW 7" });
    expect(call.mock.calls[0][1]).toContain("/v1/vehicles/veh_7/track?since=2026-09-29T08%3A03%3A00.000Z");
    expect(firmContext).toHaveBeenCalledWith("view", expect.any(Number));
  });

  it("геокодер молчит — координаты всё равно отдаются, улица null", async () => {
    row = { external_id: "veh_7", plate: "B-KW 7", lat: 1, lon: 1, fixed_at: null };
    call.mockImplementation(async (method: string) => {
      if (method === "POST") throw new Error("down");
      return { status: 200, body: { points: [{ lat: 52.51, lon: 13.4, fixTime: "2026-09-29T08:13:00Z" }] } };
    });
    const r = await accidentPlaceFromTracker({ vehicleId: "v1", momentIso: "2026-09-29T08:13:00Z" });
    expect(r).toMatchObject({ lat: 52.51, deltaMin: 0, address: null });
  });

  it("в треке пусто и текущая точка далеко от момента — accTrackerNoPoint", async () => {
    row = { external_id: "veh_7", plate: "B-KW 7", lat: 52, lon: 13, fixed_at: "2026-09-29T12:00:00Z" };
    call.mockResolvedValue({ status: 200, body: { points: [] } });
    expect(await code(accidentPlaceFromTracker({ vehicleId: "v1", momentIso: "2026-09-29T08:13:00Z" }))).toBe("accTrackerNoPoint");
  });

  it("без права на KEPgeo — отказ firmContext доходит до человека", async () => {
    firmContext.mockRejectedValueOnce(Object.assign(new Error("Forbidden"), { digest: "Forbidden" }));
    expect(await code(accidentPlaceFromTracker({ vehicleId: "v1", momentIso: "2026-09-29T08:13:00Z" }))).toBe("Forbidden");
  });
});

// Push о нехватке вещей после обхода (10.12): шлём только за свежий последний
// обход и не повторяем ту же нехватку на каждом следующем обходе.
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/push/send-server", () => ({ sendPushToUsers: async () => new Set() }));

const { missingToPush, missingPushPayload } = await import("./missing-push-server");

const full = { fire_extinguisher: true, cargo_net: true, driver_folder: true };
const round = (id: string, inspected_on: string, equipment: Record<string, boolean>) => ({
  id,
  vehicle_id: "v1",
  inspected_on,
  equipment,
  origin: null,
});

describe("missingToPush", () => {
  const today = "2026-12-10";

  it("свежий обход без сетки — шлём", () => {
    const s = missingToPush([round("r1", "2026-12-10", { ...full, cargo_net: false })], "v1", "r1", today);
    expect(s?.items).toEqual(["cargo_net"]);
  });

  it("всё на месте — молчим", () => {
    expect(missingToPush([round("r1", "2026-12-10", full)], "v1", "r1", today)).toBeNull();
  });

  it("обход задним числом старше недели — молчим", () => {
    expect(missingToPush([round("r1", "2026-11-01", { ...full, driver_folder: false })], "v1", "r1", today)).toBeNull();
  });

  it("внесённый обход не последний (есть новее) — молчим", () => {
    const rounds = [round("r2", "2026-12-10", full), round("r1", "2026-12-09", { ...full, cargo_net: false })];
    expect(missingToPush(rounds, "v1", "r1", today)).toBeNull();
  });

  it("та же нехватка второй раз — тот же ключ серии (повтор отсечёт журнал)", () => {
    const miss = { ...full, cargo_net: false };
    const first = missingToPush([round("r1", "2026-12-09", miss)], "v1", "r1", today);
    const second = missingToPush([round("r2", "2026-12-10", miss), round("r1", "2026-12-09", miss)], "v1", "r2", today);
    expect(second?.seriesStartId).toBe(first?.seriesStartId);
  });
});

describe("missingPushPayload", () => {
  it("номер машины и вещи, тап — карточка обхода в локации машины", () => {
    const p = missingPushPayload("ru", { id: "dep-S", name: "Süd" }, "B-KW 1", "v1", {
      items: ["fire_extinguisher", "driver_folder"],
      seriesStartId: "r1",
      latestId: "r1",
    });
    expect(p.body).toContain("B-KW 1");
    expect(p.body.toLowerCase()).toContain("огнетушитель");
    expect(p.url).toBe(`/locations/open?org=dep-S&to=${encodeURIComponent("/inspection/v1")}`);
  });
});

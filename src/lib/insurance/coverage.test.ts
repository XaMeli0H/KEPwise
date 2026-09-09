import { describe, expect, it } from "vitest";
import { coverageForVehicle, currentPremium, premiumPerYear, type PolicyLite } from "./coverage";

const policy = (over: Partial<PolicyLite>): PolicyLite => ({
  id: "p-1",
  scope: "company",
  vehicle_id: null,
  kind: "betriebshaftpflicht",
  status: "active",
  ...over,
});

describe("чем застрахована машина", () => {
  it("свой полис машины важнее флотского", () => {
    // Отдельный полис заводят как раз тогда, когда машина выбивается из флота.
    const own = policy({ id: "own", scope: "vehicle", vehicle_id: "veh-1", kind: "kfz_vollkasko" });
    const fleet = policy({ id: "fleet", scope: "fleet", kind: "kfz_haftpflicht" });
    expect(coverageForVehicle([fleet, own], "veh-1")?.id).toBe("own");
  });

  it("нет своего — берётся флотский", () => {
    const fleet = policy({ id: "fleet", scope: "fleet", kind: "kfz_haftpflicht" });
    const found = coverageForVehicle([fleet], "veh-1");
    expect(found?.id).toBe("fleet");
    expect(found?.scope).toBe("fleet");
  });

  it("чужой полис машины не подходит", () => {
    const other = policy({ id: "other", scope: "vehicle", vehicle_id: "veh-9", kind: "kfz_vollkasko" });
    expect(coverageForVehicle([other], "veh-1")).toBeNull();
  });

  it("полисы фирмы машину не покрывают", () => {
    expect(coverageForVehicle([policy({ kind: "cyber" })], "veh-1")).toBeNull();
  });

  it("расторгнутый полис не считается покрытием", () => {
    const dead = policy({ id: "dead", scope: "fleet", kind: "kfz_haftpflicht", status: "cancelled" });
    expect(coverageForVehicle([dead], "veh-1")).toBeNull();
  });

  it("ничего нет — так и говорим", () => {
    expect(coverageForVehicle([], "veh-1")).toBeNull();
  });
});

describe("взнос", () => {
  const rows = [
    { valid_from: "2024-01-01", amount: 1000, period: "year" as const },
    { valid_from: "2026-01-01", amount: 1400, period: "year" as const },
    { valid_from: "2025-01-01", amount: 1200, period: "year" as const },
  ];

  it("берёт последний по дате, а не последний внесённый", () => {
    expect(currentPremium(rows)?.amount).toBe(1400);
  });

  it("истории нет — взноса нет", () => {
    expect(currentPremium([])).toBeNull();
  });

  it("приводит к году, чтобы сравнивать разные периоды", () => {
    expect(premiumPerYear({ amount: 100, period: "month" })).toBe(1200);
    expect(premiumPerYear({ amount: 300, period: "quarter" })).toBe(1200);
    expect(premiumPerYear({ amount: 600, period: "half_year" })).toBe(1200);
    expect(premiumPerYear({ amount: 1200, period: "year" })).toBe(1200);
  });
});

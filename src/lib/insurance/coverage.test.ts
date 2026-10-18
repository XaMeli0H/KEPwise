import { describe, expect, it } from "vitest";
import { coverageForVehicle, currentPremium, displayStatus, premiumPerYear, type PolicyLite } from "./coverage";

const TODAY = "2026-10-18";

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
    expect(coverageForVehicle([fleet, own], "veh-1", TODAY)?.id).toBe("own");
  });

  it("нет своего — берётся флотский", () => {
    const fleet = policy({ id: "fleet", scope: "fleet", kind: "kfz_haftpflicht" });
    const found = coverageForVehicle([fleet], "veh-1", TODAY);
    expect(found?.id).toBe("fleet");
    expect(found?.scope).toBe("fleet");
  });

  it("чужой полис машины не подходит", () => {
    const other = policy({ id: "other", scope: "vehicle", vehicle_id: "veh-9", kind: "kfz_vollkasko" });
    expect(coverageForVehicle([other], "veh-1", TODAY)).toBeNull();
  });

  it("полисы фирмы машину не покрывают", () => {
    expect(coverageForVehicle([policy({ kind: "cyber" })], "veh-1", TODAY)).toBeNull();
  });

  it("расторгнутый полис не считается покрытием", () => {
    const dead = policy({ id: "dead", scope: "fleet", kind: "kfz_haftpflicht", status: "cancelled" });
    expect(coverageForVehicle([dead], "veh-1", TODAY)).toBeNull();
  });

  it("ничего нет — так и говорим", () => {
    expect(coverageForVehicle([], "veh-1", TODAY)).toBeNull();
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

describe("coverageForVehicle: сроки", () => {
  const base = { kind: "kfz_haftpflicht", status: "active" as const };
  const today = "2026-09-09";

  it("истёкший полис не считается покрытием, даже если статус ещё «активен»", () => {
    // Статус меняют руками (или не меняют), а дата — факт.
    const policies = [
      { ...base, id: "old", scope: "vehicle" as const, vehicle_id: "v1", expires_on: "2026-09-01" },
    ];
    expect(coverageForVehicle(policies, "v1", today)).toBeNull();
  });

  it("из двух полисов машины берёт тот, что действует дольше", () => {
    const policies = [
      { ...base, id: "old", scope: "vehicle" as const, vehicle_id: "v1", expires_on: "2026-10-01" },
      { ...base, id: "new", scope: "vehicle" as const, vehicle_id: "v1", expires_on: "2027-10-01" },
    ];
    expect(coverageForVehicle(policies, "v1", today)?.id).toBe("new");
  });

  it("свой истёк — показываем флотский, а не пустоту", () => {
    const policies = [
      { ...base, id: "own", scope: "vehicle" as const, vehicle_id: "v1", expires_on: "2026-08-01" },
      { ...base, id: "fleet", scope: "fleet" as const, vehicle_id: null, expires_on: "2027-01-01" },
    ];
    expect(coverageForVehicle(policies, "v1", today)?.id).toBe("fleet");
  });

  it("бессрочный полис покрывает, но уступает полису с датой", () => {
    const undated = { ...base, id: "undated", scope: "vehicle" as const, vehicle_id: "v1", expires_on: null };
    expect(coverageForVehicle([undated], "v1", today)?.id).toBe("undated");
    const dated = { ...base, id: "dated", scope: "vehicle" as const, vehicle_id: "v1", expires_on: "2027-01-01" };
    expect(coverageForVehicle([undated, dated], "v1", today)?.id).toBe("dated");
  });
});

describe("displayStatus", () => {
  it("истёкший вчера полис не активен, что бы ни лежало в колонке", () => {
    expect(displayStatus({ status: "active", expires_on: "2026-09-13" }, "2026-09-14")).toBe("expired");
  });

  it("последний день действия ещё покрывает", () => {
    expect(displayStatus({ status: "active", expires_on: "2026-09-14" }, "2026-09-14")).toBe("active");
  });

  it("бессрочный остаётся активным", () => {
    expect(displayStatus({ status: "active", expires_on: null }, "2026-09-14")).toBe("active");
  });

  it("расторгнутый не воскресает и не становится истёкшим", () => {
    expect(displayStatus({ status: "cancelled", expires_on: "2026-09-13" }, "2026-09-14")).toBe("cancelled");
  });
});

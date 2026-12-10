import { describe, expect, it } from "vitest";
import { liftsToTop, missingByVehicle, missingInRound, missingKey, vehicleIssues, worstTone } from "./attention";

const FULL = { fire_extinguisher: true, cargo_net: true, driver_folder: true, warning_triangle: true };
const round = (id: string, equipment: Record<string, unknown> | null, vehicle_id = "v1", origin?: string) => ({
  id,
  vehicle_id,
  equipment,
  origin,
});

describe("missingInRound", () => {
  it("всё отмечено — пусто", () => {
    expect(missingInRound(FULL)).toEqual([]);
  });
  it("нет ключа = не отмечено; порядок — огнетушитель, сетка, папка", () => {
    expect(missingInRound({ cargo_net: false })).toEqual(["fire_extinguisher", "cargo_net", "driver_folder"]);
    expect(missingInRound(null)).toHaveLength(3);
  });
  it("остальные вещи обхода не тревожат (№733)", () => {
    expect(missingInRound({ ...FULL, warning_triangle: false, first_aid_kit: false })).toEqual([]);
  });
});

describe("missingByVehicle", () => {
  it("смотрит только последний обход; полный последний — машины нет", () => {
    const m = missingByVehicle([round("r2", FULL), round("r1", { fire_extinguisher: true })]);
    expect(m.size).toBe(0);
  });
  it("машина без обходов — ничего (№732)", () => {
    expect(missingByVehicle([]).size).toBe(0);
  });
  it("перенос из связанной фирмы обходом не считается", () => {
    const m = missingByVehicle([round("t", {}, "v1", "transfer"), round("r1", FULL)]);
    expect(m.size).toBe(0);
  });
  it("тот же набор подряд — серия с первого обхода; полный обход её обрывает", () => {
    const noNet = { ...FULL, cargo_net: false };
    const m = missingByVehicle([round("r4", noNet), round("r3", noNet), round("r2", FULL), round("r1", noNet)]);
    expect(m.get("v1")).toEqual({ items: ["cargo_net"], seriesStartId: "r3", latestId: "r4" });
  });
  it("набор изменился — новая серия и новый ключ", () => {
    const noNet = { ...FULL, cargo_net: false };
    const noNetFolder = { ...noNet, driver_folder: false };
    const before = missingByVehicle([round("r1", noNet)]).get("v1")!;
    const after = missingByVehicle([round("r2", noNetFolder), round("r1", noNet)]).get("v1")!;
    expect(after.seriesStartId).toBe("r2");
    expect(missingKey("v1", after)).not.toBe(missingKey("v1", before));
    expect(missingKey("v1", after)).toBe("miss:v1:cargo_net,driver_folder:r2");
  });
  it("машины не смешиваются", () => {
    const m = missingByVehicle([round("a", FULL, "v1"), round("b", {}, "v2")]);
    expect([...m.keys()]).toEqual(["v2"]);
  });
});

describe("vehicleIssues", () => {
  const today = "2026-12-10";
  it("TÜV: жёлтое за 30 дней, красное за 7, вне окна — ничего", () => {
    expect(vehicleIssues({ missing: null, fxDue: null, huDue: "2027-02-01", today })).toEqual([]);
    expect(vehicleIssues({ missing: null, fxDue: null, huDue: "2027-01-05", today })[0]).toMatchObject({ kind: "hu", tone: "yellow", daysLeft: 26 });
    expect(vehicleIssues({ missing: null, fxDue: null, huDue: "2026-12-15", today })[0]).toMatchObject({ tone: "red" });
    expect(vehicleIssues({ missing: null, fxDue: null, huDue: "2026-12-01", today })[0]).toMatchObject({ tone: "red", daysLeft: -9 });
  });
  it("красное раньше жёлтого", () => {
    const list = vehicleIssues({ missing: ["cargo_net"], fxDue: "2026-12-31", huDue: "2027-01-05", today });
    expect(list.map((i) => i.kind)).toEqual(["missing", "hu", "fx"]);
    expect(worstTone(list)).toBe("red");
  });
  it("наверх — нехватка и истёкшие сроки, «скоро» — нет", () => {
    expect(liftsToTop(vehicleIssues({ missing: null, fxDue: null, huDue: "2026-12-15", today }))).toBe(false);
    expect(liftsToTop(vehicleIssues({ missing: null, fxDue: null, huDue: "2026-12-09", today }))).toBe(true);
    expect(liftsToTop(vehicleIssues({ missing: ["driver_folder"], fxDue: null, huDue: null, today }))).toBe(true);
    expect(worstTone([])).toBeNull();
  });
});

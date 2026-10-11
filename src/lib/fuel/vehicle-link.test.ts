import { describe, expect, it } from "vitest";
import { fuelVehicleHref, vehicleHref } from "./vehicle-link";
import type { SessionContext } from "@/types/database";

// Спек 2026-10-11, § 4.1: топливной карточки `/fuel/<id>` больше нет — ссылка на машину
// есть только там, где автопарк точно пустит; иначе номер остаётся текстом (null).
describe("куда ведёт машина с экрана топлива", () => {
  const base = { vehicleId: "v1", vehicleOrgId: "depot-a", hereOrgId: "depot-a", canOpenFleet: true };

  it("своя локация и право автопарка — карточка автопарка", () => {
    expect(fuelVehicleHref(base)).toBe("/fleet/v1");
  });

  it("машина другой локации — ссылки нет, даже с правом автопарка", () => {
    expect(fuelVehicleHref({ ...base, vehicleOrgId: "depot-b" })).toBeNull();
  });

  it("своя локация без права «Автопарк»/«Мастерская» — ссылки нет", () => {
    expect(fuelVehicleHref({ ...base, canOpenFleet: false })).toBeNull();
  });

  it("локация машины неизвестна — ссылки нет, а не отказ автопарка", () => {
    expect(fuelVehicleHref({ ...base, vehicleOrgId: null })).toBeNull();
  });

  it("ни при каких входах адрес не ведёт на убранную /fuel/<id>", () => {
    for (const canOpenFleet of [true, false]) {
      for (const vehicleOrgId of ["depot-a", "depot-b", null]) {
        expect(fuelVehicleHref({ ...base, canOpenFleet, vehicleOrgId }) ?? "").not.toContain("/fuel/");
      }
    }
  });

  it("id экранируется: адрес не собирается из мусора", () => {
    expect(fuelVehicleHref({ ...base, vehicleId: "a/b" })).toBe("/fleet/a%2Fb");
  });
});

// Спек 2026-10-11, § 4.1: номер машины — ссылка, только если человек может её открыть.
describe("номер машины ссылкой — только тому, кто её откроет", () => {
  const session = (access: Record<string, string>) =>
    ({
      isPlatformAdmin: false,
      organization: { id: "depot-a" },
      membership: { is_owner: false, module_access: access },
    }) as unknown as SessionContext;
  const here = { id: "v1", organization_id: "depot-a" };

  it("право «Топливо» без «Автопарка» — ссылки нет", () => {
    expect(vehicleHref(session({ fuel: "edit" }), here)).toBeNull();
  });

  it("«Автопарк» и машина другой локации — ссылки нет", () => {
    expect(vehicleHref(session({ fleet: "view" }), { id: "v1", organization_id: "depot-b" })).toBeNull();
  });

  it("«Автопарк» и своя локация — карточка автопарка", () => {
    expect(vehicleHref(session({ fleet: "view" }), here)).toBe("/fleet/v1");
  });

  it("«Мастерская» открывает ту же карточку", () => {
    expect(vehicleHref(session({ maintenance: "view" }), here)).toBe("/fleet/v1");
  });

  it("сессия без организации — ссылки нет", () => {
    expect(vehicleHref({ ...session({ fleet: "edit" }), organization: null } as unknown as SessionContext, here)).toBeNull();
  });
});

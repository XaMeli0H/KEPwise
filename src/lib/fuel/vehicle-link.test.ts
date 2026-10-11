import { describe, expect, it } from "vitest";
import { fuelVehicleHref, isVehicleHere, vehicleHref } from "./vehicle-link";
import type { SessionContext } from "@/types/database";

// Решение владельца 2 (06.10): переход из топлива в машину одного депо, потом другого —
// без отказов и подмены локации. Автопарк открывается только там, где он точно пустит.
describe("куда ведёт машина с экрана топлива", () => {
  const base = { vehicleId: "v1", vehicleOrgId: "depot-a", hereOrgId: "depot-a", canOpenFleet: true };

  it("своя локация и право автопарка — карточка автопарка", () => {
    expect(fuelVehicleHref(base)).toBe("/fleet/v1");
  });

  it("машина другой локации — топливная карточка, даже с правом автопарка", () => {
    expect(fuelVehicleHref({ ...base, vehicleOrgId: "depot-b" })).toBe("/fuel/v1");
  });

  it("своя локация без права «Автопарк»/«Мастерская» — топливная карточка", () => {
    expect(fuelVehicleHref({ ...base, canOpenFleet: false })).toBe("/fuel/v1");
  });

  it("локация машины неизвестна — топливная карточка, а не отказ автопарка", () => {
    expect(fuelVehicleHref({ ...base, vehicleOrgId: null })).toBe("/fuel/v1");
  });

  it("id экранируется: адрес не собирается из мусора", () => {
    expect(fuelVehicleHref({ ...base, vehicleId: "a/b", canOpenFleet: false })).toBe("/fuel/a%2Fb");
  });

  it("месяц и пробег — только в локации машины", () => {
    expect(isVehicleHere("depot-a", "depot-a")).toBe(true);
    expect(isVehicleHere("depot-b", "depot-a")).toBe(false);
    expect(isVehicleHere(null, "depot-a")).toBe(false);
  });
});

// Спек 2026-10-11, § 4.1: номер машины — ссылка, только если человек может её открыть.
// Иначе номер остаётся текстом: старая топливная карточка `/fuel/<id>` уходит.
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

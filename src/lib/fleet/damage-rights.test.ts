import { describe, expect, it } from "vitest";
import { canRecordVehicleDamage, canViewVehicleDamage } from "@/lib/fleet/damage-rights";
import type { SessionContext } from "@/types/database";

const base: SessionContext = {
  userId: "u1",
  email: "a@b.c",
  profile: null,
  membership: null,
  organization: { id: "org1" } as SessionContext["organization"],
  isPlatformAdmin: false,
  observerMode: false,
  supportMode: false,
  supportExpiresAt: null,
  billing: null,
  company: null,
  depots: [],
  companies: [],
  scope: { all: false, eligible: false },
};

const member = (module_access: Record<string, string>) =>
  ({
    ...base,
    membership: { organization_id: "org1", is_owner: false, module_access, is_active: true },
  }) as unknown as SessionContext;

describe("кто вносит повреждения из карточки машины", () => {
  it("автопарк на запись — да", () => {
    expect(canRecordVehicleDamage(member({ fleet: "edit" }))).toBe(true);
  });
  it("только осмотры на запись, автопарк на просмотр — да", () => {
    expect(canRecordVehicleDamage(member({ fleet: "view", inspection: "edit" }))).toBe(true);
  });
  it("мастерская без автопарка и осмотров — нет (экран её не пустит)", () => {
    expect(canRecordVehicleDamage(member({ fleet: "view", maintenance: "edit" }))).toBe(false);
  });
  it("просмотр автопарка — нет", () => {
    expect(canRecordVehicleDamage(member({ fleet: "view", inspection: "view" }))).toBe(false);
  });
  it("подписка только на чтение закрывает вход даже с правом записи", () => {
    const ro = {
      ...member({ fleet: "edit", inspection: "edit" }),
      billing: { accessLevel: "read_only" },
    } as unknown as SessionContext;
    expect(canRecordVehicleDamage(ro)).toBe(false);
  });
});

describe("кто видит повреждения и акт (28.09)", () => {
  it("просмотр автопарка — видит", () => {
    expect(canViewVehicleDamage(member({ fleet: "view" }))).toBe(true);
  });
  it("просмотр осмотров без автопарка — видит", () => {
    expect(canViewVehicleDamage(member({ inspection: "view" }))).toBe(true);
  });
  it("мастерская без автопарка и осмотров — не видит", () => {
    expect(canViewVehicleDamage(member({ maintenance: "edit" }))).toBe(false);
  });
  it("подписка только на чтение просмотр не закрывает", () => {
    const ro = { ...member({ fleet: "edit" }), billing: { accessLevel: "read_only" } } as unknown as SessionContext;
    expect(canViewVehicleDamage(ro)).toBe(true);
    expect(canRecordVehicleDamage(ro)).toBe(false);
  });
});

describe("кнопка и экран не расходятся", () => {
  it("акт (PDF) отдаётся по просмотру, а не по праву изменять", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync("src/app/(app)/fleet/[id]/damage/report/[reportId]/route.ts", "utf8");
    expect(src).toMatch(/!hasModuleAccess\(session, "inspection"\) && !hasModuleAccess\(session, "fleet"\)/);
    expect(src).not.toMatch(/!canEditModule\(session, "inspection"\) && !canEditModule\(session, "fleet"\)/);
  });
  it("экран повреждений пускает зрителя только для чтения", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync("src/app/(app)/fleet/[id]/damage/page.tsx", "utf8");
    expect(src).toMatch(/const canView = hasModuleAccess\(session, "inspection"\) \|\| hasModuleAccess\(session, "fleet"\);/);
    expect(src).toMatch(/readOnly=\{readOnly\}/);
  });

  it("гард /fleet/[id]/damage пускает те же два права", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync("src/app/(app)/fleet/[id]/damage/page.tsx", "utf8");
    expect(src).toMatch(
      /const canFleet = canEditModule\(session, "inspection"\) \|\| canEditModule\(session, "fleet"\);/,
    );
  });
});

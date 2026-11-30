import { describe, expect, it } from "vitest";
import { homePath, homePathFor } from "./home";
import type { SessionContext } from "@/types/database";

describe("homePathFor", () => {
  it("автопарк — в первую очередь", () => {
    expect(homePathFor((m) => ["fleet", "fuel"].includes(m))).toBe("/fleet");
  });
  it("только топливо — в карты, не в автопарк", () => {
    expect(homePathFor((m) => m === "fuel")).toBe("/cards/registry");
  });
  it("только мастерская — в мастерскую", () => {
    expect(homePathFor((m) => m === "maintenance")).toBe("/workshop");
  });
  it("без модулей — в инструменты, никогда не в /fleet и не в /login", () => {
    expect(homePathFor(() => false)).toBe("/tools");
  });
});

describe("homePath: только «Инвентарь»", () => {
  it("человек с inventory: view попадает в /inventory, а не в /tools", () => {
    const session = {
      isPlatformAdmin: false,
      organization: { id: "org1" },
      membership: { organization_id: "org1", is_owner: false, module_access: { inventory: "view" } },
    } as unknown as SessionContext;
    expect(homePath(session)).toBe("/inventory");
  });
  it("автопарк по-прежнему впереди", () => {
    expect(homePathFor((m) => ["fleet", "inventory"].includes(m))).toBe("/fleet");
  });
});

describe("homePathFor: только «Рабочее время»", () => {
  it("человек с одним worktime попадает в /worktime, а не в /tools", () => {
    expect(homePathFor((m) => m === "worktime")).toBe("/worktime");
  });
});

describe("homePathFor: «Сотрудники» первыми (решение владельца №261)", () => {
  it("право «Персонал» вместе с автопарком — в «Сотрудники»", () => {
    expect(homePathFor((m) => ["fleet", "hr"].includes(m))).toBe("/employees");
  });
});

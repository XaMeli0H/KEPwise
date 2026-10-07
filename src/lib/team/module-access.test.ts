import { describe, it, expect } from "vitest";
import { MODULES, MODULE_HELP, normalizeViewOnly, summarizeAccess, VIEW_ONLY_MODULES } from "./module-access";
import { MODULE_KEYS, RESPONSIBILITY_CATEGORIES } from "@/types/database";
import type { ModuleAccess } from "@/types/database";

describe("summarizeAccess", () => {
  it("владелец — всегда полный доступ, что бы ни лежало в module_access", () => {
    expect(summarizeAccess({}, true)).toEqual({ key: "ownerFullAccess", count: 0 });
    expect(summarizeAccess({ fleet: "edit" }, true)).toEqual({ key: "ownerFullAccess", count: 0 });
  });

  it("пустой доступ", () => {
    expect(summarizeAccess({}, false)).toEqual({ key: "noModuleAccess", count: 0 });
  });

  it("считает прикладные модули независимо от уровня", () => {
    expect(summarizeAccess({ fleet: "view", claims: "edit" }, false)).toEqual({
      key: "moduleAccessCount",
      count: 2,
    });
  });

  // Ключевая тонкость: ai/ai_usage/admin — не прикладные модули.
  // У ai вдобавок инвертированная семантика (нет ключа = разрешено,
  // "none" = запрещено), поэтому считать его наравне с остальными нельзя.
  it("не считает admin, ai и ai_usage", () => {
    expect(summarizeAccess({ admin: "edit", ai_usage: "view" }, false)).toEqual({
      key: "noModuleAccess",
      count: 0,
    });
    expect(summarizeAccess({ ai: "none" }, false)).toEqual({ key: "noModuleAccess", count: 0 });
    expect(summarizeAccess({ fleet: "edit", admin: "edit", ai: "none" }, false)).toEqual({
      key: "moduleAccessCount",
      count: 1,
    });
  });

  it("игнорирует неизвестные ключи", () => {
    const strange = { whatever: "edit" } as unknown as ModuleAccess;
    expect(summarizeAccess(strange, false)).toEqual({ key: "noModuleAccess", count: 0 });
  });
});

describe("normalizeViewOnly", () => {
  it("понижает edit до view для reports", () => {
    expect(normalizeViewOnly({ reports: "edit" } as ModuleAccess)).toEqual({ reports: "view" });
  });

  it("view остаётся view", () => {
    expect(normalizeViewOnly({ reports: "view" } as ModuleAccess)).toEqual({ reports: "view" });
  });

  it("не трогает обычные модули с edit", () => {
    expect(normalizeViewOnly({ fleet: "edit", reports: "edit" } as ModuleAccess)).toEqual({
      fleet: "edit",
      reports: "view",
    });
  });

  it("пустой доступ остаётся пустым", () => {
    expect(normalizeViewOnly({})).toEqual({});
  });

  it("не создаёт ключ, которого не было", () => {
    const result = normalizeViewOnly({ fleet: "view" } as ModuleAccess);
    expect(Object.prototype.hasOwnProperty.call(result, "reports")).toBe(false);
  });

  it("покрывает каждый ключ VIEW_ONLY_MODULES", () => {
    for (const key of VIEW_ONLY_MODULES) {
      const input = { [key]: "edit" } as unknown as ModuleAccess;
      expect(normalizeViewOnly(input)).toEqual({ [key]: "view" });
    }
  });
});

describe("право inventory («Инвентарь», 223)", () => {
  it("есть в пикере прав сразу после мастерской", () => {
    expect(MODULES).toContain("inventory");
    expect(MODULES.indexOf("inventory")).toBe(MODULES.indexOf("maintenance") + 1);
  });

  it("у права есть подсказка «что открывает / чем рискуешь»", () => {
    expect(MODULE_HELP.inventory).toEqual({ opens: "helpInventoryOpens", risk: "helpInventoryRisk" });
  });

  it("знают и ModuleKey, и ответственные", () => {
    expect(MODULE_KEYS).toContain("inventory");
    expect(RESPONSIBILITY_CATEGORIES).toContain("inventory");
  });

  it("не только просмотр: правка нужна (списание, закрытие пересчёта)", () => {
    expect(VIEW_ONLY_MODULES.has("inventory")).toBe(false);
  });
});

describe("право worktime («Рабочее время», 232)", () => {
  it("есть в пикере прав", () => {
    expect(MODULES).toContain("worktime");
  });

  it("у права есть подсказка «что открывает / чем рискуешь»", () => {
    expect(MODULE_HELP.worktime).toEqual({ opens: "helpWorktimeOpens", risk: "helpWorktimeRisk" });
  });

  it("знает ModuleKey", () => {
    expect(MODULE_KEYS).toContain("worktime");
  });

  it("не только просмотр: правка нужна (часы дня, ставки)", () => {
    expect(VIEW_ONLY_MODULES.has("worktime")).toBe(false);
  });
});

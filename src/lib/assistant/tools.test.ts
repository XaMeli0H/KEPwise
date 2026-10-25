import { describe, it, expect } from "vitest";
import { GUIDE_LOOKUP_TOOL, filterTools, TOOLS, toolOffered, toolsForMode, toolsForUser } from "./tools";
import type { ModuleAccess } from "@/types/database";

const none: ModuleAccess = {};

describe("filterTools", () => {
  it("админ-байпас отдаёт весь реестр", () => {
    expect(filterTools(TOOLS, none, true)).toHaveLength(TOOLS.length);
  });

  it("без прав — пусто", () => {
    expect(filterTools(TOOLS, none, false)).toEqual([]);
  });

  it("view даёт чтение, но не запись", () => {
    const out = filterTools(TOOLS, { fleet: "view" }, false);
    expect(out.some((t) => t.name === "list_vehicles")).toBe(true);
    expect(out.some((t) => t.name === "propose_record_odometer")).toBe(false);
  });

  it("edit даёт инструменты своего модуля — чужие не подтекают", () => {
    const out = filterTools(TOOLS, { fuel: "edit" }, false);
    expect(out.some((t) => t.name === "list_fuel_audit_months")).toBe(true);
    expect(out.some((t) => t.name === "fuel_trends")).toBe(true);
    expect(out.some((t) => t.name === "list_employees")).toBe(false);
  });

  it("maintenance edit открывает запись ремонта", () => {
    const out = filterTools(TOOLS, { maintenance: "edit" }, false);
    expect(out.some((t) => t.name === "propose_add_repair")).toBe(true);
  });

  it("claims view даёт статистику жалоб, но не их регистрацию", () => {
    const out = filterTools(TOOLS, { claims: "view" }, false);
    expect(out.some((t) => t.name === "complaints_stats")).toBe(true);
    expect(out.some((t) => t.name === "propose_add_complaint")).toBe(false);
  });

  it("агрегат затрат скрыт без прав на топливо и ремонт (иначе RLS отдаст нули)", () => {
    expect(
      filterTools(TOOLS, { fleet: "edit" }, false).some((t) => t.name === "vehicle_costs_summary"),
    ).toBe(false);
    expect(
      filterTools(TOOLS, { fleet: "view", fuel: "view", maintenance: "view" }, false).some(
        (t) => t.name === "vehicle_costs_summary",
      ),
    ).toBe(true);
  });

  it("в реестре нет инструментов удаления/архива/прав", () => {
    for (const t of TOOLS) {
      expect(t.name).not.toMatch(/delete|archive|remove|member|secret|setting/i);
    }
  });

  it("у каждого инструмента корректная json-схема с описанием", () => {
    for (const t of TOOLS) {
      expect(t.description.length).toBeGreaterThan(10);
      expect(t.input_schema.type).toBe("object");
    }
  });
});

// «Водитель — якорь»: тур закрепляют за сотрудником, машина следует за ним.
// Ассистент писал vehicles.tour_id под правом scheduling, а RLS машин требует fleet —
// ноль строк и «Сохранено» (ночной QA 27.09, OPS H1). Инструмент убран насовсем.
describe("туры за машиной не закрепляются", () => {
  it("нет инструмента привязки тура к авто", () => {
    expect(TOOLS.some((t) => t.name === "propose_assign_tour")).toBe(false);
    expect(TOOLS.some((t) => /тур\S* к авто/i.test(t.description))).toBe(false);
  });
});

describe("guide_lookup", () => {
  it("есть у любого пользователя ассистента и один в режиме guide", () => {
    expect(toolsForUser({}, false).map((t) => t.name)).toContain("guide_lookup");
    expect(toolsForUser({ fleet: "view" }, false).map((t) => t.name)).toContain("guide_lookup");
    expect(toolsForMode("guide", { fleet: "edit", hr: "edit" }, true)).toEqual([GUIDE_LOOKUP_TOOL]);
    expect(toolsForMode("full", {}, true).length).toBeGreaterThan(5);
  });
  it("схема: query обязателен, limit 1..5", () => {
    expect(GUIDE_LOOKUP_TOOL.input_schema.required).toEqual(["query"]);
    expect(GUIDE_LOOKUP_TOOL.input_schema.properties).toHaveProperty("section");
  });
});

describe("toolOffered", () => {
  it("пускает только имена из набора, отправленного модели", () => {
    const guide = toolsForMode("guide", none, true);
    expect(toolOffered(guide, "guide_lookup")).toBe(true);
    expect(toolOffered(guide, "run_query")).toBe(false);
    expect(toolOffered(guide, "propose_add_repair")).toBe(false);
  });
});

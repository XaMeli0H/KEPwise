import { describe, it, expect } from "vitest";
import { filterTools, TOOLS } from "./tools";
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

  it("edit даёт и чтение, и запись модуля — чужие не подтекают", () => {
    const out = filterTools(TOOLS, { fuel: "edit" }, false);
    expect(out.some((t) => t.name === "list_fuel_overview")).toBe(true);
    expect(out.some((t) => t.name === "propose_add_fuel_entry")).toBe(true);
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

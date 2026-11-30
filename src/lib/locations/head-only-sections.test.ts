import { describe, expect, it } from "vitest";
import { closedSections, oneLocationSection } from "./head-only-sections";

describe("closedSections — кнопки локаций в «Hauptstandort»", () => {
  it("владелец и admin: edit — открыто всё", () => {
    expect(closedSections({ is_owner: true, module_access: null })).toEqual([]);
    expect(closedSections({ is_owner: false, module_access: { admin: "edit" } })).toEqual([]);
  });

  it("право только на жалобы — закрыты страховки и инциденты, открыты жалобы и «Операции»", () => {
    const closed = closedSections({ is_owner: false, module_access: { claims: "view" } })!;
    expect(closed).toContain("/insurance");
    expect(closed).toContain("/incidents");
    expect(closed).not.toContain("/complaints");
    expect(closed).not.toContain("/daily");
  });

  it("разделы без однозначного модуля не прячутся никогда", () => {
    const closed = closedSections({ is_owner: false, module_access: {} })!;
    for (const s of ["/maintenance", "/kepgeo", "/import", "/fleet/usage"]) expect(closed).not.toContain(s);
  });

  it("права в локации не знаем — не прячем ничего", () => {
    expect(closedSections(undefined)).toBeUndefined();
    expect(closedSections(null)).toBeUndefined();
  });
});

describe("oneLocationSection", () => {
  it("адрес записи относится к своему разделу", () => {
    expect(oneLocationSection("/insurance/abc")).toBe("/insurance");
    // Топливные карты — на всю фирму с 05.11: строки «показывает только головную» над ними нет.
    expect(oneLocationSection("/cards/registry/1")).toBeNull();
    expect(oneLocationSection("/fleet")).toBeNull();
  });

  it("списки «ДТП и штрафы» — на всю фирму, запись — в своей локации (№259, №275)", () => {
    expect(oneLocationSection("/incidents/fines")).toBeNull();
    expect(oneLocationSection("/incidents/accidents/by-driver")).toBeNull();
    expect(oneLocationSection("/incidents/fines/new")).toBe("/incidents");
    expect(oneLocationSection("/incidents/fines/abc")).toBe("/incidents");
  });
});

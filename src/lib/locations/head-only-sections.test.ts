import { describe, expect, it } from "vitest";
import { closedSections, oneLocationSection } from "./head-only-sections";

describe("closedSections — кнопки локаций в «Hauptstandort»", () => {
  it("владелец и admin: edit — открыто всё", () => {
    expect(closedSections({ is_owner: true, module_access: null })).toEqual([]);
    expect(closedSections({ is_owner: false, module_access: { admin: "edit" } })).toEqual([]);
  });

  it("право только на жалобы — закрыты страховки и карты, открыты жалобы и «Операции»", () => {
    const closed = closedSections({ is_owner: false, module_access: { claims: "view" } })!;
    expect(closed).toContain("/insurance");
    expect(closed).toContain("/cards");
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
    expect(oneLocationSection("/cards/registry/1")).toBe("/cards");
    expect(oneLocationSection("/fleet")).toBeNull();
  });
});

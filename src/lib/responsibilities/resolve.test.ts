import { describe, it, expect } from "vitest";
import { resolveResponsibles, responsibilityMap } from "./resolve";
import type { RoutingMember } from "@/lib/reminders/query";

const member = (id: string, over: Partial<RoutingMember> = {}): RoutingMember => ({
  id,
  is_owner: false,
  is_active: true,
  module_access: { fleet: "edit" },
  ...over,
});
const owner = member("owner", { is_owner: true, module_access: {} });
const A = member("A");
const B = member("B");
const hasFleet = (m: RoutingMember) => m.is_owner || m.module_access?.fleet === "edit";
const row = (member_id: string, slot: 1 | 2, category: "fleet" | "claims" = "fleet") => ({ category, member_id, slot });

describe("resolveResponsibles", () => {
  it("один ответственный с правом — он (как было)", () => {
    expect(resolveResponsibles("fleet", [row("A", 1)], [owner, A], hasFleet, ["owner"])).toEqual(["A"]);
  });

  it("двое с правом — оба, по порядку слотов", () => {
    expect(resolveResponsibles("fleet", [row("B", 2), row("A", 1)], [owner, A, B], hasFleet, ["owner"])).toEqual([
      "A",
      "B",
    ]);
  });

  it("второй без права выпадает", () => {
    const noRight = member("B", { module_access: { hr: "edit" } });
    expect(resolveResponsibles("fleet", [row("A", 1), row("B", 2)], [owner, A, noRight], hasFleet, ["owner"])).toEqual([
      "A",
    ]);
  });

  it("оба без права — владельцу", () => {
    const a = member("A", { module_access: {} });
    const b = member("B", { module_access: {} });
    expect(resolveResponsibles("fleet", [row("A", 1), row("B", 2)], [owner, a, b], hasFleet, ["owner"])).toEqual([
      "owner",
    ]);
  });

  it("отключённый выпадает, второй получает", () => {
    const off = member("A", { is_active: false });
    expect(resolveResponsibles("fleet", [row("A", 1), row("B", 2)], [owner, off, B], hasFleet, ["owner"])).toEqual([
      "B",
    ]);
  });

  it("оба отключены — владельцу", () => {
    const a = member("A", { is_active: false });
    const b = member("B", { is_active: false });
    expect(resolveResponsibles("fleet", [row("A", 1), row("B", 2)], [owner, a, b], hasFleet, ["owner"])).toEqual([
      "owner",
    ]);
  });

  it("ответственный — он же владелец: один раз, без дубля", () => {
    expect(resolveResponsibles("fleet", [row("owner", 1)], [owner], hasFleet, ["owner"])).toEqual(["owner"]);
  });

  it("строк раздела нет — владельцам", () => {
    expect(resolveResponsibles("fleet", [row("A", 1, "claims")], [owner, A], hasFleet, ["owner"])).toEqual(["owner"]);
    expect(resolveResponsibles("fleet", [], [owner], hasFleet, ["owner", "owner"])).toEqual(["owner"]);
  });

  it("участника строки нет в списке — выпадает", () => {
    expect(resolveResponsibles("fleet", [row("ghost", 1)], [owner], hasFleet, ["owner"])).toEqual(["owner"]);
  });

  it("никого и владельца нет — пусто", () => {
    expect(resolveResponsibles("fleet", [], [], hasFleet, [])).toEqual([]);
  });
});

describe("responsibilityMap", () => {
  it("раздел → два слота", () => {
    expect(responsibilityMap([row("A", 1), row("B", 2), row("C", 1, "claims")])).toEqual({
      fleet: { slot1: "A", slot2: "B" },
      claims: { slot1: "C", slot2: null },
    });
  });

  it("пусто — пустой объект", () => {
    expect(responsibilityMap([])).toEqual({});
  });
});

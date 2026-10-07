// Чипы локаций в общем режиме «Все локации» (07.10): каждое депо — и с нулём.
import { describe, expect, it } from "vitest";
import type { DepotInfo } from "@/lib/auth/active-org";
import { scopeChips } from "./scope-chips";

const depot = (id: string, name: string, isHead = false): DepotInfo => ({ id, name, isHead, federal_state: null });

describe("scopeChips", () => {
  it("депо без машин остаётся в чипах с нулём", () => {
    const chips = scopeChips([depot("H", "", true), depot("S", "Süd")], new Map([["H", 3]]), "Основная");
    expect(chips).toEqual([
      { id: "H", label: "Основная", n: 3 },
      { id: "S", label: "Süd", n: 0 },
    ]);
  });

  it("порядок — как у депо (головная первой); счёт чужого депо не попадает в чипы", () => {
    const chips = scopeChips([depot("H", "Nord", true), depot("S", "Süd")], new Map([["S", 2], ["X", 9]]), "Основная");
    expect(chips.map((c) => [c.id, c.label, c.n])).toEqual([
      ["H", "Nord", 0],
      ["S", "Süd", 2],
    ]);
  });

  it("без депо — без чипов", () => {
    expect(scopeChips([], new Map(), "Основная")).toEqual([]);
  });
});

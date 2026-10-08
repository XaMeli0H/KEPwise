// Дерево мест «Инвентаря» (спек 2026-10-08, §2 п.8 и §4): чистая логика, без базы.
import { describe, expect, it } from "vitest";
import { buildPlaceTree, expandPlaceIds, placeFullLabel, type LocationInfo, type PlaceRow } from "./place-tree";

const HEAD = "org-head";
const DEPOT = "org-depot";

function place(p: Partial<PlaceRow> & Pick<PlaceRow, "id" | "kind">): PlaceRow {
  return { name: null, note: null, archived_at: null, location_org_id: null, parent_place_id: null, ...p };
}

const headLoc = place({ id: "pl-head", kind: "location", location_org_id: HEAD });
const depotLoc = place({ id: "pl-depot", kind: "location", location_org_id: DEPOT });
const roomHead = place({ id: "r-lager", kind: "room", name: "Склад", location_org_id: HEAD, parent_place_id: "pl-head" });
const roomDepot = place({ id: "r-buro", kind: "room", name: "Büro", location_org_id: DEPOT, parent_place_id: "pl-depot" });
const shared = place({ id: "s-van", kind: "shared", name: "Фургон" });

const LOCATIONS: LocationInfo[] = [
  { orgId: HEAD, label: "Potsdam" },
  { orgId: DEPOT, label: "Berlin" },
];

describe("buildPlaceTree", () => {
  it("single location is flat", () => {
    const { multiLocation, roots } = buildPlaceTree(
      [headLoc, roomHead, shared],
      [{ orgId: HEAD, label: "Potsdam" }],
      { nonEmptyPlaceIds: new Set() },
    );
    expect(multiLocation).toBe(false);
    // Комнаты и общие места лежат в корне, без приставки локации; сама локация пуста — её нет.
    expect(roots.map((r) => r.id)).toEqual(["r-lager", "s-van"]);
    expect(roots.map((r) => r.fullLabel)).toEqual(["Склад", "Фургон"]);
    expect(roots.every((r) => r.children.length === 0)).toBe(true);
  });

  it("single location keeps the location place when it holds items", () => {
    const { roots } = buildPlaceTree([headLoc, roomHead], [{ orgId: HEAD, label: "Potsdam" }], {
      nonEmptyPlaceIds: new Set(["pl-head"]),
    });
    expect(roots.map((r) => [r.id, r.label])).toEqual([
      ["pl-head", "Potsdam"],
      ["r-lager", "Склад"],
    ]);
  });

  it("single location without opts includes the location place (pickers can target it)", () => {
    const { roots } = buildPlaceTree([headLoc], [{ orgId: HEAD, label: "Potsdam" }]);
    expect(roots.map((r) => r.id)).toEqual(["pl-head"]);
  });

  it("multi location nests rooms", () => {
    const { multiLocation, roots } = buildPlaceTree([depotLoc, headLoc, roomHead, roomDepot, shared], LOCATIONS);
    expect(multiLocation).toBe(true);
    // Локации по подписи, затем общие места.
    expect(roots.map((r) => r.id)).toEqual(["pl-depot", "pl-head", "s-van"]);
    const potsdam = roots[1];
    expect(potsdam.label).toBe("Potsdam");
    expect(potsdam.fullLabel).toBe("Potsdam");
    expect(potsdam.children.map((c) => c.fullLabel)).toEqual(["Potsdam · Склад"]);
    expect(roots[0].children.map((c) => c.fullLabel)).toEqual(["Berlin · Büro"]);
    expect(roots[2].fullLabel).toBe("Фургон");
  });

  it("head label is company name", () => {
    // Подпись головной локации приходит готовой (название фирмы) и не подменяется «Основная».
    const { roots } = buildPlaceTree([headLoc, depotLoc], [
      { orgId: HEAD, label: "Hoyer Logistik GmbH" },
      { orgId: DEPOT, label: "Berlin" },
    ]);
    const labels = roots.map((r) => r.label);
    expect(labels).toContain("Hoyer Logistik GmbH");
    expect(labels.join("|")).not.toMatch(/Основная|Hauptstandort/);
  });

  it("invisible location places absent", () => {
    // Дерево строится только из переданных строк: чужая локация не появляется, хотя она есть у фирмы.
    const { multiLocation, roots } = buildPlaceTree([headLoc, roomHead], LOCATIONS);
    expect(multiLocation).toBe(true);
    expect(roots.map((r) => r.id)).toEqual(["pl-head"]);
  });

  it("skips location places of unknown locations and orphan rooms", () => {
    const ghost = place({ id: "pl-ghost", kind: "location", location_org_id: "org-ghost" });
    const orphan = place({ id: "r-orphan", kind: "room", name: "Hof", location_org_id: DEPOT, parent_place_id: "pl-gone" });
    const { roots } = buildPlaceTree([ghost, orphan, headLoc], LOCATIONS);
    expect(roots.map((r) => r.id)).toEqual(["pl-head"]);
  });

  it("children and shared places are ordered by name", () => {
    const b = place({ id: "r-b", kind: "room", name: "Zeta", location_org_id: HEAD, parent_place_id: "pl-head" });
    const a = place({ id: "r-a", kind: "room", name: "Alpha", location_org_id: HEAD, parent_place_id: "pl-head" });
    const s2 = place({ id: "s-2", kind: "shared", name: "Zelt" });
    const s1 = place({ id: "s-1", kind: "shared", name: "Anhänger" });
    const { roots } = buildPlaceTree([s2, b, headLoc, s1, a], LOCATIONS);
    expect(roots.map((r) => r.id)).toEqual(["pl-head", "s-1", "s-2"]);
    expect(roots[0].children.map((c) => c.id)).toEqual(["r-a", "r-b"]);
  });
});

describe("placeFullLabel", () => {
  const byId = new Map([headLoc, roomHead, shared].map((p) => [p.id, p] as const));
  it("room in multi-location carries the location label", () => {
    expect(placeFullLabel(roomHead, byId, LOCATIONS, true)).toBe("Potsdam · Склад");
  });
  it("room in single-location has no prefix", () => {
    expect(placeFullLabel(roomHead, byId, [LOCATIONS[0]], false)).toBe("Склад");
  });
  it("location place is its location label; shared is its name", () => {
    expect(placeFullLabel(headLoc, byId, LOCATIONS, true)).toBe("Potsdam");
    expect(placeFullLabel(shared, byId, LOCATIONS, true)).toBe("Фургон");
  });
});

describe("expandPlaceIds", () => {
  const archivedRoom = place({ id: "r-old", kind: "room", name: "Alt", location_org_id: HEAD, parent_place_id: "pl-head", archived_at: "2026-01-01T00:00:00Z" });
  const places = [headLoc, roomHead, archivedRoom, roomDepot, shared];

  it("expandPlaceIds adds rooms but not archived ones", () => {
    expect(expandPlaceIds(["pl-head"], places).sort()).toEqual(["pl-head", "r-lager"]);
  });
  it("leaves rooms and shared as they are, without duplicates", () => {
    expect(expandPlaceIds(["r-buro", "s-van", "pl-head", "r-lager"], places).sort()).toEqual(["pl-head", "r-buro", "r-lager", "s-van"]);
  });
  it("keeps unknown ids", () => {
    expect(expandPlaceIds(["x"], places)).toEqual(["x"]);
  });
});

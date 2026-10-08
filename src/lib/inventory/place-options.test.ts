import { describe, expect, it } from "vitest";
import { buildPlaceTree, type PlaceRow } from "./place-tree";
import { flatPickerTree, newPlaceOption, pickerOptions, type PickerLocation } from "./place-options";

const row = (p: Partial<PlaceRow> & Pick<PlaceRow, "id" | "kind">): PlaceRow => ({
  name: null,
  note: null,
  archived_at: null,
  location_org_id: null,
  parent_place_id: null,
  ...p,
});

const HEAD = "org-head";
const DEPOT = "org-depot";
const locations = [
  { orgId: HEAD, label: "Potsdam" },
  { orgId: DEPOT, label: "Berlin" },
];
const places: PlaceRow[] = [
  row({ id: "l1", kind: "location", location_org_id: HEAD }),
  row({ id: "l2", kind: "location", location_org_id: DEPOT }),
  row({ id: "r1", kind: "room", name: "Склад", location_org_id: HEAD, parent_place_id: "l1" }),
  row({ id: "r2", kind: "room", name: "Старая", location_org_id: HEAD, parent_place_id: "l1", archived_at: "2026-10-01" }),
  row({ id: "s1", kind: "shared", name: "Гараж" }),
];

describe("pickerOptions", () => {
  it("lists the tree with full labels and skips archived places", () => {
    const tree = buildPlaceTree(places, locations);
    expect(pickerOptions(tree)).toEqual([
      { id: "l2", label: "Berlin" },
      { id: "l1", label: "Potsdam" },
      { id: "r1", label: "Potsdam · Склад" },
      { id: "s1", label: "Гараж" },
    ]);
  });

  it("single location: no location prefix on rooms", () => {
    const single = [locations[0]];
    const tree = buildPlaceTree(places.filter((p) => p.location_org_id !== DEPOT), single);
    expect(pickerOptions(tree).map((o) => o.label)).toEqual(["Potsdam", "Склад", "Гараж"]);
  });
});

describe("newPlaceOption", () => {
  const potsdam: PickerLocation = { placeId: "l1", orgId: HEAD, label: "Potsdam" };
  const all = [potsdam, { placeId: "l2", orgId: DEPOT, label: "Berlin" }];

  it("a room in a multi-location firm gets the full label", () => {
    expect(newPlaceOption({ id: "n", name: "Офис", parent: potsdam }, true, all)).toEqual({ id: "n", label: "Potsdam · Офис" });
  });
  it("a room in a single-location firm is the bare name", () => {
    expect(newPlaceOption({ id: "n", name: "Офис", parent: potsdam }, false, [potsdam]).label).toBe("Офис");
  });
  it("a shared place is the bare name", () => {
    expect(newPlaceOption({ id: "n", name: "Гараж", parent: null }, true, all).label).toBe("Гараж");
  });
});

describe("flatPickerTree", () => {
  it("keeps given labels and order for the picker", () => {
    const tree = flatPickerTree(true, [
      { id: "a", label: "Depot Süd · Halle" },
      { id: "b", label: "Depot Süd" },
    ]);
    expect(pickerOptions(tree)).toEqual([
      { id: "a", label: "Depot Süd · Halle" },
      { id: "b", label: "Depot Süd" },
    ]);
  });
});

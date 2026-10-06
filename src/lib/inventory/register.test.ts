import { describe, expect, it } from "vitest";
import { matchesRegisterFilter, quantityHiddenFor, statusesFor, type FilterableItem } from "./register";

const monitor: FilterableItem = {
  kind: "piece",
  category: "it",
  status: "active",
  place_id: "p1",
  name: "Monitor Dell 27",
  inventory_number: "INV-00007",
  serial_number: "CN-0ABC",
  legacy_label: "Büro-17",
  label_applied_at: null,
  belowMinimum: false,
};
const paper: FilterableItem = {
  ...monitor,
  kind: "stock",
  category: "consumables",
  place_id: "p2",
  name: "Papier A4",
  inventory_number: "S-3",
  serial_number: null,
  legacy_label: null,
  label_applied_at: "2026-10-01T10:00:00Z",
  belowMinimum: true,
};

describe("фильтр реестра", () => {
  it("по умолчанию — рабочий список: действующие и пропавшие, без списанных", () => {
    expect(statusesFor({})).toEqual(["active", "missing"]);
    expect(matchesRegisterFilter({ ...monitor, status: "missing" }, {})).toBe(true);
    expect(matchesRegisterFilter({ ...monitor, status: "disposed" }, {})).toBe(false);
    expect(matchesRegisterFilter({ ...monitor, status: "disposed" }, { status: "disposed" })).toBe(true);
    expect(matchesRegisterFilter(monitor, { status: "disposed" })).toBe(false);
  });

  it("чипы: вид, категория, место, мало, пропала, без наклейки", () => {
    expect(matchesRegisterFilter(paper, { kind: "stock" })).toBe(true);
    expect(matchesRegisterFilter(monitor, { kind: "stock" })).toBe(false);
    expect(matchesRegisterFilter(monitor, { category: "it" })).toBe(true);
    expect(matchesRegisterFilter(paper, { placeId: "p1" })).toBe(false);
    expect(matchesRegisterFilter(paper, { low: true })).toBe(true);
    expect(matchesRegisterFilter(monitor, { low: true })).toBe(false);
    expect(matchesRegisterFilter(monitor, { missing: true })).toBe(false);
    expect(matchesRegisterFilter(monitor, { noLabel: true })).toBe(true);
    expect(matchesRegisterFilter(paper, { noLabel: true })).toBe(false);
  });

  it("поиск — по названию, номеру, серийному и старой наклейке, без регистра и умлаутов", () => {
    expect(matchesRegisterFilter(monitor, { q: "dell" })).toBe(true);
    expect(matchesRegisterFilter(monitor, { q: "inv-00007" })).toBe(true);
    expect(matchesRegisterFilter(monitor, { q: "0abc" })).toBe(true);
    expect(matchesRegisterFilter(monitor, { q: "buro-17" })).toBe(true);
    expect(matchesRegisterFilter(monitor, { q: "drucker" })).toBe(false);
    expect(matchesRegisterFilter(monitor, { q: "   " })).toBe(true);
  });
});

describe("слепой счёт", () => {
  it("скрывает остаток только вещи по количеству в снимке слепого открытого пересчёта", () => {
    expect(quantityHiddenFor({ kind: "stock" }, true, true)).toBe(true);
    expect(quantityHiddenFor({ kind: "stock" }, true, false)).toBe(false);
    expect(quantityHiddenFor({ kind: "stock" }, false, true)).toBe(false);
    expect(quantityHiddenFor({ kind: "piece" }, true, true)).toBe(false);
  });
});

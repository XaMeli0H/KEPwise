import { describe, expect, it } from "vitest";
import { capDone, repairsHref } from "./repairs-list";

const rows = (n: number) => [
  { status: "new" as const },
  ...Array.from({ length: n }, () => ({ status: "done" as const })),
];

describe("capDone", () => {
  it("обрезает завершённые до предела, остальные не трогает", () => {
    const r = capDone(rows(60), { all: false, vehicleFiltered: false });
    expect(r.shown.filter((x) => x.status === "done")).toHaveLength(50);
    expect(r.shown.filter((x) => x.status === "new")).toHaveLength(1);
    expect(r.hidden).toBe(10);
  });
  it("all=1 и фильтр по машине показывают всё", () => {
    expect(capDone(rows(60), { all: true, vehicleFiltered: false }).hidden).toBe(0);
    expect(capDone(rows(60), { all: false, vehicleFiltered: true }).hidden).toBe(0);
  });
});

describe("repairsHref", () => {
  it("сохраняет заданные параметры и пропускает пустые", () => {
    expect(repairsHref({ stage: "done", org: undefined, warranty: "1", all: "1" })).toBe(
      "/workshop/repairs?stage=done&warranty=1&all=1",
    );
    expect(repairsHref({})).toBe("/workshop/repairs");
  });
});

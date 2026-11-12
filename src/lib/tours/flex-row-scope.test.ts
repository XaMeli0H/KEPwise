import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { isAllScope, isPickScope } from "@/lib/auth/scope";

// Строка нормы «без тура» видна везде, где экран «Туры» правит туры ОДНОЙ локации.
// Скрыта только в общем виде «только смотреть». «Hauptstandort» (all + viaHead) — не он:
// активная локация там головная, список туров её, запись идёт в неё.
const scope = (s: unknown) => ({ scope: s }) as Parameters<typeof isPickScope>[0];
const showRow = (s: unknown) => !isPickScope(scope(s));

describe("строка нормы FLEX: в каких видах экран «Туры» её показывает", () => {
  it("одна локация — строка есть", () => {
    expect(showRow({ all: false, eligible: false })).toBe(true);
    expect(showRow(undefined)).toBe(true);
  });
  it("«Hauptstandort» (all + viaHead) — строка есть, хотя isAllScope истинно", () => {
    const head = { all: true, eligible: true, viaHead: true, pick: false, orgIds: ["H", "S"] };
    expect(isAllScope(scope(head) as never)).toBe(true);
    expect(showRow(head)).toBe(true);
  });
  it("общий вид «только смотреть» — строки нет", () => {
    expect(showRow({ all: true, eligible: true, viaHead: false, pick: true, orgIds: ["N", "S"] })).toBe(false);
  });
  it("страница решает по isPickScope, а не по isAllScope", () => {
    const src = readFileSync("src/app/(app)/daily/tours/page.tsx", "utf8");
    expect(src).toContain("isPickScope(session)");
    expect(src).not.toContain("isAllScope");
  });
});

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { edgeSwipeBackAllowed } from "./edge-swipe";

describe("свайп «назад» от края — только где нет системного", () => {
  it("приложение iPhone: системный свайп WebKit, свой — нет (иначе два шага назад)", () => {
    expect(edgeSwipeBackAllowed({ nativeApp: true, standalone: false })).toBe(false);
    expect(edgeSwipeBackAllowed({ nativeApp: true, standalone: true })).toBe(false);
  });
  it("вкладка браузера: системный свайп, свой — нет", () => {
    expect(edgeSwipeBackAllowed({ nativeApp: false, standalone: false })).toBe(false);
  });
  it("сайт на экране «Домой»: системного нет, свой — да", () => {
    expect(edgeSwipeBackAllowed({ nativeApp: false, standalone: true })).toBe(true);
  });
  it("оболочка спрашивает правило перед шагом назад", () => {
    const shell = readFileSync("src/components/layout/app-shell.tsx", "utf8");
    expect(shell).toMatch(/edgeSwipeBackAllowed\(/);
  });
});

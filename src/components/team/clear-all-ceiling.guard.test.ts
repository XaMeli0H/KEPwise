// «Снять все» у не-админа снимает только то, что он сам вправе выдать обратно
// (28.09): иначе он стирал бы уровни админа, а «Отменить» упиралось в отказ.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const src = readFileSync("src/components/team/module-access-picker.tsx", "utf8");

describe("«Снять все» с потолком выдающего", () => {
  it("снимает только разделы не выше потолка", () => {
    expect(src).toMatch(/for \(const m of workModules\) if \(canRestore\(m\)\) delete next\[/);
    expect(src).toMatch(/function canRestore\(m: string\): boolean \{\s*if \(!ceiling\) return true;/);
  });
});

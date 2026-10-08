import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LocChipHint, locChipHintKey } from "./loc-chip-hint";

describe("строка «графики — по всем локациям» при выбранном чипе (M1)", () => {
  it("только в общем режиме и только с выбранной локацией", () => {
    expect(locChipHintKey(false, "S", "fleet")).toBeNull();
    expect(locChipHintKey(true, null, "fleet")).toBeNull();
    expect(locChipHintKey(true, "S", "fleet")).toBe("allLocDashHint");
    expect(locChipHintKey(true, "S", "employees")).toBe("allLocDashHintEmp");
  });

  it("текст на языке зрителя; без чипа — пусто", () => {
    expect(renderToStaticMarkup(<LocChipHint all loc="S" section="fleet" locale="ru" />)).toContain(
      "Графики, сроки и свободные машины — по всем локациям",
    );
    expect(renderToStaticMarkup(<LocChipHint all loc="S" section="employees" locale="de" />)).toContain(
      "Diagramme und Termine zeigen alle Standorte",
    );
    expect(renderToStaticMarkup(<LocChipHint all={false} loc="S" section="fleet" locale="ru" />)).toBe("");
  });

  it("обе ПК-сводки показывают строку под плитками", () => {
    expect(readFileSync("src/components/dashboard/fleet-dashboard.tsx", "utf8")).toMatch(
      /<LocChipHint all=\{all\} loc=\{locFilter\} section="fleet"/,
    );
    expect(readFileSync("src/components/dashboard/employees-dashboard.tsx", "utf8")).toMatch(
      /<LocChipHint all=\{all\} loc=\{locFilter\} section="employees"/,
    );
  });
});

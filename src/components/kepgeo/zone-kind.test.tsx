import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { KEPGEO_ZONE_KINDS, type KepgeoZone } from "@/lib/telematics/kepgeo-zones";
import { ZONE_KIND_ICON, ZonePlace, zoneColor, zoneKindColor, zoneKindTextColor, zoneTextColor } from "./zone-kind";

afterEach(cleanup);

const zone = (kind: KepgeoZone["kind"]): KepgeoZone => ({
  id: "z1",
  name: "Hof Nord",
  lat: 52,
  lon: 13,
  radiusM: 60,
  vehicleIds: [],
  kind,
  icon: null,
  color: null,
});

describe("значки типов места", () => {
  it("значок есть у каждого типа", () => {
    for (const k of KEPGEO_ZONE_KINDS) expect(ZONE_KIND_ICON[k]).toBeTruthy();
  });

  it("цвет зависит от темы", () => {
    expect(zoneKindColor("depot", true)).toBe("#a78bfa");
    expect(zoneKindColor("depot", false)).toBe("#7c3aed");
  });

  it("цвет текста: тёмная тема — сам цвет типа; светлая — та же примесь чёрного, что у подписи на карте", () => {
    for (const k of KEPGEO_ZONE_KINDS) {
      expect(zoneKindTextColor(k, true)).toBe(zoneKindColor(k, true));
      expect(zoneKindTextColor(k, false)).toBe(`color-mix(in srgb, ${zoneKindColor(k, false)} 75%, #000)`);
    }
    // Формула одна с `.kg-zone-label` в светлой теме — список и карта не расходятся.
    const css = readFileSync(join(process.cwd(), "src/app/globals.css"), "utf8");
    const rule = css.slice(css.indexOf("html:not(.dark) .kg-zone-label {"));
    expect(rule.slice(0, rule.indexOf("}"))).toContain("color: color-mix(in srgb, var(--kind) 75%, #000);");
  });

  it("ZonePlace рисует значок и имя", () => {
    const { container } = render(<ZonePlace zone={zone("home")} />);
    expect(screen.getByText("Hof Nord")).toBeInTheDocument();
    expect(container.querySelector("svg")).not.toBeNull();
  });

  it("зона без типа читается как «другое»", () => {
    const { container } = render(<ZonePlace zone={zone(null)} />);
    expect(container.querySelector("svg")).not.toBeNull();
  });

  it("«Другое» — выбранный цвет (278); у типов выбор не действует", () => {
    const fuel = { ...zone("other"), icon: "fuel" as const, color: "red" as const };
    expect(zoneColor(fuel, true)).toBe("#f87171");
    expect(zoneColor(fuel, false)).toBe("#dc2626");
    expect(zoneTextColor(fuel, false)).toBe("color-mix(in srgb, #dc2626 75%, #000)");
    expect(zoneColor({ ...fuel, kind: "depot" }, true)).toBe(zoneKindColor("depot", true));
    expect(zoneColor(zone("other"), false)).toBe(zoneKindColor("other", false));
  });

  it("ZonePlace «Другого» рисует выбранный значок", () => {
    const { container } = render(<ZonePlace zone={{ ...zone("other"), icon: "flag", color: "teal" }} />);
    expect(container.querySelector("svg")?.innerHTML).toContain("M4 15s1-1 4-1");
  });
});

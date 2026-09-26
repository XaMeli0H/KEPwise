// Сторож: стиль карты KEPgeo в public — целый и честный.
//
// Стиль — свой JSON (public/maplibre/kepwise-dark.json), и сломать его можно
// незаметно: битый JSON или потерянные glyphs дают пустую карту без ошибки на
// экране; выпавшая атрибуция — нарушение лицензии OpenFreeMap/OSM; фон стиля,
// разъехавшийся с фоном контейнера в globals.css, — вспышка другого цвета,
// пока грузятся тайлы.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

const STYLE_PATH = "public/maplibre/kepwise-dark.json";

describe("стиль карты KEPgeo", () => {
  const style = JSON.parse(readFileSync(STYLE_PATH, "utf8")) as {
    version: number;
    glyphs?: string;
    sprite?: string;
    sources: Record<string, { type: string; attribution?: string }>;
    layers: { id: string; type: string; paint?: Record<string, unknown> }[];
  };

  it("формат MapLibre v8 со шрифтами и спрайтами", () => {
    expect(style.version).toBe(8);
    expect(style.glyphs).toMatch(/\{fontstack\}.*\{range\}/);
    expect(style.sprite).toBeTruthy();
    expect(style.layers.length).toBeGreaterThan(20);
  });

  it("атрибуция OpenFreeMap и OpenStreetMap на месте (лицензия)", () => {
    const vector = Object.values(style.sources).find((s) => s.type === "vector");
    expect(vector?.attribution).toContain("OpenFreeMap");
    expect(vector?.attribution).toContain("OpenStreetMap");
  });

  it("фон стиля совпадает с фоном контейнера в globals.css", () => {
    const bg = style.layers.find((l) => l.type === "background")?.paint?.["background-color"];
    const css = readFileSync("src/app/globals.css", "utf8");
    const m = css.match(/\.maplibregl-map \{ background: (#[0-9a-f]{6}); \}/i);
    expect(m, "в globals.css нет правила .maplibregl-map { background: #…; }").toBeTruthy();
    expect(String(bg).toLowerCase()).toBe(m![1].toLowerCase());
  });
});

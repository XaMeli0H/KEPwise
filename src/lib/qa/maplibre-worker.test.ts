// Сторож: копия воркера MapLibre в public совпадает с установленным пакетом.
//
// MapLibre 6 ставит воркер отдельным ES-модулем, и Turbopack терял его адрес:
// «Worker failed to load», карта пустая, на экране ни одной ошибки. Поэтому
// live-map.tsx указывает воркер из public/maplibre явно. Копия обязана
// совпадать с версией пакета — воркер и основной модуль общаются протоколом
// одной версии; иначе после `npm update maplibre-gl` карта сломается молча.
// Обновили пакет — скопируйте оба файла заново (команда в сообщении теста).
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

const FILES = ["maplibre-gl-worker.mjs", "maplibre-gl-shared.mjs"];

describe("воркер MapLibre в public — той же версии, что пакет", () => {
  for (const f of FILES) {
    it(f, () => {
      const pkg = readFileSync(`node_modules/maplibre-gl/dist/${f}`, "utf8");
      const pub = readFileSync(`public/maplibre/${f}`, "utf8");
      expect(
        pub === pkg,
        `public/maplibre/${f} отстал от пакета. Обнови копию:\n` +
          `cp node_modules/maplibre-gl/dist/{maplibre-gl-worker.mjs,maplibre-gl-shared.mjs} public/maplibre/`,
      ).toBe(true);
    });
  }
});

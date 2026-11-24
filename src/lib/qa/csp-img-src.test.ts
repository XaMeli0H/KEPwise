// Сторож: общий CSP разрешает картинки только из перечисленных мест (next.config.ts,
// IMG_SRC). Обратная сторона — тихий отказ: новый внешний источник картинок на проде
// даёт пустое место без ошибки на экране. Поэтому сторож держит оба конца: источники,
// которыми приложение пользуется сегодня, названы в списке, а внешний адрес в файле,
// который рисует <img>, без записи в списке не проходит.

import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const config = readFileSync("next.config.ts", "utf8");
const imgSrc = config.match(/const IMG_SRC = \[([^\]]+)\]/)?.[1] ?? "";

function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) sources(path, out);
    else if (/\.tsx$/.test(name) && !/\.test\.tsx$/.test(name)) out.push(path);
  }
  return out;
}

/** Адрес покрыт списком: точное совпадение или маска `https://*.домен`. */
function allowed(host: string): boolean {
  const entries = [...imgSrc.matchAll(/"(https:\/\/[^"]+)"/g)].map((m) => m[1].replace("https://", ""));
  return entries.some((e) => (e.startsWith("*.") ? host.endsWith(e.slice(1)) : host === e));
}

describe("общий CSP: img-src", () => {
  it("общий заголовок несёт и frame-ancestors, и img-src", () => {
    expect(config).toContain("const SITE_CSP = `frame-ancestors 'self'; img-src ${IMG_SRC}`");
    expect(config).toContain('{ key: "Content-Security-Policy", value: SITE_CSP }');
  });

  it("названы все сегодняшние источники картинок", () => {
    for (const source of ["\"'self'\"", '"data:"', '"blob:"', "supabaseOrigin()"]) {
      expect(imgSrc, `в IMG_SRC нет ${source}`).toContain(source);
    }
    expect(allowed("cdn.apple-mapkit.com"), "плитки карты (MapKit)").toBe(true);
    expect(allowed("sat-cdn.apple-mapkit.com"), "снимки спутника (MapKit)").toBe(true);
    expect(allowed("evil.example"), "чужой адрес не должен проходить").toBe(false);
  });

  it("внешний адрес в файле с <img> есть в списке", () => {
    for (const file of sources("src")) {
      const text = readFileSync(file, "utf8");
      if (!/<img\b|<Image\b/.test(text)) continue;
      for (const [, host] of text.matchAll(/https:\/\/([a-z0-9.-]+\.[a-z]{2,})/g)) {
        expect(
          allowed(host),
          `${file}: адрес ${host} в файле, который рисует картинку, а в IMG_SRC (next.config.ts) его нет — ` +
            "на проде браузер картинку не загрузит. Добавь источник в IMG_SRC или убери адрес.",
        ).toBe(true);
      }
    }
  });
});

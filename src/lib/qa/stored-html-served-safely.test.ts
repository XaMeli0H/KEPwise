// Сторож: файл из хранилища, который отдаётся как страница kepwise.de.
//
// Проверка безопасности 12.11.2026 (docs/OPEN.md, строка 57): в бакет `reports` мог
// писать любой с правом записи в автопарк, осмотры или ДТП. Он клал туда свой HTML под
// именем `<акт>.orig.html`, роут акта передачи отдавал файл как обычную страницу, и
// скрипт из файла исполнялся в сессии того, кто открыл ссылку, — владельца фирмы или
// поддержки. Закрыто в два слоя, и сторож держит оба:
//
//   1. снимок в `reports` кладёт только сервер сервисным ключом; политики вставки для
//      людей нет (миграция 287) и появиться снова она не должна;
//   2. роут отдаёт снимок под CSP с одноразовым nonce: исполняются только наши кнопки.
//      Поэтому у кнопок нет атрибутов `onclick` — такой CSP блокирует их всегда.

import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { reportChromeHtml } from "@/lib/report/damage-report-html";

const HANDOVER_ROUTE = "src/app/(app)/fleet/[id]/handover-report/[reportId]/route.ts";
const DAMAGE_ROUTE = "src/app/(app)/fleet/[id]/damage/report/[reportId]/route.ts";

function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) sources(path, out);
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(path);
  }
  return out;
}

describe("снимок акта из хранилища не исполняет чужой скрипт", () => {
  it("роут акта передачи отдаёт снимок под CSP с nonce", () => {
    const src = readFileSync(HANDOVER_ROUTE, "utf8");
    expect(src, "заголовок CSP снят с ответа — снимок снова исполнит любой скрипт").toContain(
      '"Content-Security-Policy": snapshotCsp(nonce)',
    );
    expect(src).toContain("default-src 'none'");
    expect(src).toContain("script-src 'nonce-${nonce}'");
    expect(src, "'unsafe-inline' в script-src отменяет защиту целиком").not.toMatch(/script-src[^"`]*unsafe-inline/);
  });

  it("роут отчёта о повреждениях отдаёт снимок только файлом, не страницей", () => {
    const src = readFileSync(DAMAGE_ROUTE, "utf8");
    const snapshotBranch = src.slice(src.indexOf('.from("reports")'), src.indexOf("const { data: hashRow }"));
    expect(snapshotBranch, "ветка снимка должна отдавать вложение (Content-Disposition)").toContain(
      '"Content-Disposition": contentDisposition(',
    );
  });

  it("кнопки поверх снимка: без onclick, каждый скрипт с nonce", () => {
    const html = reportChromeHtml("de", { filename: "x.html", backHref: "/fleet/1" }, "N0nce");
    expect(html, "атрибут-обработчик строгий CSP блокирует — кнопка перестанет нажиматься").not.toMatch(/\son[a-z]+\s*=/i);
    const scripts = html.match(/<script[^>]*>/g) ?? [];
    expect(scripts.length).toBeGreaterThan(0);
    for (const tag of scripts) expect(tag).toContain('nonce="N0nce"');
    // Без nonce (живая сборка отчёта без строгого CSP) кнопки те же.
    expect(reportChromeHtml("de", { filename: "x.html" })).toContain("__shareBtn");
  });
});

// Свой CSP маршрута ничего не стоит, если до браузера он не доезжает. 12.11 так и было:
// общий заголовок из `headers()` в next.config.ts перезаписывал заголовок обработчика с
// тем же именем, и акт уходил с одним `frame-ancestors`. Общий CSP поэтому не ставится на
// пути из OWN_CSP_ROUTES; сторож сверяет список с маршрутами, которые ставят свой CSP.
describe("общий CSP не перезаписывает свой CSP маршрута", () => {
  const config = readFileSync("next.config.ts", "utf8");
  const own = config.match(/const OWN_CSP_ROUTES = "([^"]+)"/)?.[1] ?? "";
  const general = new RegExp(`^/((?!${own}).*)$`);

  it("правило общего CSP построено на списке исключений", () => {
    expect(own).not.toBe("");
    expect(config).toContain("source: `/((?!${OWN_CSP_ROUTES}).*)`");
    expect(general.test("/"), "главная осталась без общего CSP").toBe(true);
    expect(general.test("/fleet/1"), "обычная страница осталась без общего CSP").toBe(true);
  });

  it("каждый маршрут со своим CSP исключён из общего правила", () => {
    const routes = sources("src/app").filter(
      (path) => /route\.tsx?$/.test(path) && readFileSync(path, "utf8").includes('"Content-Security-Policy"'),
    );
    expect(routes.length, "сторож не нашёл ни одного маршрута со своим CSP — смотрит не туда").toBeGreaterThanOrEqual(2);
    for (const file of routes) {
      const url =
        "/" +
        file
          .split(/[\\/]/)
          .slice(2, -1)
          .filter((segment) => !/^\(.*\)$/.test(segment))
          .map((segment) => (/^\[.*\]$/.test(segment) ? "00000000-0000-4000-8000-000000000001" : segment))
          .join("/");
      expect(
        general.test(url),
        `${file} ставит свой Content-Security-Policy, но ${url} не исключён из общего правила: ` +
          "до браузера дойдёт общий заголовок, а не этот. Добавь путь в OWN_CSP_ROUTES (next.config.ts).",
      ).toBe(false);
    }
  });
});

describe("в бакет reports пишет только сервер", () => {
  it("в коде нет загрузки в reports клиентом человека", () => {
    const hits = sources("src")
      .filter((path) => !path.startsWith(join("src", "lib", "demo")))
      .filter((path) => /\bsupabase\s*\.storage\s*\.from\(\s*"reports"\s*\)\s*\.upload\(/.test(readFileSync(path, "utf8")));
    expect(
      hits,
      "у людей нет права вставки в reports (миграция 287): загрузка их клиентом молча не сработает. " +
        "Снимок кладётся через createAdminClient() после гарда.",
    ).toEqual([]);
  });
});

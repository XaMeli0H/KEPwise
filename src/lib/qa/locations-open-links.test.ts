// Сторож ссылок на `/locations/open` («Все локации», 07.10).
//
// `/locations/open?org=…&to=…` — GET с побочным эффектом: снимает общий режим и
// ставит активную локацию. Поэтому:
//   • только обычная ссылка `<a href>` — полный переход перерисует шапку и общий
//     layout (клиентский переход оставил бы в шапке «Все локации» над карточкой
//     одного депо);
//   • никакого `<Link>` — его предзагрузка молча переключила бы депо, едва строка
//     попала на экран; никакого `router.push/replace/prefetch` — тот же клиентский
//     переход.
//
// Что сторож видит:
//   1. текст `/locations/open` или вызов `locationsOpenHref(` внутри элемента
//      `<Link …>` или в аргументах `router.push/replace/prefetch(…)`;
//   2. таблицу «кто строит такой адрес → кто его рисует»: новый вызов
//      `locationsOpenHref(` без строки в PRODUCERS роняет тест — проверь, кем он
//      рисуется, и впиши;
//   3. каждый рисующий компонент из таблицы рисует адрес через `DashLink` (там
//      `<a>` для `/locations/open`) или сам ветвится на `startsWith("/locations/open")`
//      → `<a`.
// Чего сторож НЕ видит: адрес, переданный через переменные и пропсы в компонент,
// которого нет в таблице (поток данных статически не прослеживается), и адрес,
// собранный строкой без `locationsOpenHref`. Поэтому собирать его — только хелпером.

import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...sourceFiles(p));
    else if (/\.(ts|tsx)$/.test(p) && !/\.test\.tsx?$/.test(p)) out.push(p);
  }
  return out;
}

const FILES = sourceFiles("src");

/** Конец элемента `<Link …>`: первая `>` вне фигурных скобок и строк. */
function elementEnd(src: string, from: number): number {
  let depth = 0;
  let quote: string | null = null;
  for (let i = from; i < src.length; i++) {
    const c = src[i];
    if (quote) {
      if (c === "\\") i++;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") quote = c;
    else if (c === "{") depth++;
    else if (c === "}") depth--;
    else if (c === ">" && depth === 0 && src[i - 1] !== "=") return i;
  }
  return src.length;
}

/** Конец вызова, начатого открывающей скобкой на позиции `open`. */
function callEnd(src: string, open: number): number {
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === "(") depth++;
    else if (src[i] === ")" && --depth === 0) return i;
  }
  return src.length;
}

const BAD = /\/locations\/open|locationsOpenHref\(/;

describe("/locations/open — только обычной ссылкой", () => {
  it("не встречается внутри <Link> и router.push/replace/prefetch", () => {
    const hits: string[] = [];
    for (const file of FILES) {
      const src = readFileSync(file, "utf8");
      for (const m of src.matchAll(/<Link\b/g)) {
        const body = src.slice(m.index!, elementEnd(src, m.index!) + 1);
        if (BAD.test(body)) hits.push(`${file}: ${body.slice(0, 120).replace(/\s+/g, " ")}`);
      }
      for (const m of src.matchAll(/router\.(?:push|replace|prefetch)\s*\(/g)) {
        const open = m.index! + m[0].length - 1;
        const args = src.slice(open, callEnd(src, open) + 1);
        if (BAD.test(args)) hits.push(`${file}: ${m[0].slice(0, -1)}${args.slice(0, 120)}`);
      }
    }
    expect(
      hits,
      `/locations/open меняет локацию запросом GET. <Link> предзагрузит его и молча переключит депо,\n` +
        `а клиентский переход (router.push/replace) не перерисует шапку. Рисуй обычной <a href>\n` +
        `(или DashLink — он сам выбирает <a> для такого адреса).\nМеста:\n${hits.join("\n")}`,
    ).toEqual([]);
  });

  /**
   * Кто строит адрес → какие файлы его рисуют. «self» — файл рисует его сам.
   * Новый производитель — сначала найди, кем рисуется его ссылка, потом впиши.
   */
  const PRODUCERS: Record<string, string[]> = {
    // Штрафы всех локаций одним списком (решение владельца №259): карточка — через DashLink.
    "src/app/(app)/incidents/fines/page.tsx": ["self"],
    // ДТП всех локаций одним списком (решение владельца №275): карточка — через DashLink.
    "src/app/(app)/incidents/accidents/page.tsx": ["self"],
    "src/app/(app)/locations/pick/page.tsx": ["self"],
    "src/components/locations/record-elsewhere.tsx": ["self"],
    // «Hauptstandort» = вся фирма (12.10): кнопки локаций над разделом по одной локации.
    "src/components/locations/head-only-note.tsx": ["self"],
    "src/components/dashboard/fleet-dashboard.tsx": ["src/components/dashboard/list-card.tsx"],
    "src/components/dashboard/deadline-strip.tsx": ["self", "src/components/dashboard/deadline-group.tsx"],
    "src/components/personnel/attention-names.tsx": ["self"],
    // Warenschaden (268): требование в другом депо — из карточки жалобы и карточки сотрудника.
    "src/components/complaints/warenschaden-block.tsx": ["self"],
    "src/components/personnel/employee-warenschaden-section.tsx": ["self"],
    "src/lib/dashboard/upcoming.ts": ["src/components/dashboard/list-card.tsx"],
    "src/lib/dashboard/scoped-reminders.ts": ["src/components/dashboard/attention-card.tsx"],
    "src/lib/fleet/fleet-view.tsx": ["self", "src/components/fleet/vehicle-card.tsx"],
    "src/lib/personnel/roster-view.tsx": ["self"],
    "src/lib/reminders/scope-href.ts": ["src/app/(app)/reminders/page.tsx"],
    // KEPgeo «Hauptstandort» (29.10): карточка машины другого депо из листа на общей карте.
    "src/components/kepgeo/vehicle-sheet.tsx": ["self"],
    // Аудит топлива (12.11): «норму меняют в „Операции → Туры“» — в «Туры» локации машины.
    "src/lib/tours/flex-norm-link.ts": ["src/components/fuel-audit/finding-list.tsx"],
    // Push огнетушителя: адрес уходит в уведомление, тап открывает его sw.js полным переходом.
    "src/lib/inspection/fx-reminders-server.ts": ["push"],
    "src/lib/inspection/missing-push-server.ts": ["push"],
  };
  const HELPER = "src/lib/auth/scope.ts";

  it("каждый, кто строит адрес хелпером, есть в таблице", () => {
    const actual = FILES.filter((f) => f !== HELPER && /locationsOpenHref\(/.test(readFileSync(f, "utf8"))).sort();
    expect(
      actual,
      `Список производителей ссылок /locations/open изменился. Новый — проверь, что его адрес\n` +
        `рисуется <a> или DashLink (не <Link>), и впиши в PRODUCERS вместе с рисующими файлами;\n` +
        `пропавший — убери.`,
    ).toEqual(Object.keys(PRODUCERS).sort());
  });

  /** Файл рисует такой адрес обычной ссылкой: через DashLink или своей веткой на <a>. */
  function rendersPlainAnchor(src: string): boolean {
    if (/<DashLink\b/.test(src)) return true;
    if (/<a\b[^>]*href=\{[^}]*locationsOpenHref\(/.test(src)) return true;
    return /startsWith\("\/locations\/open"\)\)\s*\{\s*return\s*\(\s*<a\b/.test(src);
  }

  it("рисующие файлы используют <a> или DashLink", () => {
    const bad: string[] = [];
    for (const [producer, sinks] of Object.entries(PRODUCERS)) {
      for (const sink of sinks) {
        // «redirect» — адрес не рисуется, файл отдаёт его серверным redirect().
        if (sink === "redirect") {
          if (!/redirect\([^;]*locationsOpenHref\(/.test(readFileSync(producer, "utf8"))) bad.push(`${producer} → redirect`);
          continue;
        }
        // «push» — адрес уходит в `url` уведомления; тап по нему sw.js открывает
        // полным переходом (openWindow / WindowClient.navigate), не клиентским.
        if (sink === "push") {
          const sw = readFileSync("public/sw.js", "utf8");
          const ok =
            /url:\s*[^,\n]*locationsOpenHref\(/.test(readFileSync(producer, "utf8")) &&
            /clients\.openWindow\(target\)/.test(sw) &&
            /\.navigate\(target\)/.test(sw);
          if (!ok) bad.push(`${producer} → push (public/sw.js)`);
          continue;
        }
        const file = sink === "self" ? producer : sink;
        if (!rendersPlainAnchor(readFileSync(file, "utf8"))) bad.push(`${producer} → ${file}`);
      }
    }
    expect(
      bad,
      `Компонент рисует адрес /locations/open, но в нём нет ни DashLink, ни ветки\n` +
        `startsWith("/locations/open") → <a>. Без них ссылка уйдёт в <Link> с предзагрузкой.\n${bad.join("\n")}`,
    ).toEqual([]);
  });

  it("DashLink рисует /locations/open обычной <a>", () => {
    const src = readFileSync("src/components/dashboard/dash-link.tsx", "utf8");
    expect(src).toMatch(/if \(href\.startsWith\("\/locations\/open"\)\) \{\s*return \(\s*<a href=\{href\}/);
  });
});

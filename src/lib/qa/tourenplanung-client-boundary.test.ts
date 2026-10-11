// Сторож: серверный файл Tourenplanung берёт из клиентского модуля только компоненты и типы.
//
// В модуле с "use client" КАЖДЫЙ экспорт для серверного кода — клиентская ссылка: её можно
// отрисовать как компонент или передать в пропсы, но не вызвать. 11.10 месячный лист
// курьеров (серверный компонент) вызвал `monthCellKey()` из `courier-month-host.tsx` —
// страница упала при первом же открытии («Attempted to call monthCellKey() from the server
// but monthCellKey is on the client», React #441). Ни тесты в jsdom, ни `tsc`, ни сборка
// этого не видят: для них это обычная функция. Ловит только отрисовка — поэтому сторож.
//
// Правило: из клиентского модуля серверный файл импортирует либо тип, либо имя с заглавной
// буквы (компонент). Функцию, нужную обеим сторонам, кладут в модуль без "use client"
// (`src/lib/tourenplanung/**`).
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { describe, expect, it } from "vitest";

const COMPONENTS = "src/components/tourenplanung";
const isSource = (name: string) => /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name);
const sourcesIn = (dir: string) => readdirSync(dir).filter(isSource).map((name) => join(dir, name));
const isClient = (file: string) => /^\s*(?:\/\/[^\n]*\n|\/\*[\s\S]*?\*\/|\s)*["']use client["']/.test(readFileSync(file, "utf8"));

/** Файл модуля по строке импорта; null — не наш модуль (пакет, другой каталог без файла). */
function resolve(from: string, spec: string): string | null {
  const base = spec.startsWith("@/") ? join("src", spec.slice(2)) : spec.startsWith(".") ? normalize(join(dirname(from), spec)) : null;
  if (!base) return null;
  return [`${base}.tsx`, `${base}.ts`, join(base, "index.tsx"), join(base, "index.ts")].find((f) => existsSync(f)) ?? null;
}

/** Имена-значения (не типы), импортированные файлом из модуля: «имя в модуле», как оно экспортировано. */
function valueImports(source: string): { spec: string; names: string[] }[] {
  const out: { spec: string; names: string[] }[] = [];
  for (const m of source.matchAll(/^import\s+(type\s+)?([^;'"]*?)\s+from\s+["']([^"']+)["']/gms)) {
    if (m[1]) continue; // import type { … } — целиком типы
    const clause = m[2];
    const names: string[] = [];
    const braces = /\{([\s\S]*)\}/.exec(clause);
    for (const part of (braces?.[1] ?? "").split(",")) {
      const item = part.trim();
      if (!item || /^type\s/.test(item)) continue;
      names.push(item.split(/\s+as\s+/)[0].trim());
    }
    const rest = clause.replace(/\{[\s\S]*\}/, "").split(",").map((x) => x.trim()).filter(Boolean);
    for (const item of rest) names.push(item.startsWith("*") ? "*" : item); // default-импорт или пространство имён
    out.push({ spec: m[3], names });
  }
  return out;
}

describe("valueImports — разбор импортов (контроль сторожа)", () => {
  it("типы отброшены, значения и переименования — по имени в модуле", () => {
    const src = [
      'import Link from "next/link";',
      'import type { A } from "./a";',
      'import { B, type C, d as e,',
      '  f } from "./b";',
      'import G, { h } from "./c";',
      'import * as ns from "./d";',
      'import "./side-effect";',
    ].join("\n");
    expect(valueImports(src)).toEqual([
      { spec: "next/link", names: ["Link"] },
      { spec: "./b", names: ["B", "d", "f"] },
      { spec: "./c", names: ["h", "G"] },
      { spec: "./d", names: ["*"] },
    ]);
  });
});

describe("Tourenplanung: серверный код не вызывает экспорты клиентских модулей", () => {
  const clientModules = new Set(sourcesIn(COMPONENTS).filter(isClient));
  // Серверная сторона раздела: страница, серверные компоненты, выгрузки и чистая логика.
  const serverFiles = [
    "src/app/(app)/tourenplanung/page.tsx",
    ...sourcesIn(COMPONENTS).filter((f) => !clientModules.has(f)),
    "src/app/api/tourenplanung/courier-month/route.ts",
    "src/app/api/tourenplanung/export/route.ts",
    ...sourcesIn("src/lib/tourenplanung"),
  ];

  it("сторож видит обе стороны: клиентские модули и серверные файлы найдены", () => {
    const names = [...clientModules].map((f) => f.split("/").pop());
    for (const name of ["courier-month-host.tsx", "courier-day.tsx", "courier-sheet.tsx", "board-view.tsx", "pair-card.tsx", "print-button.tsx"]) {
      expect(names).toContain(name);
    }
    for (const file of ["courier-month-sheet.tsx", "wall-sheet.tsx"]) {
      expect(serverFiles).toContain(join(COMPONENTS, file));
      expect(clientModules.has(join(COMPONENTS, file))).toBe(false);
    }
    for (const file of serverFiles) expect(existsSync(file), file).toBe(true);
  });

  it("из клиентского модуля — только компоненты (имя с заглавной) и типы", () => {
    const bad: string[] = [];
    for (const file of serverFiles) {
      for (const { spec, names } of valueImports(readFileSync(file, "utf8"))) {
        const target = resolve(file, spec);
        if (!target || !clientModules.has(target)) continue;
        for (const name of names) if (!/^[A-Z]/.test(name)) bad.push(`${file}: ${name} из ${spec}`);
      }
    }
    expect(
      bad,
      "Серверный файл берёт из модуля с \"use client\" не компонент: на сервере это клиентская ссылка, " +
        "вызов падает при отрисовке («Attempted to call … from the server»). Перенеси функцию в модуль " +
        "без \"use client\" (src/lib/tourenplanung/**) и импортируй оттуда с обеих сторон.",
    ).toEqual([]);
  });

  it("серверные компоненты раздела не стали клиентскими незаметно (иначе сторож их не проверяет)", () => {
    expect(isClient("src/app/(app)/tourenplanung/page.tsx")).toBe(false);
    expect(isClient(join(COMPONENTS, "courier-month-sheet.tsx"))).toBe(false);
  });
});

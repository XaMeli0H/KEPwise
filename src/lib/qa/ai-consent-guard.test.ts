// Сторож: каждый роут, который зовёт модель с данными пользователя, проверяет согласие
// человека на ИИ (272, Apple 5.1.2(i)).
//
// Три слоя ИИ живут независимо: выключатель фирмы, право человека и его согласие.
// Первые два держат `aiOrgStatus` и `hasAiAccess`; третий — `hasAiConsent`. Новый роут
// с `createOrgAiClient` (напрямую или через обёртку из src/lib) без этой проверки молча
// отправит данные провайдеру без разрешения — ни сборка, ни тесты этого не заметят,
// а заметит ревьюер Apple или аудитор. Поэтому граф импортов строится здесь:
// от файлов, где создаётся клиент организации, вверх к роутам.
//
// Чат ассистента (`src/app/api/assistant/route.ts`) согласием не отказывает, а выбирает
// режим: без согласия — «guide», только справочник по программе (guide_lookup) без данных
// фирмы и людей; инструменты данных и записи — только с согласием. Проверка `hasAiConsent(`
// там остаётся и стоит после `aiOrgStatus` — сторож держит это так же, как у остальных.
//
// Исключения перечислены явно: платформенный недельный отчёт идёт через
// `createPlatformAiClient`, псевдонимизирован и людей не содержит — согласия
// сотрудников фирм там нет и не нужно (спек).
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = resolve(import.meta.dirname, "..", "..", "..");
const FACTORY = "src/lib/ai/client.ts";
const GUARD = "hasAiConsent(";

/** Роуты, которым согласие человека не нужно, — с причиной. */
const EXEMPT: Record<string, string> = {
  // Cron платформы: отчёт владельцу по псевдонимизированным цифрам, без данных людей.
  "src/app/api/platform/weekly-report/route.ts": "платформенный отчёт, createPlatformAiClient",
};

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\./.test(name)) out.push(p);
  }
  return out;
}

const rel = (abs: string) => abs.slice(ROOT.length + 1);
const stripComments = (src: string) => src.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, "");

/** `@/x/y` или `./y` → относительный путь файла в репозитории; не нашли — null. */
function resolveImport(fromFile: string, spec: string): string | null {
  let base: string;
  if (spec.startsWith("@/")) base = join(ROOT, "src", spec.slice(2));
  else if (spec.startsWith(".")) base = resolve(dirname(join(ROOT, fromFile)), spec);
  else return null;
  for (const cand of [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts"), join(base, "index.tsx")]) {
    if (existsSync(cand) && statSync(cand).isFile()) return rel(cand);
  }
  return null;
}

function importsOf(file: string, src: string): string[] {
  const out: string[] = [];
  // `import type` не исполняется — тип из обёртки ИИ клиент к модели не ведёт.
  for (const m of src.matchAll(/^\s*import\s+(?!type\b)[^;]*?from\s+["']([^"']+)["']/gm)) {
    const r = resolveImport(file, m[1]);
    if (r) out.push(r);
  }
  return out;
}

describe("согласие человека на ИИ проверяется в каждом роуте с данными пользователя", () => {
  it("роуты, ведущие к createOrgAiClient, зовут hasAiConsent (кроме явных исключений)", () => {
    const files = walk(join(ROOT, "src")).map(rel);
    const sources = new Map(files.map((f) => [f, stripComments(readFileSync(join(ROOT, f), "utf8"))]));

    // Файлы, откуда зовётся модель: клиент организации (данные людей) и платформенный
    // (его роуты обязаны стоять в EXEMPT с причиной — чтобы исключение было осознанным).
    const seeds = files.filter((f) => f !== FACTORY && /\bcreate(?:Org|Platform)AiClient\s*\(/.test(sources.get(f)!));
    expect(seeds.length, "ни одного вызова createOrgAiClient — сторож ослеп").toBeGreaterThan(0);

    // Кто импортирует кого (только исполняемые импорты).
    const importers = new Map<string, string[]>();
    for (const f of files) {
      for (const dep of importsOf(f, sources.get(f)!)) {
        importers.set(dep, [...(importers.get(dep) ?? []), f]);
      }
    }

    // Транзитивное замыкание вверх: всё, что (через обёртки) доходит до модели.
    const reaches = new Set<string>(seeds);
    const queue = [...seeds];
    while (queue.length) {
      const f = queue.pop()!;
      for (const up of importers.get(f) ?? []) {
        if (!reaches.has(up)) {
          reaches.add(up);
          queue.push(up);
        }
      }
    }

    const routes = files.filter((f) => f.startsWith("src/app/api/") && /\/route\.ts$/.test(f) && reaches.has(f));
    expect(routes.length, "ни один роут не доходит до модели — граф импортов сломан").toBeGreaterThan(0);

    const missing = routes.filter((f) => !(f in EXEMPT) && !sources.get(f)!.includes(GUARD));
    expect(
      missing,
      "Роут зовёт модель с данными пользователя без проверки согласия человека на ИИ.\n" +
        "После hasAiAccess добавь: if (!hasAiConsent(session)) return Response.json({ error: \"aiConsentRequired\" }, { status: 403 });\n" +
        "(для Warenschaden — причина ai_consent_required в теле 200). Платформенный роут без данных людей — в EXEMPT с причиной.",
    ).toEqual([]);

    // Исключение, которое больше не ведёт к модели, — мусор в списке.
    const stale = Object.keys(EXEMPT).filter((f) => !reaches.has(f));
    expect(stale, "EXEMPT называет роут, который к модели не ведёт — убери").toEqual([]);
  });

  // Явный список из спека — чтобы переименование роута не прошло незамеченным.
  const USER_ROUTES = [
    "src/app/api/assistant/route.ts",
    "src/app/api/assistant/suggestions/route.ts",
    "src/app/api/assistant/complaint-photo/route.ts",
    "src/app/api/warenschaden/document/route.ts",
    "src/app/api/ai/damage-marks/route.ts",
    "src/app/api/import/analyze/route.ts",
    "src/app/api/marktzugang/analyze/route.ts",
  ];

  it("семь точек ИИ пользователя названы и защищены", () => {
    for (const f of USER_ROUTES) {
      const src = stripComments(readFileSync(join(ROOT, f), "utf8"));
      expect(src.includes(GUARD), `${f}: нет hasAiConsent`).toBe(true);
    }
  });

  it("согласие спрашивается после выключателя фирмы, а не до него", () => {
    // Порядок — часть защиты (/qa 19.10): фирма с выключенным ИИ не должна просить
    // согласие у человека — иначе диалог «на что соглашаюсь» открывается там, где ИИ
    // всё равно не работает. Сессия → право → статус/настройка фирмы → согласие.
    const STATUS = /\b(?:aiOrgStatus|aiOrgConfigured|damageAiConfigured)\s*\(/;
    for (const f of USER_ROUTES) {
      const src = stripComments(readFileSync(join(ROOT, f), "utf8"));
      const statusAt = src.search(STATUS);
      const consentAt = src.indexOf(GUARD);
      expect(statusAt, `${f}: нет проверки выключателя фирмы (aiOrgStatus/aiOrgConfigured/damageAiConfigured)`).toBeGreaterThan(-1);
      expect(
        consentAt,
        `${f}: hasAiConsent стоит раньше проверки выключателя фирмы — перенеси после веток "off"/"not_configured"`,
      ).toBeGreaterThan(statusAt);
    }
  });
});

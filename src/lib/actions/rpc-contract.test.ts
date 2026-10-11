// Сторож «работает на моках, падает на настоящей базе».
//
// PostgREST связывает аргументы `supabase.rpc(fn, {...})` ПО ИМЕНАМ. Опечатка в имени
// параметра (`p_vehicle_id` вместо `p_vehicle`) не ловится ни типами (rpc принимает любой
// объект), ни тестами с подменённым клиентом — отказ приходит только от живой базы:
// «Could not find the function … in the schema cache». Так TS-слой ремонтов мог разойтись
// с миграцией 248 (она писалась позже, чем действия).
//
// Правило: каждый `rpc("имя", { … })` и `call(supabase, "имя", { … })` в любом не-тестовом
// файле src/ для функций мастерской/ремонтов называет функцию, которая есть в SQL, и передаёт
// только объявленные в ней параметры; параметр без умолчания обязателен. Объявление берётся
// из САМОЙ ПОЗДНЕЙ миграции (по порядку имён файлов), право authenticated — по последним
// grant/revoke, поэтому миграция 249+ с другим списком параметров тоже проверяется.
// Второй аргумент обязан быть литералом объекта: переменную сторож не прочтёт.
//
// Не ловит: ключи внутри jsonb-payload и типы значений — это проверяет smoke-скрипт SQL.

import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const MIGRATIONS = "supabase/migrations";
const SRC = "src";
/** Функции мастерской/ремонтов и хелперы прав, чьи вызовы сторож проверяет в любом файле src/. */
const WATCHED = /^(repair_|workshop_repair_|vehicle_open_repairs$|vehicle_repair_history$|module_company_ids$|edit_company_ids$)/;
const EXPECTED_CLIENT_FUNCTIONS = [
  "repair_add_one_off_part", "repair_add_stock_part", "repair_cancel", "repair_create", "repair_delete",
  "repair_record_done", "repair_remove_part", "repair_restore", "repair_set_part_price", "repair_set_stage",
  "repair_update", "vehicle_open_repairs", "vehicle_repair_history", "workshop_repair_vehicles",
];

type Param = { name: string; required: boolean };
type Fn = { params: Param[]; file: string };

/** Режет по запятым первого уровня (скобки и кавычки не разбивают). */
function splitTop(src: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  let quote = "";
  for (const ch of src) {
    if (quote) {
      cur += ch;
      if (ch === quote) quote = "";
      continue;
    }
    if (ch === "'" || ch === '"') quote = ch;
    if ("([{".includes(ch)) depth++;
    if (")]}".includes(ch)) depth--;
    if (ch === "," && depth === 0) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur);
  return out.map((s) => s.trim()).filter(Boolean);
}

/** `create [or replace] function public.name(params) returns` → имя → параметры. */
function functionsIn(sql: string, file: string): Map<string, Fn> {
  const found = new Map<string, Fn>();
  const re = /create\s+(?:or\s+replace\s+)?function\s+public\.([a-z_0-9]+)\s*\(([\s\S]*?)\)\s*returns\b/gi;
  for (const m of sql.matchAll(re)) {
    const params = splitTop(m[2]).map((p) => {
      const name = p.match(/^(?:(?:in|out|inout|variadic)\s+)?([a-z_0-9]+)\s/i)?.[1] ?? "";
      return { name, required: !/\sdefault\s|\s=\s/i.test(p) };
    });
    found.set(m[1], { params, file });
  }
  return found;
}

// Все миграции по порядку: у функции — последнее объявление и итог grant/revoke для authenticated.
const declarations = new Map<string, Fn>();
const grantState = new Map<string, boolean>();
for (const f of readdirSync(MIGRATIONS).filter((x) => x.endsWith(".sql")).sort()) {
  const path = join(MIGRATIONS, f);
  const sql = readFileSync(path, "utf8");
  for (const [name, fn] of functionsIn(sql, path)) declarations.set(name, fn);
  const events: { at: number; name: string; to: boolean }[] = [];
  for (const m of sql.matchAll(/grant\s+execute\s+on\s+function\s+public\.([a-z_0-9]+)\s*\([^)]*\)\s*to\s+authenticated/gi)) {
    events.push({ at: m.index!, name: m[1], to: true });
  }
  for (const m of sql.matchAll(/revoke\s+[a-z\s]+?on\s+function\s+public\.([a-z_0-9]+)\s*\([^)]*\)\s*from\s+[^;]*\bauthenticated/gi)) {
    events.push({ at: m.index!, name: m[1], to: false });
  }
  for (const e of events.sort((a, b) => a.at - b.at)) grantState.set(e.name, e.to);
}
const isGranted = (name: string): boolean => grantState.get(name) === true;

/** Литерал объекта с позиции открывающей скобки → ключи первого уровня. */
function objectKeys(src: string, open: number): string[] {
  let depth = 0;
  let quote = "";
  for (let i = open; i < src.length; i++) {
    const ch = src[i];
    if (quote) {
      if (ch === quote && src[i - 1] !== "\\") quote = "";
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") quote = ch;
    else if ("([{".includes(ch)) depth++;
    else if (")]}".includes(ch)) {
      depth--;
      if (depth === 0) {
        return splitTop(src.slice(open + 1, i)).map(
          (item) => item.replace(/\/\/.*$/gm, "").trim().match(/^([A-Za-z_0-9]+)\s*(?::|$)/)?.[1] ?? `<?${item.slice(0, 30)}>`,
        );
      }
    }
  }
  throw new Error("object literal is not closed");
}

/** Не-тестовые .ts/.tsx под src/. */
function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...sourceFiles(path));
    else if (/\.tsx?$/.test(name) && !/\.test\./.test(name)) out.push(path);
  }
  return out;
}

type Call = { source: string; fn: string; keys: string[] | null };

/**
 * Вызовы `.rpc("fn"` и `call(supabase, "fn"` для наблюдаемых функций. keys = null — второго
 * аргумента нет; ошибка в `bad` — второй аргумент не литерал объекта. Имя-переменная с
 * объектом (`rpc(fn, {`) раскрывается по union-типу в том же файле.
 */
function callsIn(path: string): { calls: Call[]; bad: string[] } {
  return scanSource(path, readFileSync(path, "utf8"));
}

/** Разбор текста файла (отдельно от чтения — на нём стоит самопроверка сканера). */
function scanSource(path: string, src: string): { calls: Call[]; bad: string[] } {
  const calls: Call[] = [];
  const bad: string[] = [];
  const re = /(?:\.rpc|\bcall)(?:<[^>()]*>)?\(\s*(?:supabase\s*,\s*)?("[a-z_0-9]+"|[A-Za-z_][A-Za-z_0-9]*)\s*(\)|,\s*(\{)?)/g;
  for (const m of src.matchAll(re)) {
    const isLiteral = m[1].startsWith('"');
    const hasObject = Boolean(m[3]);
    if (isLiteral) {
      const fn = m[1].slice(1, -1);
      if (!WATCHED.test(fn)) continue;
      if (m[2] === ")") calls.push({ source: path, fn, keys: null });
      else if (hasObject) calls.push({ source: path, fn, keys: objectKeys(src, m.index! + m[0].length - 1) });
      else bad.push(`${path}: rpc("${fn}", …) — второй аргумент не литерал объекта; впиши объект прямо в вызов, иначе сторож не проверит имена параметров`);
      continue;
    }
    if (!hasObject) continue; // rpc(fn, args) в общем помощнике — имя не известно, смотрят вызовы helper'а
    const union = src.match(new RegExp(`\\b${m[1]}\\s*:\\s*((?:"[a-z_0-9]+"\\s*\\|?\\s*)+)`));
    const names = union ? [...union[1].matchAll(/"([a-z_0-9]+)"/g)].map((x) => x[1]) : [];
    if (!names.length) {
      bad.push(`${path}: rpc(${m[1]}, {…}) — имя функции не литерал и не union из строк; сторож не докажет, что оно не ведёт к функциям мастерской. Впиши литерал или объяви тип как "a" | "b"`);
      continue;
    }
    const keys = objectKeys(src, m.index! + m[0].length - 1);
    for (const fn of names.filter((n) => WATCHED.test(n))) calls.push({ source: path, fn, keys });
  }
  return { calls, bad };
}

const scanned = sourceFiles(SRC).map((p) => ({ path: p, ...callsIn(p) }));
const allCalls = scanned.flatMap((s) => s.calls);

describe("самопроверка сканера", () => {
  it("имя-переменная без union помечается, с union — раскрывается", () => {
    expect(scanSource("x.ts", "await supabase.rpc(fnVar, { p_a: 1 });").bad).toHaveLength(1);
    const ok = scanSource("x.ts", 'function f(fn: "repair_create" | "repair_delete") { return supabase.rpc(fn, { p_vehicle: 1 }); }');
    expect(ok.bad).toEqual([]);
    expect(ok.calls.map((c) => c.fn)).toEqual(["repair_create", "repair_delete"]);
  });

  it("обобщённый вызов .rpc<T>(\"fn\", …) виден; переменная вторым аргументом — ошибка", () => {
    const g = scanSource("x.ts", 'await supabase.rpc<Row[]>("vehicle_open_repairs", { p_vehicle: id });');
    expect(g.calls).toEqual([{ source: "x.ts", fn: "vehicle_open_repairs", keys: ["p_vehicle"] }]);
    expect(scanSource("x.ts", 'supabase.rpc<Row>("repair_cancel", args)').bad).toHaveLength(1);
  });
});

describe("разбор миграций", () => {
  it("14 клиентских функций мастерской объявлены и выданы authenticated (последним grant)", () => {
    for (const name of EXPECTED_CLIENT_FUNCTIONS) {
      expect(declarations.has(name), `${name}: нет объявления ни в одной миграции`).toBe(true);
      expect(isGranted(name), `${name}: итоговый grant execute to authenticated отсутствует`).toBe(true);
    }
    expect(declarations.get("repair_create")!.params.map((p) => p.name)).toEqual(["p_vehicle", "p_odometer", "p_description", "p_cause"]);
    expect(declarations.get("repair_add_one_off_part")!.params).toHaveLength(6);
    expect(declarations.get("repair_sync_vehicle_status")!.params.find((p) => p.name === "p_before")!.required).toBe(false);
  });

  it("сторож видит вызовы (не пуст)", () => {
    expect(allCalls.length).toBeGreaterThanOrEqual(14);
  });
});

describe("rpc-вызовы слоя данных совпадают с SQL по именам", () => {
  it("второй аргумент — всегда литерал объекта", () => {
    expect(scanned.flatMap((s) => s.bad)).toEqual([]);
  });

  for (const c of allCalls) {
    it(`${c.source}: ${c.fn}(${(c.keys ?? []).join(", ")})`, () => {
      const declared = declarations.get(c.fn);
      expect(declared, `Функции public.${c.fn} нет ни в одной миграции. PostgREST ответит «Could not find the function».`).toBeDefined();
      const needsGrant = EXPECTED_CLIENT_FUNCTIONS.includes(c.fn);
      expect(!needsGrant || isGranted(c.fn),
        `public.${c.fn} не выдана роли authenticated (по последним grant/revoke) — клиент получит permission denied`).toBe(true);
      const names = declared!.params.map((p) => p.name);
      const keys = c.keys ?? [];
      const unknown = keys.filter((k) => !names.includes(k));
      expect(unknown, `Неизвестные параметры ${unknown.join(", ")} у ${c.fn}. SQL (${declared!.file}) объявляет: ${names.join(", ") || "—"}. PostgREST связывает по именам.`).toEqual([]);
      const missing = declared!.params.filter((p) => p.required && !keys.includes(p.name)).map((p) => p.name);
      expect(missing, `Не переданы обязательные параметры ${missing.join(", ")} у ${c.fn} (в SQL нет default).`).toEqual([]);
    });
  }

  it("каждую из 14 клиентских функций TS-слой где-то вызывает", () => {
    const used = new Set(allCalls.map((c) => c.fn));
    const unused = EXPECTED_CLIENT_FUNCTIONS.filter((n) => !used.has(n));
    expect(unused, `Выданы клиенту, но TS их не зовёт: ${unused.join(", ")}`).toEqual([]);
  });
});

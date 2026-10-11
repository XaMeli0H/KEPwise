// Сторож «работает на моках, падает на настоящей базе».
//
// PostgREST связывает аргументы `supabase.rpc(fn, {...})` ПО ИМЕНАМ. Опечатка в имени
// параметра (`p_vehicle_id` вместо `p_vehicle`) не ловится ни типами (rpc принимает любой
// объект), ни тестами с подменённым клиентом — отказ приходит только от живой базы:
// «Could not find the function … in the schema cache». Так TS-слой ремонтов мог разойтись
// с миграцией 248 (она писалась позже, чем действия).
//
// Правило: каждый `rpc("имя", { … })` и `call(supabase, "имя", { … })` в слое данных ремонтов
// называет функцию, которая есть в SQL, и передаёт только объявленные в ней параметры;
// параметр без умолчания обязателен. Функции 248 разбираются из файла миграции, остальные
// (хелперы прав 143) — из самой поздней миграции, где они объявлены.
//
// Не ловит: ключи внутри jsonb-payload и типы значений — это проверяет smoke-скрипт SQL.

import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const MIGRATIONS = "supabase/migrations";
const MIGRATION_248 = join(MIGRATIONS, "20261011102000_248_repair_functions.sql");
const SOURCES = [
  "src/lib/actions/repairs.ts",
  "src/lib/maintenance/query.ts",
  "src/lib/workshop/query.ts",
  "src/lib/workshop/require-server.ts",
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

/** Имена, выданные роли authenticated: `grant execute on function public.name(` … */
function grantedIn(sql: string): Set<string> {
  const out = new Set<string>();
  for (const m of sql.matchAll(/grant\s+execute\s+on\s+function\s+public\.([a-z_0-9]+)\s*\([^)]*\)\s*to\s+authenticated/gi)) {
    out.add(m[1]);
  }
  return out;
}

const sql248 = readFileSync(MIGRATION_248, "utf8");
const fns248 = functionsIn(sql248, MIGRATION_248);
const granted248 = grantedIn(sql248);

/** Самое позднее объявление функции среди всех миграций (имена файлов упорядочены по времени). */
function latestDeclaration(name: string): Fn | undefined {
  let latest: Fn | undefined;
  for (const f of readdirSync(MIGRATIONS).filter((x) => x.endsWith(".sql")).sort()) {
    const path = join(MIGRATIONS, f);
    const fn = functionsIn(readFileSync(path, "utf8"), path).get(name);
    if (fn) latest = fn;
  }
  return latest;
}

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

type Call = { source: string; fn: string; keys: string[] };

/** Вызовы `.rpc("fn", {` и `call(supabase, "fn", {`; имя-переменная раскрывается по union-типу в том же файле. */
function callsIn(path: string): Call[] {
  const src = readFileSync(path, "utf8");
  const calls: Call[] = [];
  const re = /(?:\.rpc|\bcall)\(\s*(?:supabase\s*,\s*)?("[a-z_0-9]+"|[A-Za-z_][A-Za-z_0-9]*)\s*,\s*(\{)/g;
  for (const m of src.matchAll(re)) {
    const keys = objectKeys(src, m.index! + m[0].length - 1);
    if (m[1].startsWith('"')) {
      calls.push({ source: path, fn: m[1].slice(1, -1), keys });
      continue;
    }
    const union = src.match(new RegExp(`\\b${m[1]}\\s*:\\s*((?:"[a-z_0-9]+"\\s*\\|?\\s*)+)`));
    const names = union ? [...union[1].matchAll(/"([a-z_0-9]+)"/g)].map((x) => x[1]) : [];
    if (!names.length) {
      throw new Error(`${path}: rpc(${m[1]}, {…}) — имя функции не литерал и не union; сторож не может его проверить`);
    }
    for (const fn of names) calls.push({ source: path, fn, keys });
  }
  return calls;
}

describe("разбор миграции 248", () => {
  it("находит все 14 клиентских функций и их параметры", () => {
    expect([...granted248].sort()).toEqual(
      [
        "repair_add_one_off_part", "repair_add_stock_part", "repair_cancel", "repair_create", "repair_delete",
        "repair_record_done", "repair_remove_part", "repair_restore", "repair_set_part_price", "repair_set_stage",
        "repair_update", "vehicle_open_repairs", "vehicle_repair_history", "workshop_repair_vehicles",
      ].sort(),
    );
    for (const name of granted248) expect(fns248.has(name), name).toBe(true);
    expect(fns248.get("repair_create")!.params.map((p) => p.name)).toEqual(["p_vehicle", "p_odometer", "p_description", "p_cause"]);
    expect(fns248.get("repair_add_one_off_part")!.params).toHaveLength(6);
    expect(fns248.get("repair_sync_vehicle_status")!.params.find((p) => p.name === "p_before")!.required).toBe(false);
  });
});

describe("rpc-вызовы слоя данных совпадают с SQL по именам", () => {
  for (const source of SOURCES) {
    const calls = callsIn(source);

    it(`${source}: вызовы найдены`, () => {
      expect(calls.length, `в ${source} не найдено ни одного rpc с литералом аргументов — разбор сломан или вызовы ушли`).toBeGreaterThan(0);
    });

    for (const c of calls) {
      it(`${source}: ${c.fn}(${c.keys.join(", ")})`, () => {
        const declared = fns248.get(c.fn) ?? latestDeclaration(c.fn);
        expect(declared, `Функции public.${c.fn} нет ни в 248, ни в других миграциях. PostgREST ответит «Could not find the function».`).toBeDefined();
        if (fns248.has(c.fn)) {
          expect(granted248.has(c.fn), `public.${c.fn} не выдана роли authenticated в 248 — клиент получит permission denied`).toBe(true);
        }
        const names = declared!.params.map((p) => p.name);
        const unknown = c.keys.filter((k) => !names.includes(k));
        expect(unknown, `Неизвестные параметры ${unknown.join(", ")} у ${c.fn}. SQL (${declared!.file}) объявляет: ${names.join(", ") || "—"}. PostgREST связывает по именам.`).toEqual([]);
        const missing = declared!.params.filter((p) => p.required && !c.keys.includes(p.name)).map((p) => p.name);
        expect(missing, `Не переданы обязательные параметры ${missing.join(", ")} у ${c.fn} (в SQL нет default).`).toEqual([]);
      });
    }
  }

  it("каждую из 14 клиентских функций 248 TS-слой где-то вызывает", () => {
    const used = new Set(SOURCES.flatMap((s) => callsIn(s).map((c) => c.fn)));
    const unused = [...granted248].filter((n) => !used.has(n));
    expect(unused, `Выданы клиенту, но TS их не зовёт: ${unused.join(", ")}`).toEqual([]);
  });
});

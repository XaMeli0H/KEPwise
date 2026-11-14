#!/usr/bin/env node
// scripts/qa-cloud.mjs — какие миграции реально применены в облаке.
//
// Прод-секретов у агента нет, поэтому сверка идёт в два хода: скрипт собирает
// запрос-проверку, пользователь выполняет его в SQL Editor Supabase Cloud и
// вставляет ответ обратно; скрипт сравнивает с файлами и переписывает
// supabase/CLOUD.md.
//
// Почему не `supabase_migrations.schema_migrations`: туда пишет только CLI
// (`db push`), а миграции в облако применяются руками через SQL Editor —
// в таблице так и остались первые 16 строк. Поэтому проверяем по объектам:
// для каждой миграции берём то, что она создаёт или меняет (таблицу, колонку,
// функцию, политику, индекс, тип, триггер, ограничение, право), и спрашиваем
// базу, есть ли это. Миграция без проверяемого объекта (сид, чистые `update`)
// помечается `null` — «по слову человека», и так и записывается в CLOUD.md.
//
// Зачем: миграция 065 два дня считалась применённой, пока учёт расхода ИИ
// молча стоял. «Применена» — это ответ базы, а не память разговора.
//
// Запуск:
//   npm run qa:cloud                 # собирает запрос и кладёт его в буфер (macOS)
//   pbpaste | npm run qa:cloud       # сверяет вставленный ответ SQL Editor
//
// Ответ SQL Editor принимается в любом виде (Export → Copy as Markdown / JSON,
// или скопированная ячейка `report`): из текста вынимаются пары
// `<версия>:<true|false|null>`.
//
// Второй вопрос к базе — «нет ли в облаке ЛИШНЕГО». Сверка по объектам видит
// «применено», но не видит политику, которой нет ни в одной миграции: 12.09
// после 116 в облаке нашлись восемь политик с июня (026/027 попали туда
// черновиком с другими именами, `drop policy if exists` в 032 их пропустил), и
// они два с половиной месяца давали запись уровню «просмотр». Поэтому запрос
// несёт список политик локальной базы (docker) и возвращает те, что есть в
// облаке и отсутствуют локально — маркером `extra_policies=[…]` в `report`.
// Лишние политики = расхождение, CLOUD.md не переписывается.

import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { join } from "node:path";

const dir = join(process.cwd(), "supabase", "migrations");
const stateFile = join(process.cwd(), "supabase", "CLOUD.md");
/** Раздел CLOUD.md, который ведёт человек; скрипт переносит его при перезаписи. */
const MANUAL_HEADING = "## После выкладки кода";

// ---------------------------------------------------------------------------
// Разбор миграций

const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
// Кусок тела функции идёт в LIKE: обратный слэш там — экранирование, а `%` и `_` —
// подстановки. Без этого тело с `\m` или `\*` (фильтр ai.run_query, 239) никогда не
// находилось, и сверка врала «нет в облаке» про уже применённую миграцию (08.10).
const likeLiteral = (s) => String(s).replace(/[\\%_]/g, (c) => "\\" + c);
const ident = (s) => s.replace(/"/g, "").toLowerCase();
const rel = (s) => {
  const parts = ident(s).split(".");
  return parts.length === 1 ? `public.${parts[0]}` : parts.slice(-2).join(".");
};
const split = (r) => {
  const [schema, name] = r.split(".");
  return { schema, name };
};

function strip(sql) {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/--[^\n]*/g, " ")
    .replace(/\s+/g, " ");
}

// Все кандидаты одной миграции: что она создаёт (create), что убирает (drop),
// и что меняет (alter). Ключ — для сверки между миграциями.
function candidates(sql) {
  const s = strip(sql);
  const out = [];
  const add = (kind, key, probe, pri, mode = "create") => out.push({ kind, key, probe, pri, mode });
  let m;

  for (const re of [/create table (?:if not exists )?([\w."]+)/gi, /create (?:or replace )?(?:materialized )?view ([\w."]+)/gi]) {
    while ((m = re.exec(s))) {
      const r = rel(m[1]);
      add("table", r, `to_regclass(${q(r)}) is not null`, 1);
    }
  }
  const reType = /create type ([\w."]+)/gi;
  while ((m = reType.exec(s))) {
    const { schema, name } = split(rel(m[1]));
    add("type", `${schema}.${name}`, `exists (select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace where n.nspname = ${q(schema)} and t.typname = ${q(name)})`, 2);
  }
  const reSchema = /create schema (?:if not exists )?(\w+)/gi;
  while ((m = reSchema.exec(s))) add("schema", ident(m[1]), `exists (select 1 from pg_namespace where nspname = ${q(ident(m[1]))})`, 2);
  const reEnum = /alter type ([\w."]+) add value (?:if not exists )?'((?:[^']|'')+)'/gi;
  while ((m = reEnum.exec(s))) {
    const { schema, name } = split(rel(m[1]));
    const label = m[2].replace(/''/g, "'");
    add("enum", `${schema}.${name}=${label}`, `exists (select 1 from pg_enum e join pg_type t on t.oid = e.enumtypid join pg_namespace n on n.oid = t.typnamespace where n.nspname = ${q(schema)} and t.typname = ${q(name)} and e.enumlabel = ${q(label)})`, 2);
  }
  const reExt = /create extension (?:if not exists )?"?([\w-]+)"?/gi;
  while ((m = reExt.exec(s))) add("extension", ident(m[1]), `exists (select 1 from pg_extension where extname = ${q(ident(m[1]))})`, 2);

  const reAlter = /alter table (?:if exists )?(?:only )?([\w."]+) (.*?);/gi;
  while ((m = reAlter.exec(s))) {
    const r = rel(m[1]);
    const { schema, name } = split(r);
    const body = m[2];
    let c;
    const reAdd = /\badd (?:column )?(?:if not exists )?("?\w+"?)/gi;
    while ((c = reAdd.exec(body))) {
      const col = ident(c[1]);
      if (col === "constraint") {
        const k = /add constraint ("?\w+"?)/i.exec(c.input.slice(c.index));
        if (k) {
          add("constraint", `${r}::${ident(k[1])}`, `exists (select 1 from pg_constraint where conname = ${q(ident(k[1]))} and conrelid = to_regclass(${q(r)}))`, 6);
          out[out.length - 1].table = r;
          // Колонки, на которые ссылается ограничение: удаление колонки уносит его молча.
          out[out.length - 1].cols = new Set([...c.input.slice(c.index).toLowerCase().matchAll(/\b[a-z_][a-z0-9_]*\b/g)].map((x) => `column:${r}.${x[0]}`));
        }
        continue;
      }
      if (["primary", "unique", "check", "foreign", "exclude"].includes(col)) continue;
      add("column", `${r}.${col}`, `exists (select 1 from information_schema.columns where table_schema = ${q(schema)} and table_name = ${q(name)} and column_name = ${q(col)})`, 3);
      out[out.length - 1].table = r;
    }
    const reDropCon = /drop constraint (?:if exists )?("?\w+"?)/gi;
    while ((c = reDropCon.exec(body))) {
      add("constraint", `${r}::${ident(c[1])}`, `not exists (select 1 from pg_constraint where conname = ${q(ident(c[1]))} and conrelid = to_regclass(${q(r)}))`, 8, "drop");
    }
    const reRename = /rename (?:column )?("?\w+"?) to ("?\w+"?)/gi;
    while ((c = reRename.exec(body))) {
      const from = ident(c[1]);
      const to = ident(c[2]);
      add("column", `${r}.${to}`, `exists (select 1 from information_schema.columns where table_schema = ${q(schema)} and table_name = ${q(name)} and column_name = ${q(to)})`, 3);
      out[out.length - 1].table = r;
      add("column", `${r}.${from}`, null, 0, "drop");
    }
    const reDefault = /alter (?:column )?("?\w+"?) set default ('(?:[^']|'')*'|[\w.]+)/gi;
    while ((c = reDefault.exec(body))) {
      const col = ident(c[1]);
      const val = c[2].replace(/^'|'$/g, "").replace(/''/g, "'");
      add("default", `${r}.${col}=${val}`, `coalesce((select column_default from information_schema.columns where table_schema = ${q(schema)} and table_name = ${q(name)} and column_name = ${q(col)}), '') ilike ${q(`%${val}%`)}`, 7);
      out[out.length - 1].table = r;
    }
    const reDropCol = /drop (?:column )?(?:if exists )?("?\w+"?)/gi;
    while ((c = reDropCol.exec(body))) {
      const col = ident(c[1]);
      if (col === "constraint") continue;
      add("column", `${r}.${col}`, `not exists (select 1 from information_schema.columns where table_schema = ${q(schema)} and table_name = ${q(name)} and column_name = ${q(col)})`, 8, "drop");
    }
    const reRenameTable = /rename to ("?\w+"?)/i.exec(body);
    if (reRenameTable && !/rename (?:column )?"?\w+"? to/i.test(body)) {
      const to = `${schema}.${ident(reRenameTable[1])}`;
      add("table", to, `to_regclass(${q(to)}) is not null`, 1);
      add("table", r, null, 0, "drop");
    }
  }

  // Тело пересоздаваемого объекта (create or replace function, drop policy +
  // create policy с тем же именем): по нему различаем версии — см. plan().
  const tokens = (text) => {
    const set = new Set();
    // Пустой литерал `''` — часть пары, а не начало строки: иначе разбор сбивается на
    // один апостроф и дальше «строкой» становится код между литералами. Так в 170
    // токеном стал кусок тела, которого в базе нет ни в одной версии функции, и
    // применённая миграция читалась как «не применена» (сверено локально 22.09:
    // `''` стоит в `current_setting('request.jwt.claims', true), ''`).
    for (const t of text.matchAll(/'((?:[^']|'')*)'/g)) if (t[1]) set.add(`'${t[1]}`);
    for (const t of text.matchAll(/\b[a-z_][a-z0-9_]{3,}\b/g)) set.add(t[0]);
    return set;
  };
  const reFn = /create (?:or replace )?function ([\w."]+) ?\(/gi;
  while ((m = reFn.exec(s))) {
    const { schema, name } = split(rel(m[1]));
    const rest = s.slice(m.index);
    const dollar = /\$[\w]*\$[\s\S]*?\$[\w]*\$/.exec(rest);
    const body = dollar ? rest.slice(0, dollar.index + dollar[0].length) : rest.slice(0, rest.indexOf(";") + 1);
    add("function", `${schema}.${name}`, `exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = ${q(schema)} and p.proname = ${q(name)})`, 4);
    out[out.length - 1].body = tokens(body.toLowerCase());
    out[out.length - 1].bodyProbe = (tok) =>
      `exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = ${q(schema)} and p.proname = ${q(name)} and lower(pg_get_functiondef(p.oid)) like ${q(`%${likeLiteral(tok.replace(/^'/, ""))}%`)})`;
  }
  const reIdx = /create (?:unique )?index (?:concurrently )?(?:if not exists )?("?\w+"?) on ([\w."]+)/gi;
  while ((m = reIdx.exec(s))) {
    const { schema } = split(rel(m[2]));
    const r = `${schema}.${ident(m[1])}`;
    add("index", r, `to_regclass(${q(r)}) is not null`, 5);
    out[out.length - 1].table = rel(m[2]);
  }
  const reTrg = /create (?:or replace )?trigger ("?\w+"?) .*? on ([\w."]+)/gi;
  while ((m = reTrg.exec(s))) {
    const r = rel(m[2]);
    add("trigger", `${r}::${ident(m[1])}`, `exists (select 1 from pg_trigger where tgname = ${q(ident(m[1]))} and tgrelid = to_regclass(${q(r)}))`, 5);
    out[out.length - 1].table = r;
  }
  const rePol = /create policy ("[^"]+"|\w+) on ([\w."]+)/gi;
  while ((m = rePol.exec(s))) {
    const r = rel(m[2]);
    const { schema, name } = split(r);
    const pol = m[1].replace(/"/g, "");
    const rest = s.slice(m.index);
    const body = rest.slice(0, rest.indexOf(";") + 1);
    add("policy", `${r}::${pol.toLowerCase()}`, `exists (select 1 from pg_policies where schemaname = ${q(schema)} and tablename = ${q(name)} and policyname = ${q(pol)})`, 6);
    out[out.length - 1].table = r;
    out[out.length - 1].body = tokens(body.toLowerCase());
    out[out.length - 1].bodyProbe = (tok) =>
      `exists (select 1 from pg_policies where schemaname = ${q(schema)} and tablename = ${q(name)} and policyname = ${q(pol)} and lower(coalesce(qual, '') || ' ' || coalesce(with_check, '')) like ${q(`%${tok.replace(/^'/, "")}%`)})`;
  }

  const reDropTable = /drop (?:table|view) (?:if exists )?([\w."]+)/gi;
  while ((m = reDropTable.exec(s))) {
    const r = rel(m[1]);
    add("table", r, `to_regclass(${q(r)}) is null`, 8, "drop");
  }
  const reDropFn = /drop function (?:if exists )?([\w."]+)/gi;
  while ((m = reDropFn.exec(s))) {
    const { schema, name } = split(rel(m[1]));
    add("function", `${schema}.${name}`, `not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = ${q(schema)} and p.proname = ${q(name)})`, 8, "drop");
  }
  const reDropPol = /drop policy (?:if exists )?("[^"]+"|\w+) on ([\w."]+)/gi;
  while ((m = reDropPol.exec(s))) {
    const r = rel(m[2]);
    const { schema, name } = split(r);
    const pol = m[1].replace(/"/g, "");
    add("policy", `${r}::${pol.toLowerCase()}`, `not exists (select 1 from pg_policies where schemaname = ${q(schema)} and tablename = ${q(name)} and policyname = ${q(pol)})`, 8, "drop");
  }
  const reDropTrg = /drop trigger (?:if exists )?("?\w+"?) on ([\w."]+)/gi;
  while ((m = reDropTrg.exec(s))) {
    const r = rel(m[2]);
    add("trigger", `${r}::${ident(m[1])}`, `not exists (select 1 from pg_trigger where tgname = ${q(ident(m[1]))} and tgrelid = to_regclass(${q(r)}))`, 8, "drop");
  }

  // Права. Роль `public` — не роль для has_*_privilege; берём первую настоящую,
  // а если её нет — anon (он получает права только через public).
  const role = (list) => list.split(",").map((x) => x.trim().toLowerCase()).find((x) => x && x !== "public") ?? "anon";
  const priv = (list) => {
    const p = list.split(",")[0].trim().toLowerCase();
    return p === "all" || p === "all privileges" ? "INSERT" : p.toUpperCase();
  };
  const reRevokeAll = /revoke ([\w ,]+?) on all tables in schema public from ([\w ,]+?);/gi;
  while ((m = reRevokeAll.exec(s))) {
    const p = priv(m[1]);
    const r = role(m[2]);
    add("grant", `public.organizations:${r}:${p}=off`, `not has_table_privilege(${q(r)}, 'public.organizations', ${q(p)})`, 7, "alter");
  }
  const reRevokeFn = /revoke (?:all|execute)(?: privileges)? on function ([\w."]+ ?\([^)]*\)) from ([\w ,]+?);/gi;
  while ((m = reRevokeFn.exec(s))) {
    const sig = m[1].replace(/\s*\(/, "(").replace(/"/g, "");
    const fq = sig.includes(".") ? sig : `public.${sig}`;
    const r = role(m[2]);
    add("grant", `${fq}:${r}:EXECUTE=off`, `case when to_regprocedure(${q(fq)}) is null then false else not has_function_privilege(${q(r)}, ${q(fq)}, 'execute') end`, 7, "alter");
  }
  const reGrantFn = /grant execute on function ([\w."]+ ?\([^)]*\)) to ([\w ,]+?);/gi;
  while ((m = reGrantFn.exec(s))) {
    const sig = m[1].replace(/\s*\(/, "(").replace(/"/g, "");
    const fq = sig.includes(".") ? sig : `public.${sig}`;
    const r = role(m[2]);
    add("grant", `${fq}:${r}:EXECUTE=on`, `case when to_regprocedure(${q(fq)}) is null then false else has_function_privilege(${q(r)}, ${q(fq)}, 'execute') end`, 7, "alter");
  }
  const reRevokeTbl = /revoke ([\w ,]+?) on (?:table )?([\w."]+) from ([\w ,]+?);/gi;
  while ((m = reRevokeTbl.exec(s))) {
    if (/^all tables/i.test(m[2]) || /^function/i.test(m[2])) continue;
    const r0 = rel(m[2]);
    const p = priv(m[1]);
    const r = role(m[3]);
    add("grant", `${r0}:${r}:${p}=off`, `case when to_regclass(${q(r0)}) is null then false else not has_table_privilege(${q(r)}, ${q(r0)}, ${q(p)}) end`, 7, "alter");
    out[out.length - 1].table = r0;
  }
  return out;
}

// Выбор пробы для каждой миграции с учётом соседей:
//  - создаваемое позже удалено/переименовано → проба не годится;
//  - объект создаётся не в одной миграции (create or replace function,
//    drop policy + create policy с тем же именем) → проба не отличает
//    «применена эта» от «применена та», такие не берём;
//  - удаляемое позже создано заново → проба не годится.
function plan(migrations) {
  const all = migrations.map((m) => ({ ...m, cands: candidates(m.sql) }));
  const createdBy = new Map();
  const droppedBy = new Map();
  // Умолчание — пара «колонка=значение», но новое умолчание той же колонки
  // заменяет прежнее: 244 ставит ui_style='liquid', и проба 021 («liquid_black»)
  // читалась бы как «не применена». Поэтому замену ищем по колонке.
  const defaultBy = new Map();
  all.forEach((m, i) => {
    for (const c of m.cands) {
      if (c.kind === "default") {
        const col = c.key.split("=")[0];
        if (!defaultBy.has(col)) defaultBy.set(col, []);
        defaultBy.get(col).push(i);
      }
      const map = c.mode === "drop" ? droppedBy : c.mode === "create" ? createdBy : null;
      if (!map) continue;
      const k = `${c.kind}:${c.key}`;
      if (!map.has(k)) map.set(k, []);
      map.get(k).push(i);
    }
  });
  return all.map((m, i) => {
    const usable = m.cands
      .filter((c) => c.probe)
      .map((c) => {
        const k = `${c.kind}:${c.key}`;
        const created = createdBy.get(k) ?? [];
        const dropped = droppedBy.get(k) ?? [];
        // Объект живёт НА таблице (индекс, политика, триггер, ограничение, колонка, право), а
        // таблицу позже удалили: вместе с ней ушло и это, хотя ни один `drop` его не назвал.
        // 288 удалила `ai_feedback` — пробы 054 (её индекс) и 116 (её политика) прочитались
        // «не применена» на правильной базе (14.11). Пробы «этого больше нет» остаются: на
        // удалённой таблице они по-прежнему правда.
        if (c.table && c.mode !== "drop" && (droppedBy.get(`table:${c.table}`) ?? []).some((j) => j > i)) return null;
        if (c.mode === "create") {
          if (dropped.some((j) => j > i)) return null;
          if (created.some((j) => j > i)) return null;
          if (c.kind === "default" && (defaultBy.get(c.key.split("=")[0]) ?? []).some((j) => j > i)) return null;
          if (c.cols && [...c.cols].some((col) => (droppedBy.get(col) ?? []).some((j) => j > i))) return null;
          if (!created.some((j) => j < i)) return c;
          // Объект уже создавался раньше: пробуем различить версии по телу —
          // слово или литерал, которого не было ни в одной прежней версии.
          if (!c.body) return null;
          const earlier = new Set();
          for (const j of created.filter((j) => j < i))
            for (const prev of all[j].cands) if (prev.kind === c.kind && prev.key === c.key && prev.body) for (const t of prev.body) earlier.add(t);
          const fresh = [...c.body].filter((t) => !earlier.has(t)).sort((a, b) => (b.startsWith("'") ? 1 : 0) - (a.startsWith("'") ? 1 : 0) || b.length - a.length);
          if (!fresh.length) return null;
          return { ...c, probe: c.bodyProbe(fresh[0]), pri: c.pri + 0.5, key: `${c.key} (${fresh[0]})` };
        }
        if (c.mode === "drop") {
          if (dropped.some((j) => j !== i)) return null;
          if (created.some((j) => j >= i)) return null;
        }
        // Право, которое позже выдано наоборот (006 выдаёт execute на сид, 085 отзывает), —
        // проба читалась бы как «не применена»: 270 пересоздала функцию, проба 006 съехала
        // на право и упала на правильной базе.
        if (c.kind === "grant") {
          const opposite = c.key.endsWith("=on") ? c.key.replace(/=on$/, "=off") : c.key.replace(/=off$/, "=on");
          if (all.some((other, j) => j > i && other.cands.some((o) => o.kind === "grant" && o.key === opposite))) return null;
        }
        return c;
      })
      .filter(Boolean)
      .sort((a, b) => a.pri - b.pri);
    const pick = usable[0] ?? null;
    return { ...m, pick };
  });
}

// Политики локальной базы (docker) — эталон «что должно быть». Нет докера —
// нет проверки лишнего, и об этом говорится прямо.
function localPolicies() {
  try {
    const out = execSync(
      `docker exec supabase_db_kepwise psql -U postgres -tAc "select tablename || '|' || policyname from pg_policies where schemaname = 'public' order by 1"`,
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    );
    const rows = out.trim().split("\n").filter(Boolean);
    return rows.length ? rows : null;
  } catch {
    return null;
  }
}

function buildQuery(planned, policies) {
  const rows = planned.map((m) => `  (${q(m.version)}, ${q(m.name)}, ${m.pick ? m.pick.probe : "null::boolean"})`);
  const lp = policies ? policies.map((r) => { const [t, n] = r.split("|"); return `  (${q(t)}, ${q(n)})`; }) : null;
  const extra = lp
    ? ` || ' extra_policies=[' || coalesce((select string_agg(p.tablename || '.' || p.policyname, '; ' order by 1) from pg_policies p where p.schemaname = 'public' and not exists (select 1 from lp where lp.t = p.tablename and lp.n = p.policyname)), '') || ']'`
    : "";
  return (
    `-- qa:cloud — сверка облака по объектам, собрано из supabase/migrations (${planned.length} файлов).\n` +
    (lp ? `-- Плюс поиск политик, которых нет в локальной базе (${lp.length} локальных).\n` : `-- Локальная база недоступна: лишние политики облака НЕ проверяются.\n`) +
    `-- После Run: Export → Copy as Markdown, затем в терминале: pbpaste | npm run qa:cloud\n` +
    `with r(version, name, ok) as (values\n${rows.join(",\n")}\n)` +
    (lp ? `,\nlp(t, n) as (values\n${lp.join(",\n")}\n)\n` : `\n`) +
    `select\n` +
    `  count(*) filter (where ok) as applied,\n` +
    `  count(*) filter (where ok = false) as missing,\n` +
    `  coalesce(string_agg(name, ', ' order by version) filter (where ok = false), '—') as missing_names,\n` +
    `  string_agg(version || ':' || coalesce(ok::text, 'null'), ' ' order by version)${extra} as report\n` +
    `from r;\n`
  );
}

// ---------------------------------------------------------------------------

const local = readdirSync(dir)
  .filter((f) => f.endsWith(".sql"))
  .sort()
  .map((f) => ({ file: f, version: f.slice(0, 14), name: f.slice(15, -4), sql: readFileSync(join(dir, f), "utf8") }));
const planned = plan(local);
const policies = localPolicies();
const query = buildQuery(planned, policies);
const unverifiable = planned.filter((m) => !m.pick);

if (process.argv.includes("--sql")) {
  process.stdout.write(query);
  process.exit(0);
}
if (process.argv.includes("--explain")) {
  for (const m of planned) console.log(`${m.name}: ${m.pick ? `${m.pick.mode} ${m.pick.kind} ${m.pick.key}` : "—"}`);
  process.exit(0);
}

if (process.stdin.isTTY) {
  let copied = false;
  if (process.platform === "darwin") {
    try {
      execSync("pbcopy", { input: query });
      copied = true;
    } catch {}
  }
  if (!copied) process.stdout.write(query + "\n");
  console.log(
    `${copied ? "Запрос в буфере обмена" : "Запрос выше"} (${planned.length} миграций, ${unverifiable.length} без проверяемого объекта).` +
      `\nSQL Editor облака → вставить → Run → Export → Copy as Markdown → pbpaste | npm run qa:cloud`,
  );
  if (unverifiable.length) {
    console.log(`\nБез проверяемого объекта (заменена или откачена позже, сид, чистые update) — по слову человека:`);
    for (const m of unverifiable) console.log(`  ${m.file}`);
  }
  process.exit(0);
}

const input = readFileSync(0, "utf8");
const reported = new Map();
for (const m of input.matchAll(/(\d{14}):(true|false|null)/g)) reported.set(m[1], m[2]);
if (!reported.size) {
  console.error("В вводе нет пар вида 20260911100000:true. Это ответ на запрос из `npm run qa:cloud` (Export → Copy as Markdown)?");
  process.exit(2);
}

const extraMatch = /extra_policies=\[(.*?)\]/s.exec(input);
const extraPolicies = extraMatch ? extraMatch[1].split(";").map((x) => x.trim()).filter(Boolean) : null;

const stale = local.filter((m) => !reported.has(m.version));
const missing = local.filter((m) => reported.get(m.version) === "false");
const byWord = local.filter((m) => reported.get(m.version) === "null");
const confirmed = local.filter((m) => reported.get(m.version) === "true");

console.log(`Локально: ${local.length} миграций. Подтверждено объектом: ${confirmed.length}. Без проверяемого объекта: ${byWord.length}.`);
if (stale.length) {
  console.log(`\nВ ответе нет (${stale.length}) — запрос собран до появления файла, собери заново: npm run qa:cloud`);
  for (const m of stale) console.log(`  ${m.file}`);
}
if (missing.length) {
  console.log(`\nНЕ В ОБЛАКЕ (${missing.length}) — отдать пользователю текстом до пуша зависимого кода:`);
  for (const m of missing) console.log(`  ${m.file}`);
}
if (extraPolicies === null) {
  console.log(`\nЛишние политики облака не проверялись: запрос собран без локальной базы (подними docker и собери заново).`);
} else if (extraPolicies.length) {
  console.log(`\nЛИШНИЕ ПОЛИТИКИ В ОБЛАКЕ (${extraPolicies.length}) — их нет ни в одной миграции, снять отдельной миграцией (образец 118):`);
  for (const p of extraPolicies) console.log(`  ${p}`);
} else {
  console.log(`Лишних политик в облаке нет.`);
}
const drift = extraPolicies ? extraPolicies.length : 0;
if (!stale.length && !missing.length && !drift) {
  const last = local[local.length - 1];
  const lastConfirmed = confirmed[confirmed.length - 1];
  const today = new Date().toISOString().slice(0, 10);
  // Раздел «## После выкладки кода» (догоны supabase/post-deploy/*.sql) пишет
  // человек, а не скрипт: переносим его как есть, иначе сверка его сотрёт.
  let manual = "";
  try {
    const prev = readFileSync(stateFile, "utf8");
    const at = prev.indexOf(`\n${MANUAL_HEADING}`);
    if (at >= 0) manual = `\n${prev.slice(at + 1).trimEnd()}\n`;
  } catch {
    // файла ещё нет — переносить нечего
  }
  writeFileSync(
    stateFile,
    `# Состояние облачной базы\n\n` +
      `Обновляется только скриптом \`npm run qa:cloud\` по ответу базы, не руками.\n` +
      `Сверка идёт по объектам (таблицы, колонки, функции, политики, права), а не по\n` +
      `\`supabase_migrations.schema_migrations\`: туда пишет только CLI, а миграции в\n` +
      `облако применяются через SQL Editor.\n\n` +
      `- **Применено по:** \`${last.file}\`\n` +
      `- **Сверено:** ${today} — объектом подтверждено ${confirmed.length} из ${local.length}` +
      (lastConfirmed ? `, последняя подтверждённая \`${lastConfirmed.file}\`` : "") +
      `.\n` +
      (byWord.length
        ? `- **Без проверяемого объекта** (заменена или откачена позже, сид, чистые \`update\`) — по слову человека:\n` +
          byWord.map((m) => `  - \`${m.file}\`\n`).join("")
        : "") +
      `- **Как сверить:** \`npm run qa:cloud\` (запрос ложится в буфер) → SQL Editor → Run →\n` +
      `  Export → Copy as Markdown → \`pbpaste | npm run qa:cloud\`. Скрипт перепишет этот файл сам\n` +
      `  (кроме раздела «${MANUAL_HEADING.slice(3)}» — его ведёт человек).\n` +
      manual,
  );
  console.log(`\nВсе миграции в облаке. Записано в supabase/CLOUD.md.`);
}
process.exit(stale.length || missing.length || drift ? 1 : 0);

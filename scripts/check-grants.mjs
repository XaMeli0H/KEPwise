#!/usr/bin/env node
// scripts/check-grants.mjs — сверка прав в БД с тем, что делает приложение.
//
// Ловит класс ошибок, который не видит ни один из наших тестов: интерфейс
// предлагает действие, а база его не даёт. Именно так вышло с историей
// занятости — кнопка «Удалить» была бы, а `delete` у роли отозван миграцией
// 107, и человек получал бы отказ без объяснения.
//
// Проверяет три вещи:
//   1. Для каждой таблицы, из которой server action удаляет строки, у роли
//      `authenticated` должно быть право DELETE.
//   2. Для тех же таблиц должна существовать политика RLS на DELETE. Право без
//      политики — тихий отказ: `.delete()` возвращает 204 и НОЛЬ строк без
//      ошибки, код считает, что удалил, и идёт дальше. Именно так молчит откат
//      после сбоя в дозаполнении осмотра повреждений.
//   3. У роли `anon` не должно быть INSERT/UPDATE/DELETE нигде: анонимных путей
//      записи в проекте нет, а право без политики — заряженное ружьё.
//
// Важно про пункт 2: таблиц с «право есть, политики нет» в схеме больше сорока,
// и почти все они append-only ПО ЗАМЫСЛУ (журналы, подписи, хеши отчётов).
// Поэтому сверяется ПЕРЕСЕЧЕНИЕ с тем, куда код реально шлёт `.delete()`
// пользовательским клиентом. Без этого сторож выдавал бы сорок строк шума, и
// его перестали бы читать вместе с настоящей находкой.
//
// Запуск: npm run qa:grants (нужен поднятый локальный стек supabase).

import { readdirSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";

const ACTIONS_DIR = "src/lib/actions";
const CONTAINER = process.env.KEPWISE_DB_CONTAINER ?? "supabase_db_kepwise";

/**
 * Таблицы, из которых код удаляет строки ПОЛЬЗОВАТЕЛЬСКИМ клиентом.
 *
 * Клиент различать обязательно: `createAdminClient()` ходит мимо RLS штатно —
 * так работают платформенные действия. Если их не отсеять, сторож ругается на
 * `platform_secrets` и соседей, где политик нет и не должно быть, и настоящая
 * находка тонет в трёх ложных.
 */
function tablesAppDeletesFrom() {
  const found = new Set();
  for (const file of readdirSync(ACTIONS_DIR).filter((f) => f.endsWith(".ts"))) {
    const src = readFileSync(join(ACTIONS_DIR, file), "utf8");
    // Переменные, в которых лежит служебный клиент: `const admin = createAdminClient()`.
    const adminVars = new Set(
      // Присваивание без const/let (`let admin; … admin = createAdminClient()`) — тоже служебный клиент (account.ts, 273).
      [...src.matchAll(/(?:(?:const|let)\s+)?(\w+)\s*=\s*(?:await\s+)?createAdminClient\(/g)].map((m) => m[1]),
    );
    // И параметры помощников с типом служебного клиента: `admin: Admin`, где
    // `type Admin = ReturnType<typeof createAdminClient>` (platform-kepgeo.ts).
    const adminTypes = [
      "ReturnType<typeof createAdminClient>",
      ...[...src.matchAll(/type\s+(\w+)\s*=\s*ReturnType<typeof createAdminClient>/g)].map((m) => m[1]),
    ];
    for (const t of adminTypes) {
      const esc = t.replace(/[.*+?^${}()|[\]\\<>]/g, "\\$&");
      for (const m of src.matchAll(new RegExp(`[(,]\\s*(\\w+)\\s*:\\s*${esc}\\s*[,)]`, "g"))) adminVars.add(m[1]);
      // И объявление с типом до присваивания: `let admin: ReturnType<typeof createAdminClient>;`
      // (employee-data.ts — клиент создаётся в try, чтобы без ключа ответить словами).
      for (const m of src.matchAll(new RegExp(`(?:const|let)\\s+(\\w+)\\s*:\\s*${esc}\\s*[;=]`, "g"))) adminVars.add(m[1]);
    }
    // Цепочка пишется в несколько строк, поэтому смотрим окно после .from(...)
    // до ближайшего `;` — внутри него и должен встретиться .delete().
    for (const m of src.matchAll(/(\w+)\s*\.from\(\s*["'`]([a-z0-9_]+)["'`]\s*\)((?:(?!\.from\()[\s\S])*?)(?=;|\.from\()/g)) {
      const [, receiver, table, tail] = m;
      if (adminVars.has(receiver)) continue;
      if (/\.delete\(\s*\)/.test(tail)) found.add(table);
    }
  }
  return [...found].sort();
}

function query(sql) {
  return execFileSync("docker", ["exec", "-i", CONTAINER, "psql", "-U", "postgres", "-d", "postgres", "-t", "-A", "-F", "|", "-c", sql], {
    encoding: "utf8",
  })
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => line.split("|"));
}

let failed = false;
const fail = (msg) => {
  failed = true;
  console.error("✗", msg);
};

const grants = query(`
  select table_name, grantee, privilege_type
  from information_schema.role_table_grants
  where table_schema = 'public' and grantee in ('anon', 'authenticated')
`);

const has = (table, role, priv) =>
  grants.some((g) => g[0] === table && g[1] === role && g[2] === priv);

// 1. Приложение удаляет — значит, право должно быть.
const deleted = tablesAppDeletesFrom();
console.log(`Таблиц, из которых код удаляет строки: ${deleted.length}`);
for (const table of deleted) {
  // Storage и прочие схемы сюда не попадают — проверяем только public.
  const known = grants.some((g) => g[0] === table);
  if (!known) continue;
  if (!has(table, "authenticated", "DELETE")) {
    fail(`${table}: код делает .delete(), а у authenticated нет права DELETE`);
  }
}

// 2. Право без политики там, куда код реально удаляет.
const policyRows = query(`
  with del_policy as (
    select distinct polrelid from pg_policy
    where polcmd in ('d', '*')
      and (polroles = '{0}'::oid[] or 'authenticated'::regrole::oid = any(polroles))
  )
  select c.relname
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind = 'r'
    and has_table_privilege('authenticated', c.oid, 'DELETE')
    and c.oid not in (select polrelid from del_policy)
`);
const withoutPolicy = new Set(policyRows.map((r) => r[0]));
for (const table of deleted) {
  if (withoutPolicy.has(table)) {
    fail(
      `${table}: код делает .delete(), право DELETE есть, но политики RLS на DELETE нет — ` +
        `удаление молча вернёт ноль строк без ошибки`,
    );
  }
}

// 3. anon не пишет никуда.
const anonWrites = grants
  .filter((g) => g[1] === "anon" && ["INSERT", "UPDATE", "DELETE"].includes(g[2]))
  .map((g) => `${g[0]}:${g[2]}`)
  .sort();
if (anonWrites.length) {
  fail(`у anon есть права на запись (${anonWrites.length}): ${anonWrites.slice(0, 12).join(", ")}${anonWrites.length > 12 ? " …" : ""}`);
}

if (failed) {
  console.error("\nПрава в БД расходятся с тем, что делает приложение.");
  process.exit(1);
}
console.log("✓ Права в БД сходятся с тем, что делает приложение");

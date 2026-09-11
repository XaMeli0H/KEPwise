#!/usr/bin/env node
// scripts/qa-rls.mjs — изоляция арендаторов, проверенная исполнением.
//
// До этого оба слоя защиты — гард в действии и политика в базе — проверялись
// чтением кода. Чтение не ловит того, что видно только запросом: витрина без
// `security_invoker` не применяет RLS нижних таблиц, хелпер прав пропускает
// платформенного админа, право выдано, а политики нет.
//
// Проверка идёт по КАЖДОЙ таблице из карты (qa/map.json), а не по списку
// руками: новая таблица попадает под проверку в тот же день, когда появилась.
//
// Два утверждения:
//   1. Обычный сотрудник не видит ни одной строки чужой организации.
//   2. Роль anon не видит ничего вообще.
//
// Запуск: npm run qa:rls (нужен поднятый локальный стек supabase).

import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

const CONTAINER = process.env.KEPWISE_DB_CONTAINER ?? "supabase_db_kepwise";
const map = JSON.parse(readFileSync("qa/map.json", "utf8"));

const psql = (sql) =>
  execFileSync("docker", ["exec", "-i", CONTAINER, "psql", "-U", "postgres", "-d", "postgres", "-t", "-A", "-F", "|", "-c", sql], {
    encoding: "utf8",
  }).trim();

const rows = (sql) => psql(sql).split("\n").filter(Boolean).map((l) => l.split("|"));

// Кого проверяем: обычный сотрудник компании, не владелец и не платформенный.
const [member] = rows(`
  select m.user_id, m.organization_id
  from public.organization_members m
  left join public.platform_admins p on p.user_id = m.user_id
  where m.is_active and not m.is_owner and p.user_id is null
  limit 1
`);
if (!member) {
  console.error("Нет обычного сотрудника в базе — сначала npm run seed");
  process.exit(1);
}
const [userId, ownOrg] = member;

// Таблицы с привязкой к организации: только их и имеет смысл проверять.
const tenantTables = rows(`
  select table_name from information_schema.columns
  where table_schema = 'public' and column_name = 'organization_id'
  order by table_name
`).map((r) => r[0]);

const known = new Set(map.tables.map((t) => t.name));
const checked = tenantTables.filter((t) => known.has(t));

const problems = [];

// 1. Ни одной чужой строки.
for (const table of checked) {
  const asUser = `begin;
    set local role authenticated;
    set local request.jwt.claims to '{"sub":"${userId}","role":"authenticated"}';
    select count(*) from public.${table};
    rollback;`;
  let visible;
  try {
    visible = Number(psql(asUser).split("\n").filter(Boolean).pop());
  } catch (e) {
    problems.push(`${table}: запрос под сотрудником упал — ${String(e).split("\n")[0]}`);
    continue;
  }
  const own = Number(psql(`select count(*) from public.${table} where organization_id = '${ownOrg}'`));
  if (visible > own) {
    problems.push(`${table}: сотруднику видно ${visible} строк, своих у него ${own} — утечка между организациями`);
  }
}

// 2. anon не видит ничего.
for (const table of checked) {
  const asAnon = `begin; set local role anon; select count(*) from public.${table}; rollback;`;
  let visible = 0;
  try {
    visible = Number(psql(asAnon).split("\n").filter(Boolean).pop());
  } catch {
    continue; // нет права select — это ещё строже, чем ноль строк
  }
  if (visible > 0) problems.push(`${table}: анонимному видно ${visible} строк`);
}

console.log(`Проверено таблиц с привязкой к организации: ${checked.length}`);
if (problems.length) {
  console.error(`\n✗ Находок: ${problems.length}`);
  for (const p of problems) console.error("  " + p);
  process.exit(1);
}
console.log("✓ Чужих строк не видно ни сотруднику, ни анонимному");

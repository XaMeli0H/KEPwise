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

// Таблицы с привязкой к арендатору: только их и имеет смысл проверять.
// Привязка бывает двух видов. `organization_id` — локация или компания;
// `company_id` без `organization_id` — данные, общие для всей компании
// (регламент обслуживания, 143). До 14.09 сторож искал только первую, и обе
// таблицы регламента выпадали из проверки молча (qa/lessons.md, 14.09).
const tenantColumns = new Map();
for (const [table, column] of rows(`
  select table_name, column_name from information_schema.columns
  where table_schema = 'public' and column_name in ('organization_id', 'company_id')
  order by table_name, column_name desc
`)) {
  // organization_id сортируется раньше company_id и выигрывает, если есть обе.
  if (!tenantColumns.has(table)) tenantColumns.set(table, column);
}

const known = new Set(map.tables.map((t) => t.name));
const checked = [...tenantColumns.keys()].filter((t) => known.has(t));
const ownCompany = psql(`select coalesce(parent_id, id) from public.organizations where id = '${ownOrg}'`);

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
  const column = tenantColumns.get(table);
  const ownId = column === "company_id" ? ownCompany : ownOrg;
  const own = Number(psql(`select count(*) from public.${table} where ${column} = '${ownId}'`));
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

const byCompany = checked.filter((t) => tenantColumns.get(t) === "company_id").length;
console.log(`Проверено таблиц с привязкой к арендатору: ${checked.length} (из них только к компании: ${byCompany})`);
if (problems.length) {
  console.error(`\n✗ Находок: ${problems.length}`);
  for (const p of problems) console.error("  " + p);
  process.exit(1);
}
console.log("✓ Чужих строк не видно ни сотруднику, ни анонимному");

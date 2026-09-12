// scripts/gen-rls-policies.mjs — печатает тело миграции 116 из pg_policies
// локальной базы: каждая политика пересоздаётся (drop policy if exists +
// create policy; имена, команды и роли сохраняются) с хелперами-множествами
// вместо булевых функций на каждую строку.
//
// Почему: 12.09 select 322 сотрудников под ролью authenticated стоил 20 мс и
// 2174 обращения к буферам — `current_user_is_active_member(organization_id)`
// и до шести `current_user_has_module(...)` зовутся на КАЖДУЮ строку. Форма
// `organization_id in (select public.member_org_ids())` не ссылается на строку,
// планировщик считает её один раз (hashed SubPlan): 1,3 мс и 144 буфера при
// том же наборе строк.
//
// Таблица замен — в docs/superpowers/plans/2026-09-12-load-readiness.md (Task 2).
// Нетронутые политики печатаются в stderr: их надо прочитать глазами.
//
// Использование: node scripts/gen-rls-policies.mjs >> <файл миграции>
// `rewrite` экспортируется для сторожа scripts/qa-rls-equivalence.mjs.
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export const REPLACEMENTS = [
  [/\bcurrent_user_is_active_member_direct\((\w+)\)/g, "$1 in (select public.member_org_ids_direct())"],
  [/\bcurrent_user_is_active_member\((\w+)\)/g, "$1 in (select public.member_org_ids())"],
  [/\bcurrent_user_has_module\((\w+), '([a-z_]+)'::text\)/g, "$1 in (select public.module_org_ids('$2'))"],
  [/\bcurrent_user_can_edit_module\((\w+), '([a-z_]+)'::text\)/g, "$1 in (select public.edit_org_ids('$2'))"],
  [/\bcurrent_user_is_org_admin_direct\((\w+)\)/g, "$1 in (select public.admin_org_ids_direct())"],
  [/\bcurrent_user_is_org_admin\((\w+)\)/g, "$1 in (select public.admin_org_ids())"],
  [/\bhas_active_support_session\((\w+)\)/g, "$1 in (select public.support_org_ids())"],
  [/(?<!select )\bis_platform_admin\(\)/g, "(select public.is_platform_admin())"],
  [/(?<!select )\bauth\.uid\(\)/g, "(select auth.uid())"],
];

export function rewrite(expr) {
  if (expr == null) return null;
  return REPLACEMENTS.reduce((acc, [re, to]) => acc.replace(re, to), expr);
}

export function psql(sql) {
  return execSync(`docker exec -i supabase_db_kepwise psql -U postgres -v ON_ERROR_STOP=1 -tA`, {
    input: sql,
  }).toString();
}

export function loadPolicies() {
  const json = psql(
    `select coalesce(json_agg(json_build_object('t', tablename, 'n', policyname, 'cmd', cmd, 'roles', roles, 'q', qual, 'w', with_check) order by tablename, policyname), '[]')
       from pg_policies where schemaname = 'public'`,
  );
  return JSON.parse(json);
}

/** Одна политика → SQL (drop + create) или null, если переписывать нечего. */
export function policySql(p) {
  const q = rewrite(p.q);
  const w = rewrite(p.w);
  if (q === p.q && w === p.w) return null;
  const roles = (Array.isArray(p.roles) ? p.roles : String(p.roles).replace(/[{}]/g, "").split(","))
    .map((r) => (r === "public" ? "public" : r))
    .join(", ");
  const cmd = p.cmd.toLowerCase();
  const lines = [`drop policy if exists "${p.n}" on public.${p.t};`, `create policy "${p.n}" on public.${p.t}`, `  for ${cmd} to ${roles}`];
  if (q) lines.push(`  using (${q})`);
  // Для update/all без явного with_check Postgres берёт using и для проверки —
  // печатаем явно, чтобы текст миграции был самодостаточен.
  if (w) lines.push(`  with check (${w})`);
  else if ((cmd === "all" || cmd === "update") && q) lines.push(`  with check (${q})`);
  lines[lines.length - 1] += ";";
  return lines.join("\n");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const policies = loadPolicies();
  const out = [];
  const untouched = [];
  for (const p of policies) {
    const sql = policySql(p);
    if (sql) out.push(sql);
    else untouched.push(`${p.t}.${p.n}`);
  }
  process.stdout.write(out.join("\n\n") + "\n");
  process.stderr.write(
    `policies total: ${policies.length}, rewritten: ${out.length}, untouched: ${untouched.length}\n${untouched.map((u) => "  " + u).join("\n")}\n`,
  );
}

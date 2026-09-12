// scripts/qa-rls-equivalence.mjs — сторож миграции 116: старый и новый текст
// каждой политики исполняются на ОДНИХ строках и обязаны дать одно число.
//
// Счётчик qa-rls-counts.mjs видит только SELECT под пятью аккаунтами;
// `with_check` INSERT/UPDATE и ветка «платформенный админ в сессии поддержки»
// (в сиде platform_support_sessions пуст) не исполнились бы ни разу. Здесь:
//   • под ролью postgres (обходит RLS → считаем по ВСЕМ строкам таблицы),
//     auth.uid() берётся из request.jwt.claims;
//   • для каждого пользователя сида, для qual и with_check отдельно:
//     count(*) where <старое>  против  count(*) where <новое>;
//   • плюс синтетическая сессия поддержки платформенного админа в организации
//     empty@kepwise.local — исполняются support_org_ids/edit_org_ids/admin_org_ids;
//   • новые функции создаются из текста миграции в той же транзакции и всё
//     откатывается — сторож работает и ДО применения 116, и после.
//
// Использование: node scripts/qa-rls-equivalence.mjs supabase/migrations/<116>.sql
import { readFileSync } from "node:fs";
import { loadPolicies, psql, rewrite } from "./gen-rls-policies.mjs";

const migrationPath = process.argv[2];
if (!migrationPath) {
  console.error("usage: node scripts/qa-rls-equivalence.mjs <migration.sql>");
  process.exit(2);
}
const mig = readFileSync(migrationPath, "utf8");
const fnStart = mig.indexOf("create or replace function");
const fnEnd = mig.indexOf("-- ниже: вывод");
if (fnStart < 0 || fnEnd < 0) {
  console.error("в миграции не найден блок функций (create or replace function … -- ниже: вывод)");
  process.exit(2);
}
const functionsSql = mig.slice(fnStart, fnEnd);

const policies = loadPolicies();
const users = JSON.parse(
  psql(`select json_agg(json_build_object('email', email, 'id', id) order by email) from auth.users where email like '%@kepwise.local'`),
);
const platformAdminId = psql(
  `select u.id from auth.users u join public.platform_admins p on p.user_id = u.id order by u.email limit 1`,
).trim();
const emptyOrg = psql(
  `select m.organization_id from public.organization_members m join auth.users u on u.id = m.user_id where u.email = 'empty@kepwise.local' limit 1`,
).trim();
if (!platformAdminId || !emptyOrg) {
  console.error(`нет платформенного админа (${platformAdminId || "—"}) или организации empty@ (${emptyOrg || "—"}) в сиде`);
  process.exit(2);
}

let total = 0;
let diffs = 0;
for (const u of users) {
  const checks = [];
  for (const p of policies) {
    for (const [kind, old] of [
      ["qual", p.q],
      ["check", p.w],
    ]) {
      if (!old) continue;
      const neu = rewrite(old);
      if (neu === old) continue;
      checks.push(
        `select '${p.t}.${p.n}' as pol, '${kind}' as k, (select count(*) from public.${p.t} where ${old}) as o, (select count(*) from public.${p.t} where ${neu}) as n`,
      );
    }
  }
  const sql = [
    "begin;",
    functionsSql,
    `insert into public.platform_support_sessions (admin_user_id, organization_id, reason, expires_at) values ('${platformAdminId}', '${emptyOrg}', 'qa-rls-equivalence', now() + interval '1 hour');`,
    `select set_config('request.jwt.claims', '{"sub":"${u.id}","role":"authenticated"}', true);`,
    checks.join("\nunion all\n") + ";",
    "rollback;",
  ].join("\n");
  const out = psql(sql);
  for (const line of out.trim().split("\n")) {
    const parts = line.split("|");
    if (parts.length !== 4) continue;
    const [pol, k, o, n] = parts;
    total++;
    if (o !== n) {
      diffs++;
      console.error(`DIFF ${u.email} ${pol} ${k}: old=${o} new=${n}`);
    }
  }
}
console.log(`qa:rls-equivalence: пользователей ${users.length}, сравнений ${total}, различий ${diffs}`);
process.exit(diffs ? 1 : 0);

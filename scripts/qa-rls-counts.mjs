// scripts/qa-rls-counts.mjs — сколько строк каждой таблицы видит каждый
// пользователь сида. Снимается ДО миграции политик и ПОСЛЕ: наборы обязаны
// совпасть строка в строку, иначе миграция изменила права (116, 12.09).
// Использование: node scripts/qa-rls-counts.mjs > qa/rls-counts-before.json
import { createClient } from "@supabase/supabase-js";
import { readFileSync } from "node:fs";
import { execSync } from "node:child_process";

const env = Object.fromEntries(
  readFileSync(".env.local", "utf8")
    .split("\n")
    .filter((l) => l.includes("=") && !l.startsWith("#"))
    .map((l) => { const i = l.indexOf("="); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; }),
);
const URL_ = env.NEXT_PUBLIC_SUPABASE_URL;
const KEY = env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const USERS = ["admin@kepwise.local", "petru@kepwise.local", "ciprian@kepwise.local", "eval@kepwise.local", "empty@kepwise.local"];
// Список таблиц — из базы напрямую: pg_tables через PostgREST недоступен.
const tables = execSync(
  `docker exec supabase_db_kepwise psql -U postgres -tAc "select tablename from pg_tables where schemaname='public' order by 1"`,
).toString().trim().split("\n");

const out = {};
for (const email of USERS) {
  const c = createClient(URL_, KEY, { auth: { persistSession: false } });
  // Локальная капча Turnstile с тестовым секретом «всегда pass» — любой токен принимается.
  const { error } = await c.auth.signInWithPassword({ email, password: "kepwise-demo", options: { captchaToken: "XXXX.DUMMY.TOKEN.XXXX" } });
  if (error) { out[email] = { _error: error.message }; continue; }
  out[email] = {};
  for (const t of tables) {
    const { count, error: e } = await c.from(t).select("*", { count: "exact", head: true });
    out[email][t] = e ? `ERR ${e.code}` : count;
  }
}
console.log(JSON.stringify(out, null, 2));

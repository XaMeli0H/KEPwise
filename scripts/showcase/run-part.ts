/**
 * Запустить части «год работы» на уже собранной витринной фирме:
 *   npx tsx scripts/showcase/run-part.ts incidents acts
 *   SHOWCASE_SUFFIX=acts npx tsx scripts/showcase/run-part.ts acts   — на своей копии фирмы
 * Без аргументов — все части по порядку. Только локальный стек.
 */
import { createClient } from "@supabase/supabase-js";
import { existsSync, readFileSync } from "node:fs";
import * as nodeModule from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { fsDemoAssets } from "./assets";
import { SHOWCASE_COMPANY, SHOWCASE_OWNER, SHOWCASE_TIMEZONE } from "./cast";

for (const line of existsSync(".env.local") ? readFileSync(".env.local", "utf8").split("\n") : []) {
  const m = line.match(/^([^#=]+)=(.*)$/);
  if (m) process.env[m[1].trim()] = m[2].trim().replace(/^["']|["']$/g, "");
}
const STUBS: Record<string, string> = {
  "server-only": pathToFileURL(resolve(process.cwd(), "scripts/qa-demo/server-only.cjs")).href,
  "next/headers": pathToFileURL(resolve(process.cwd(), "scripts/qa-demo/next-headers.cjs")).href,
};
type ResolveResult = { url: string; shortCircuit?: boolean; format?: string };
type ResolveHook = (specifier: string, context: unknown, next: (s: string, c: unknown) => ResolveResult) => ResolveResult;
(nodeModule as unknown as { registerHooks: (hooks: { resolve: ResolveHook }) => void }).registerHooks({
  resolve(specifier, context, next) {
    const stub = STUBS[specifier];
    return stub ? { url: stub, shortCircuit: true, format: "commonjs" } : next(specifier, context);
  },
});

const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/.test(url) || !serviceKey) {
  console.error(`run-part works only against the local stack (.env.local), not "${url}"`);
  process.exit(1);
}
const admin = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });

async function main() {
  const { findUserIdByEmail } = await import("../../src/lib/demo/reset");
  const { loadYearContext } = await import("../../src/lib/demo/year/context");
  const { seedDemoYear, YEAR_PARTS } = await import("../../src/lib/demo/year");
  const only = process.argv.slice(2);
  for (const name of only) if (!YEAR_PARTS[name]) throw new Error(`Нет части «${name}». Есть: ${Object.keys(YEAR_PARTS).join(", ")}`);

  const ownerUserId = await findUserIdByEmail(admin, SHOWCASE_OWNER.email);
  if (!ownerUserId) throw new Error(`Нет аккаунта ${SHOWCASE_OWNER.email} — сначала npm run seed:showcase`);
  const { data: heads, error } = await admin.from("organizations").select("id").eq("name", SHOWCASE_COMPANY).is("parent_id", null).eq("is_demo", false);
  if (error) throw new Error(error.message);
  const { data: mine } = await admin
    .from("organization_members")
    .select("organization_id")
    .in("organization_id", (heads ?? []).map((h) => h.id as string))
    .eq("user_id", ownerUserId)
    .eq("is_owner", true)
    .limit(1)
    .maybeSingle();
  if (!mine) throw new Error(`Фирма «${SHOWCASE_COMPANY}» не найдена — сначала npm run seed:showcase`);

  const ctx = await loadYearContext(admin, { companyId: mine.organization_id as string, ownerUserId, timezone: SHOWCASE_TIMEZONE, asset: fsDemoAssets });
  const started = Date.now();
  const result = await seedDemoYear(ctx, only.length ? only : undefined);
  for (const [name, s] of Object.entries(result)) {
    console.log(`\n■ ${name}`);
    console.log("  rows:", JSON.stringify(s.rows));
    if (s.statuses) console.log("  statuses:", JSON.stringify(s.statuses));
    for (const n of s.notes ?? []) console.log("  ·", n);
  }
  console.log(`\n✓ ${SHOWCASE_COMPANY}: ${Object.keys(result).length} частей за ${((Date.now() - started) / 1000).toFixed(1)} с`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

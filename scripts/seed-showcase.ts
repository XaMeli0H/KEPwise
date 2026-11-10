/**
 * npm run seed:showcase — витринная фирма «KEPwise Kurier»: одна на кадры лендинга и App Store.
 *
 * Зачем: до 10.11 кадры снимали с трёх разных фирм (лендинг — «Demo Transport GmbH»,
 * стор — «KEP Pilot», кнопка «Демо» — «KEPwise Demo»), и подвёл именно аккаунт: в чате
 * одно лицо у трёх людей, женское имя с мужским фото, «Online: 1», у всех 0 %.
 *
 * Устройство — два слоя:
 *   1. ОСНОВА — тот же `seedDemoCompany`, что каждую ночь строит публичное демо: год
 *      истории, все модули, даты от сегодняшнего дня. Свои только имена (`cast`);
 *   2. СЛОЙ «ВИТРИНА» (scripts/showcase/layer.ts) — то, чего публичному демо нельзя по
 *      решению владельца от 29.09 или незачем: лица, аккаунты людей с разными правами,
 *      машины на карте KEPgeo;
 *   3. «ГОД РАБОТЫ» (src/lib/demo/year/) — объём, все статусы и заполненные карточки по
 *      разделам; эти части общие с публичным демо.
 *
 * Фирма — ОБЫЧНАЯ, не `is_demo`: у демо закрыты «Команда», KEPgeo и «Безопасность».
 * Каждый запуск собирает её заново (старая удаляется вместе с файлами): даты снова
 * считаются от сегодня, а неделя плана совпадает с неделей съёмки.
 *
 * Вход: SHOWCASE_EMAIL / SHOWCASE_PASSWORD (по умолчанию showcase@kepwise.local /
 * kepwise-showcase). .env.local читается принудительно; против облака не запускается.
 */
import { createClient } from "@supabase/supabase-js";
import { existsSync, readFileSync } from "node:fs";
import * as nodeModule from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { fsDemoAssets } from "./showcase/assets";
import type { DemoTeamAccount } from "../src/lib/demo/year/team";
import {
  SHOWCASE_CAST,
  SHOWCASE_COMPANY,
  SHOWCASE_OWNER,
  SHOWCASE_PASSWORD,
  SHOWCASE_TIMEZONE,
  SHOWCASE_VISITOR,
  showcaseEmail,
} from "./showcase/cast";

function loadEnv() {
  const envPath = resolve(process.cwd(), ".env.local");
  if (!existsSync(envPath)) return;
  for (const line of readFileSync(envPath, "utf8").split("\n")) {
    const m = line.match(/^([^#=]+)=(.*)$/);
    if (m) process.env[m[1].trim()] = m[2].trim().replace(/^["']|["']$/g, "");
  }
}
loadEnv();

// Модули приложения тянут «server-only» и next/headers — подменяем только эти два пакета
// (как scripts/qa-demo.ts).
const STUBS: Record<string, string> = {
  "server-only": pathToFileURL(resolve(process.cwd(), "scripts/qa-demo/server-only.cjs")).href,
  "next/headers": pathToFileURL(resolve(process.cwd(), "scripts/qa-demo/next-headers.cjs")).href,
};
type ResolveResult = { url: string; shortCircuit?: boolean; format?: string };
type ResolveHook = (specifier: string, context: unknown, next: (s: string, c: unknown) => ResolveResult) => ResolveResult;
const { registerHooks } = nodeModule as unknown as { registerHooks: (hooks: { resolve: ResolveHook }) => void };
registerHooks({
  resolve(specifier, context, next) {
    const stub = STUBS[specifier];
    if (stub) return { url: stub, shortCircuit: true, format: "commonjs" };
    return next(specifier, context);
  },
});

const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
if (!url || !serviceKey) {
  console.error("Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env.local");
  process.exit(1);
}
if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/.test(url)) {
  console.error(`seed:showcase runs only against the local stack, not ${url}`);
  process.exit(1);
}

const admin = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });

async function ensureUser(email: string, fullName: string): Promise<string> {
  const { findUserIdByEmail } = await import("../src/lib/demo/reset");
  const existing = await findUserIdByEmail(admin, email);
  if (existing) {
    // Пароль ставим каждый раз: аккаунт мог остаться от прошлого прогона с другим.
    const { error } = await admin.auth.admin.updateUserById(existing, {
      password: SHOWCASE_PASSWORD,
      user_metadata: { full_name: fullName, locale: "de" },
    });
    if (error) throw new Error(`updateUser ${email}: ${error.message}`);
    return existing;
  }
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password: SHOWCASE_PASSWORD,
    email_confirm: true,
    user_metadata: { full_name: fullName, locale: "de" },
  });
  if (error || !data.user) throw new Error(`createUser ${email}: ${error?.message ?? "no user"}`);
  return data.user.id;
}

async function insertOrg(row: Record<string, unknown>): Promise<string> {
  const { data, error } = await admin.from("organizations").insert(row).select("id").single();
  if (error || !data) throw new Error(`organization insert (${String(row.name)}): ${error?.message ?? "no row"}`);
  return data.id as string;
}

/**
 * Удалить прошлую витринную фирму. Она обычная (не `is_demo`), а обычную фирму с площадками
 * база удалить не даёт: `delete_organization_cascade` бережёт заправки, учёт времени и
 * инвентарь площадки (`depot_has_fuel`, `depot_has_inventory`) — это защита настоящих
 * данных. Синтетическую фирму помечаем `is_demo` прямо перед удалением: тот же путь, каким
 * уходит вчерашнее публичное демо. Чтобы под пометку не попала чужая фирма с тем же именем,
 * сверяем владельца: им должен быть аккаунт витрины.
 */
async function removeOldShowcase(
  removeOrgs: (
    admin: typeof import("@supabase/supabase-js").SupabaseClient.prototype,
    orgs: { id: string; parent_id: string | null }[],
    warnings: string[],
  ) => Promise<{ orgs: number; files: number }>,
): Promise<void> {
  const { findUserIdByEmail } = await import("../src/lib/demo/reset");
  const { data: heads, error } = await admin
    .from("organizations")
    .select("id, parent_id")
    .eq("name", SHOWCASE_COMPANY)
    .is("parent_id", null);
  if (error) throw new Error(`old showcase lookup: ${error.message}`);
  if (!heads?.length) return;

  const ownerId = await findUserIdByEmail(admin, SHOWCASE_OWNER.email);
  const headIds = heads.map((o) => o.id as string);
  const { data: owned, error: ownErr } = await admin
    .from("organization_members")
    .select("organization_id")
    .in("organization_id", headIds)
    .eq("user_id", ownerId ?? "00000000-0000-0000-0000-000000000000")
    .eq("is_owner", true);
  if (ownErr) throw new Error(`old showcase owner check: ${ownErr.message}`);
  const mine = new Set((owned ?? []).map((m) => m.organization_id as string));
  const foreign = headIds.filter((id) => !mine.has(id));
  if (foreign.length) {
    throw new Error(
      `Фирма «${SHOWCASE_COMPANY}» (${foreign.join(", ")}) принадлежит не ${SHOWCASE_OWNER.email} — это не витрина, удалять её скрипт не будет`,
    );
  }

  const { data: depots, error: depErr } = await admin.from("organizations").select("id, parent_id").in("parent_id", headIds);
  if (depErr) throw new Error(`old showcase depots: ${depErr.message}`);
  let left = [...(depots ?? []), ...heads] as { id: string; parent_id: string | null }[];
  const { error: flagErr } = await admin
    .from("organizations")
    .update({ is_demo: true })
    .in(
      "id",
      left.map((o) => o.id),
    );
  if (flagErr) throw new Error(`old showcase flag: ${flagErr.message}`);

  // Каскад по году данных на загруженной машине не всегда укладывается в таймаут запроса
  // с первого раза: удалённое не возвращается, поэтому повтор добирает остаток.
  let removed = { orgs: 0, files: 0 };
  let warnings: string[] = [];
  for (let attempt = 1; attempt <= 4 && left.length; attempt++) {
    warnings = [];
    const r = await removeOrgs(admin, left, warnings);
    removed = { orgs: removed.orgs + r.orgs, files: removed.files + r.files };
    const { data: still, error: stillErr } = await admin
      .from("organizations")
      .select("id, parent_id")
      .in(
        "id",
        left.map((o) => o.id),
      );
    if (stillErr) throw new Error(`old showcase recheck: ${stillErr.message}`);
    left = (still ?? []) as { id: string; parent_id: string | null }[];
  }
  console.log(`Старая витринная фирма удалена: организаций ${removed.orgs}, файлов ${removed.files}`);
  if (left.length) {
    for (const w of warnings) console.warn("  ⚠", w);
    throw new Error("Старая витринная фирма удалена не целиком — новая встала бы рядом с её остатками");
  }
}

async function main() {
  const started = Date.now();
  const { removeOrgs } = await import("../src/lib/demo/reset");
  const { seedDemoCompany } = await import("../src/lib/demo/seed");
  const { applyShowcaseLayer, birthdayToday } = await import("./showcase/layer");

  // ── Прошлая витринная фирма — долой, вместе с площадками и файлами ──
  await removeOldShowcase(removeOrgs);

  // ── Аккаунты: владелец и диспетчер нужны основе сразу, остальных заводит слой ──
  const ownerUserId = await ensureUser(SHOWCASE_OWNER.email, SHOWCASE_OWNER.name);
  const userIdFor = (account: DemoTeamAccount) => ensureUser(showcaseEmail(account), account.name);
  // «Посетитель» основы — диспетчер: ему основа отдаёт напоминания и прочтение чата.
  const visitorUserId = await userIdFor(SHOWCASE_VISITOR);

  // ── Компания и две площадки ──
  const now = new Date();
  const base = { is_demo: false, timezone: SHOWCASE_TIMEZONE, carrier: "GLS" };
  const companyId = await insertOrg({ ...base, name: SHOWCASE_COMPANY });
  const depotId = await insertOrg({ ...base, name: "Potsdam", parent_id: companyId });
  const hiddenDepotId = await insertOrg({ ...base, name: "Cottbus", parent_id: companyId });

  try {
    const summary = await seedDemoCompany(admin, {
      companyId,
      depotId,
      hiddenDepotId,
      visitorUserId,
      ownerUserId,
      now,
      cast: SHOWCASE_CAST,
    });
    console.log(
      `Основа засеяна: открытых дней тура ${summary.openTourDays}, ремонты ${summary.repairsSeeded ? "есть" : "НЕ легли"}`,
    );
    const layer = await applyShowcaseLayer(admin, { companyId, depotId, hiddenDepotId, ownerUserId, userIdFor, asset: fsDemoAssets, now });
    console.log(
      `Слой «витрина»: своих лиц ${layer.ownFaces}, временных портретов ${layer.fallbackFaces}, машин на карте ${layer.positions}`,
    );
    if (layer.withoutOwnFace.length) console.log("  Ждут своего лица:", layer.withoutOwnFace.join(", "));

    // ── «Год работы»: объём, все статусы и заполненные карточки по разделам ──
    const { loadYearContext } = await import("../src/lib/demo/year/context");
    const { seedDemoYear } = await import("../src/lib/demo/year");
    const yearCtx = await loadYearContext(admin, { companyId, ownerUserId, timezone: SHOWCASE_TIMEZONE, now, asset: fsDemoAssets });
    // SHOWCASE_PARTS=claims,chat — только названные части (пока остальные в работе).
    const year = await seedDemoYear(yearCtx, process.env.SHOWCASE_PARTS?.split(",").map((x) => x.trim()));
    for (const [name, part] of Object.entries(year)) {
      const total = Object.values(part.rows).reduce((sum, n) => sum + n, 0);
      console.log(`  ${name}: строк ${total}${part.statuses ? ` · ${JSON.stringify(part.statuses)}` : ""}`);
    }
    if (process.env.SHOWCASE_BIRTHDAY_TODAY === "1") {
      await birthdayToday(admin, companyId, now);
      console.log("  День рождения F-02 — сегодня (проход для кадра «день рождения»)");
    }
  } catch (e) {
    // Полусобранную фирму не оставляем: следующий запуск встал бы рядом с её остатками.
    const warnings: string[] = [];
    await removeOrgs(
      admin,
      [
        { id: depotId, parent_id: companyId },
        { id: hiddenDepotId, parent_id: companyId },
        { id: companyId, parent_id: null },
      ],
      warnings,
    );
    for (const w of warnings) console.warn("  ⚠", w);
    throw e;
  }

  console.log(`\n✓ «${SHOWCASE_COMPANY}» готова за ${((Date.now() - started) / 1000).toFixed(1)} с`);
  console.log(`  Вход: ${SHOWCASE_OWNER.email} / ${SHOWCASE_PASSWORD}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

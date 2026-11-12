// src/lib/demo/reset.ts — ночной сброс публичного демо: «собрать, потом подменить» (212).
//
// Порядок (решения после прогулки 29.09):
//   1. учётные записи посетителя и заглушки-владельца есть (создаём, если нет);
//   2. НОВАЯ компания is_demo + площадка «Potsdam» (и «Cottbus», где посетитель не
//      состоит, — видно, как инвентарь прячет чужую локацию) рядом со вчерашней и полный засев;
//      упал засев — полусобранную удаляем, вчерашнее демо остаётся живым (пустота
//      на витрине хуже вчерашних дат);
//   3. посетитель и владелец выходят из старых демо-компаний, platform_secrets
//      указывает на новую (кнопка «Демо» на /login входит туда), момент сброса;
//   4. push-подписки и вторые факторы посетителя стираются (кто-то мог включить 2FA
//      и запереть всех остальных);
//   5. старые демо удаляются (площадки первыми — parent_id on delete restrict) вместе
//      с файлами Storage. С 230 заправки фирмы лежат в голове и ссылаются на машины и
//      карты площадки, а удалить такую площадку база не даёт (`depot_has_fuel`): перед
//      удалением снимаем находки и заправки головы — компания уходит целиком всё равно.
//
// Без «server-only»: этот модуль запускает и `npm run qa:demo` (tsx), и функция Vercel
// (через reset-server.ts). Клиент — служебный, приходит параметром.
import type { SupabaseClient } from "@supabase/supabase-js";
import { randomBytes } from "node:crypto";
import {
  DEMO_AI_MONTHLY_LIMIT,
  DEMO_COMPANY_NAME,
  DEMO_HIDDEN_DEPOT_NAME,
  DEMO_ORG_SECRET,
  DEMO_OWNER_EMAIL,
  DEMO_OWNER_NAME,
  DEMO_RESET_AT_SECRET,
  DEMO_VISITOR_EMAIL,
} from "./constants";
import { DEMO_TIMEZONE, seedDemoCompany, type SeedDemoSummary } from "./seed";
import { removeOrgStorage } from "./storage-cleanup";
import { seedDemoYear } from "./year";
import { loadYearContext, type DemoAssetLoader, type YearPartSummary } from "./year/context";
import { seedDemoTeam, type DemoTeamSummary } from "./year/team";

/** Метка прогона в «Здоровье» платформы. */
export const DEMO_RESET_CRON_JOB = "demo-reset";

export interface DemoResetResult {
  ok: boolean;
  orgId?: string;
  skipped?: string;
  error?: string;
  durationMs: number;
  /** Неудачи уборки старого демо: новое уже живо, но хвост остался. */
  warnings?: string[];
  seed?: SeedDemoSummary;
  /** Люди с входом и лицом (year/team.ts). */
  team?: DemoTeamSummary;
  /** Части «год работы» (year/): сколько строк и в каких статусах легло по разделам. */
  year?: Record<string, YearPartSummary>;
  removedOrgs?: number;
  removedFiles?: number;
}

/** Час по Берлину, когда ночной сброс имеет право работать (крон стучит в 01 и 02 UTC). */
export function isResetHour(now: Date): boolean {
  const hour = Number(
    new Intl.DateTimeFormat("en-GB", { timeZone: DEMO_TIMEZONE, hour: "2-digit", hourCycle: "h23" }).format(now),
  );
  return hour >= 2 && hour <= 5;
}

/** Прошлый сброс старше 20 часов (второй крон — повтор, а не второй сброс за ночь). */
export function resetDue(lastResetAt: string | null, now: Date): boolean {
  if (!lastResetAt) return true;
  const t = Date.parse(lastResetAt);
  return Number.isNaN(t) || now.getTime() - t > 20 * 3_600_000;
}

async function readSecret(admin: SupabaseClient, name: string): Promise<string | null> {
  const { data, error } = await admin.from("platform_secrets").select("value").eq("name", name).maybeSingle();
  if (error) throw new Error(`platform_secrets read: ${error.message}`);
  return (data?.value as string | undefined) ?? null;
}

/** id пользователя по почте: постранично по auth.users (у GoTrue нет поиска по email). */
export async function findUserIdByEmail(admin: SupabaseClient, email: string): Promise<string | null> {
  const target = email.toLowerCase();
  for (let page = 1; page <= 50; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw new Error(`listUsers: ${error.message}`);
    const hit = data.users.find((u) => (u.email ?? "").toLowerCase() === target);
    if (hit) return hit.id;
    if (data.users.length < 200) return null;
  }
  return null;
}

async function ensureUser(admin: SupabaseClient, email: string, fullName: string): Promise<string> {
  const existing = await findUserIdByEmail(admin, email);
  if (existing) return existing;
  const { data, error } = await admin.auth.admin.createUser({
    email,
    // Пароль никто не знает: вход в демо ставит свежий случайный прямо перед входом.
    password: randomBytes(24).toString("base64url"),
    email_confirm: true,
    user_metadata: { full_name: fullName, locale: "de" },
  });
  if (error || !data.user) throw new Error(`createUser ${email}: ${error?.message ?? "no user"}`);
  return data.user.id;
}

async function deleteOrg(admin: SupabaseClient, orgId: string): Promise<void> {
  const { error } = await admin.rpc("delete_organization_cascade", { p_org: orgId });
  if (error) throw new Error(`delete org ${orgId}: ${error.message}`);
}

/**
 * Удалить компании (площадки первыми) и их файлы. Ошибки — в список, не исключением.
 * Экспорт — для пересборки витринной фирмы (scripts/seed-showcase.ts): тот же порядок удаления.
 */
export async function removeOrgs(
  admin: SupabaseClient,
  orgs: { id: string; parent_id: string | null }[],
  warnings: string[],
): Promise<{ orgs: number; files: number }> {
  let removedOrgs = 0;
  let removedFiles = 0;
  // Заправки головы держат площадку (230, `depot_has_fuel`): снимаем их до площадок.
  // Находки ссылаются на заправки — первыми. Служебный ключ: стражи пропускают service_role.
  for (const head of orgs.filter((o) => !o.parent_id)) {
    for (const table of ["fuel_audit_findings", "fuel_transactions"]) {
      const { error } = await admin.from(table).delete().eq("organization_id", head.id);
      if (error) warnings.push(`demo fuel cleanup ${table} ${head.id}: ${error.message}`);
    }
  }
  const ordered = [...orgs.filter((o) => o.parent_id), ...orgs.filter((o) => !o.parent_id)];
  for (const o of ordered) {
    try {
      await deleteOrg(admin, o.id);
      removedOrgs++;
    } catch (e) {
      warnings.push(e instanceof Error ? e.message : String(e));
      continue;
    }
    try {
      removedFiles += await removeOrgStorage(admin, o.id);
    } catch (e) {
      warnings.push(e instanceof Error ? e.message : String(e));
    }
  }
  return { orgs: removedOrgs, files: removedFiles };
}

export async function runDemoReset(
  admin: SupabaseClient,
  /** `asset` — откуда брать файлы демо (лица, фото вещей): у функции Vercel диска нет. Без него демо без фото. */
  opts: { force?: boolean; now?: Date; asset?: DemoAssetLoader } = {},
): Promise<DemoResetResult> {
  const started = Date.now();
  const now = opts.now ?? new Date();
  const done = (r: Omit<DemoResetResult, "durationMs">): DemoResetResult => ({ ...r, durationMs: Date.now() - started });

  try {
    if (!opts.force) {
      if (!isResetHour(now)) return done({ ok: true, skipped: "not_reset_hour" });
      if (!resetDue(await readSecret(admin, DEMO_RESET_AT_SECRET), now)) {
        return done({ ok: true, skipped: "already_reset" });
      }
    }

    const [visitorUserId, ownerUserId] = await Promise.all([
      ensureUser(admin, DEMO_VISITOR_EMAIL, "Demo Besucher"),
      ensureUser(admin, DEMO_OWNER_EMAIL, DEMO_OWNER_NAME),
    ]);

    // ── Новая компания рядом со старой ──
    const { data: company, error: cErr } = await admin
      .from("organizations")
      .insert({
        name: DEMO_COMPANY_NAME,
        is_demo: true,
        timezone: DEMO_TIMEZONE,
        ai_monthly_limit: DEMO_AI_MONTHLY_LIMIT,
        carrier: "GLS",
      })
      .select("id, created_at")
      .single();
    if (cErr || !company) return done({ ok: false, error: `company insert: ${cErr?.message ?? "no row"}` });
    const companyId = company.id as string;
    const createdAt = company.created_at as string;

    const newOrgs: { id: string; parent_id: string | null }[] = [{ id: companyId, parent_id: null }];
    let seed: SeedDemoSummary;
    let team: DemoTeamSummary;
    let year: Record<string, YearPartSummary>;
    try {
      const { data: depot, error: dErr } = await admin
        .from("organizations")
        .insert({
          name: "Potsdam",
          parent_id: companyId,
          is_demo: true,
          timezone: DEMO_TIMEZONE,
          ai_monthly_limit: DEMO_AI_MONTHLY_LIMIT,
          carrier: "GLS",
        })
        .select("id")
        .single();
      if (dErr || !depot) throw new Error(`depot insert: ${dErr?.message ?? "no row"}`);
      newOrgs.unshift({ id: depot.id as string, parent_id: companyId });
      // Вторая площадка, где посетитель НЕ состоит (240): её место инвентаря, комната и
      // вещь ему не видны — «и ещё N мест», «ohne Zugriff» в выгрузке. Заводится здесь, а
      // не в засеве: всё is_demo вне newOrgs ниже считается старым демо и удаляется.
      const { data: hidden, error: hErr } = await admin
        .from("organizations")
        .insert({
          name: DEMO_HIDDEN_DEPOT_NAME,
          parent_id: companyId,
          is_demo: true,
          timezone: DEMO_TIMEZONE,
          ai_monthly_limit: DEMO_AI_MONTHLY_LIMIT,
          carrier: "GLS",
        })
        .select("id")
        .single();
      if (hErr || !hidden) throw new Error(`hidden depot insert: ${hErr?.message ?? "no row"}`);
      newOrgs.unshift({ id: hidden.id as string, parent_id: companyId });
      seed = await seedDemoCompany(admin, {
        companyId,
        depotId: depot.id as string,
        hiddenDepotId: hidden.id as string,
        visitorUserId,
        ownerUserId,
        now,
      });
      // «Год работы» (заказ владельца 10.11): люди с входом и лицом, затем объём, все статусы
      // и заполненные карточки по разделам. Внутри того же try: демо с дырой в разделе хуже
      // вчерашнего, поэтому сбой части роняет весь сброс и вчерашняя фирма остаётся.
      const asset = opts.asset ?? (async () => null);
      team = await seedDemoTeam(admin, {
        companyId,
        ownerUserId,
        // Почта в зарезервированном домене: войти этими аккаунтами нельзя и писем им не уходит.
        userIdFor: (acc) => ensureUser(admin, `${acc.key}.demo@kepwise.invalid`, acc.name),
        asset,
        now,
      });
      year = await seedDemoYear(await loadYearContext(admin, { companyId, ownerUserId, timezone: DEMO_TIMEZONE, now, asset }));
      // Чат пересобран частью «chat»: у посетителя он прочитан до последнего сообщения —
      // сто непрочитанных на первом экране читаются как «меня тут ждали с претензиями».
      const { data: lastMessage } = await admin
        .from("company_chat_messages")
        .select("id, created_at")
        .eq("organization_id", companyId)
        .is("deleted_at", null)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (lastMessage) {
        const { error: readErr } = await admin.from("company_chat_reads").upsert(
          {
            organization_id: companyId,
            user_id: visitorUserId,
            last_read_message_at: lastMessage.created_at,
            last_read_message_id: lastMessage.id,
          },
          { onConflict: "organization_id,user_id" },
        );
        if (readErr) throw new Error(`visitor chat read: ${readErr.message}`);
      }
    } catch (e) {
      // Полусобранную компанию — долой; вчерашнее демо остаётся на витрине.
      const warnings: string[] = [];
      await removeOrgs(admin, newOrgs, warnings);
      const msg = e instanceof Error ? e.message : String(e);
      return done({ ok: false, error: `seed: ${msg}`, warnings: warnings.length ? warnings : undefined });
    }

    // ── Подмена ──
    const newIds = newOrgs.map((o) => o.id);
    const { data: oldRows, error: oldErr } = await admin
      .from("organizations")
      .select("id, parent_id, created_at")
      .eq("is_demo", true)
      .not("id", "in", `(${newIds.join(",")})`)
      .limit(500);
    if (oldErr) throw new Error(`old demo lookup: ${oldErr.message}`);
    const others = (oldRows ?? []) as { id: string; parent_id: string | null; created_at: string }[];
    // Всё, что висит под старой демо-компанией, — тоже старое демо, даже без is_demo
    // (локация, заведённая в обход прав): иначе удаление компании упрётся в
    // parent_id … on delete restrict, и данные прошлых гостей переживут сброс (QA 30.09).
    const oldCompanyIds = others.filter((o) => !o.parent_id).map((o) => o.id);
    if (oldCompanyIds.length) {
      const { data: strays, error: strayErr } = await admin
        .from("organizations")
        .select("id, parent_id, created_at")
        .in("parent_id", oldCompanyIds)
        .eq("is_demo", false)
        .limit(500);
      if (strayErr) throw new Error(`old demo children lookup: ${strayErr.message}`);
      others.push(...((strays ?? []) as typeof others));
    }
    const warnings: string[] = [];
    // Два сброса разом (кнопка платформы в минуту крона): живым остаётся более поздний.
    // Без этого каждый удалил бы компанию другого как «старую», и витрина осталась бы пустой.
    if (others.some((o) => !o.parent_id && Date.parse(o.created_at) > Date.parse(createdAt))) {
      await removeOrgs(admin, newOrgs, warnings);
      return done({ ok: true, skipped: "superseded", warnings: warnings.length ? warnings : undefined });
    }
    const oldOrgs = others;

    if (oldOrgs.length) {
      // Сперва выводим людей из старого демо — вход идёт уже в новое, даже если
      // удаление ниже споткнётся.
      const { error: mErr } = await admin
        .from("organization_members")
        .delete()
        .in(
          "organization_id",
          oldOrgs.map((o) => o.id),
        )
        .in("user_id", [visitorUserId, ownerUserId])
        .select("id");
      if (mErr) warnings.push(`old memberships: ${mErr.message}`);
    }

    const stamp = now.toISOString();
    const { error: sErr } = await admin.from("platform_secrets").upsert(
      [
        { name: DEMO_ORG_SECRET, value: companyId, updated_at: stamp },
        { name: DEMO_RESET_AT_SECRET, value: stamp, updated_at: stamp },
      ],
      { onConflict: "name" },
    );
    if (sErr) throw new Error(`platform_secrets upsert: ${sErr.message}`);

    // Push посетителя: подписки прошлых посетителей не должны получать уведомления демо.
    const { error: pErr } = await admin.from("push_subscriptions").delete().eq("user_id", visitorUserId).select("id");
    if (pErr) warnings.push(`push_subscriptions: ${pErr.message}`);
    // Вторые факторы: включённая кем-то 2FA заперла бы демо для всех следующих.
    const { data: factors, error: fErr } = await admin.auth.admin.mfa.listFactors({ userId: visitorUserId });
    if (fErr) warnings.push(`mfa list: ${fErr.message}`);
    for (const f of factors?.factors ?? []) {
      const { error } = await admin.auth.admin.mfa.deleteFactor({ id: f.id, userId: visitorUserId });
      if (error) warnings.push(`mfa delete: ${error.message}`);
    }
    // Профиль общий для всех посетителей: язык — снова немецкий.
    const { error: prErr } = await admin.from("profiles").update({ locale: "de" }).eq("id", visitorUserId);
    if (prErr) warnings.push(`profile locale: ${prErr.message}`);

    // Ремонты демо — вставки с проглоченной ошибкой (сбой не должен ронять ночной сброс):
    // в журнале сброса он обязан быть виден.
    if (!seed.repairsSeeded) warnings.push("demo repairs: not seeded (see 'demo seed: repairs skipped' in the logs)");
    // История итога месяца в аудите топлива (OPEN 36): строка не легла или повтор порван —
    // сброс идёт дальше, но в журнале сброса это видно.
    warnings.push(...seed.fuel.warnings);

    const removed = await removeOrgs(admin, oldOrgs, warnings);
    return done({
      ok: true,
      orgId: companyId,
      seed,
      team,
      year,
      removedOrgs: removed.orgs,
      removedFiles: removed.files,
      warnings: warnings.length ? warnings : undefined,
    });
  } catch (e) {
    return done({ ok: false, error: e instanceof Error ? e.message : String(e) });
  }
}

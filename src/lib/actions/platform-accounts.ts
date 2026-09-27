"use server";

// Кабинет платформы: сброс второго фактора ЛЮБОМУ аккаунту (U1, /qa 28.09).
//
// Потерянный телефон при включённой 2FA раньше оставлял троих без выхода:
//   • владельца фирмы — его строку в «Команде и правах» не трогает никто;
//   • человека из двух фирм — админ одной фирмы чужой аккаунт не сбрасывает
//     (`userConfinedToCompany`, иначе админ фирмы А снимал бы защиту в фирме Б);
//   • платформенного админа — его вход фирмы не решают.
// Сбросить может только провайдер (решение лида 28.09): владельцу сброс админами
// фирмы НЕ открываем. Порядок: гард платформы с админского хоста → служебный ключ
// → поиск по точному адресу → подтверждение с адресом, фирмами и числом факторов
// на экране → сброс → журнал платформы и журнал каждой фирмы аккаунта.
//
// Свой второй фактор так снять нельзя: угнанный пароль платформенного админа
// снимал бы защиту сам себе. Своё отключают в «Настройках» кодом.
//
// Отдельный файл, а не `platform.ts`: там же живут чужие правки (обнуление
// топлива), а гард и так общий — `@/lib/auth/platform-guard`.
import { createAdminClient } from "@/lib/supabase/admin";
import { buildAuditEvent } from "@/lib/audit/event";
import { authErrorKey } from "@/lib/auth/auth-errors";
import { findUserIdByEmail } from "@/lib/auth/admin-users";
import { requirePlatform } from "@/lib/auth/platform-guard";

export type PlatformTwoFaAccount = {
  userId: string;
  email: string;
  /** Компании аккаунта (головные), по имени — чтобы не сбросить не тому. */
  firms: string[];
  /** Подтверждённые и неподтверждённые факторы — сброс снимает все. */
  factors: number;
  isPlatformAdmin: boolean;
  /** Это сам вызывающий: сброс откажет (своё — в «Настройках» кодом). */
  self: boolean;
};

type Admin = ReturnType<typeof createAdminClient>;

function adminOrNull(): Admin | null {
  try {
    return createAdminClient();
  } catch {
    return null;
  }
}

/** Головные компании аккаунта: членства → организация → её головная. */
async function companiesOf(admin: Admin, userId: string): Promise<{ id: string; name: string }[] | null> {
  const { data: rows, error } = await admin
    .from("organization_members")
    .select("organization_id")
    .eq("user_id", userId);
  if (error) return null;
  const orgIds = [...new Set((rows ?? []).map((r) => r.organization_id as string))];
  if (!orgIds.length) return [];
  const { data: orgs, error: oErr } = await admin
    .from("organizations")
    .select("id, name, parent_id")
    .in("id", orgIds);
  if (oErr) return null;
  const headIds = [...new Set((orgs ?? []).map((o) => ((o.parent_id as string | null) ?? (o.id as string))))];
  const { data: heads, error: hErr } = await admin.from("organizations").select("id, name").in("id", headIds);
  if (hErr) return null;
  return ((heads ?? []) as { id: string; name: string }[]).sort((a, b) => a.name.localeCompare(b.name));
}

/** Найти аккаунт по точному адресу и показать, что именно будет сброшено. */
export async function platformTwoFaLookup(
  email: string,
): Promise<{ ok: true; account: PlatformTwoFaAccount } | { ok: false; error: string }> {
  const session = await requirePlatform();
  const needle = email.trim();
  if (!needle) return { ok: false, error: "platformTwoFaNotFound" };
  const admin = adminOrNull();
  if (!admin) return { ok: false, error: "serviceKeyMissing" };
  const userId = await findUserIdByEmail(needle);
  if (!userId) return { ok: false, error: "platformTwoFaNotFound" };
  const [{ data: found, error: gErr }, factorsRes, companies, { data: platform, error: pErr }] = await Promise.all([
    admin.auth.admin.getUserById(userId),
    admin.auth.admin.mfa.listFactors({ userId }),
    companiesOf(admin, userId),
    admin.from("platform_admins").select("user_id").eq("user_id", userId).maybeSingle(),
  ]);
  if (gErr || !found?.user) return { ok: false, error: "platformTwoFaNotFound" };
  if (factorsRes.error) return { ok: false, error: authErrorKey(factorsRes.error.message) };
  // Не смогли прочитать фирмы — не показываем подтверждение вслепую.
  if (companies === null || pErr) return { ok: false, error: "error" };
  return {
    ok: true,
    account: {
      userId,
      email: found.user.email ?? needle,
      firms: companies.map((c) => c.name),
      factors: factorsRes.data?.factors?.length ?? 0,
      isPlatformAdmin: Boolean(platform),
      self: userId === session.userId,
    },
  };
}

/**
 * Сбросить 2FA аккаунта. `email` — адрес, который платформенный админ видел в
 * подтверждении: сверяем его с аккаунтом, чтобы устаревший экран (аккаунту
 * сменили почту) не сбросил не того.
 */
export async function platformResetTwoFa(
  userId: string,
  email: string,
): Promise<{ ok: true; factors: number } | { ok: false; error: string }> {
  const session = await requirePlatform();
  if (userId === session.userId) return { ok: false, error: "platformTwoFaSelf" };
  const admin = adminOrNull();
  if (!admin) return { ok: false, error: "serviceKeyMissing" };
  const { data: found, error: gErr } = await admin.auth.admin.getUserById(userId);
  if (gErr || !found?.user) return { ok: false, error: "platformTwoFaNotFound" };
  if ((found.user.email ?? "").trim().toLowerCase() !== email.trim().toLowerCase()) {
    return { ok: false, error: "platformTwoFaChanged" };
  }
  const { data, error: lErr } = await admin.auth.admin.mfa.listFactors({ userId });
  if (lErr) return { ok: false, error: authErrorKey(lErr.message) };
  const factors = data?.factors ?? [];
  for (const f of factors) {
    const { error: dErr } = await admin.auth.admin.mfa.deleteFactor({ userId, id: f.id });
    if (dErr) return { ok: false, error: authErrorKey(dErr.message) };
  }

  // Журналы — после сделанного: сбой записи не повод сказать «не получилось»,
  // когда фактор уже снят (как `auditAccess` в team.ts). Громко в лог.
  // Платформа: одна строка без фирмы — аккаунт может жить в нескольких.
  const { error: logErr } = await admin.from("platform_access_log").insert({
    admin_user_id: session.userId,
    organization_id: null,
    action: "two_fa_reset",
    reason: `user ${userId}, factors ${factors.length}`,
  });
  if (logErr) console.error("[platform/two-fa] access log:", logErr.message);
  // Фирмы: тот же след, что оставляет сброс в «Команде и правах» (entity
  // account / two_fa_reset), — админ фирмы видит, что защиту снимала поддержка.
  const companies = await companiesOf(admin, userId);
  if (companies?.length) {
    const { error: auditErr } = await admin.from("audit_log").insert(
      companies.map((c) =>
        buildAuditEvent({
          organizationId: c.id,
          actorId: session.userId,
          entityType: "account",
          entityId: userId,
          action: "two_fa_reset",
          payload: { factors: factors.length, by_platform: true },
        }),
      ),
    );
    if (auditErr) console.error("[platform/two-fa] firm audit:", auditErr.message);
  } else if (companies === null) {
    console.error("[platform/two-fa] firm audit: companies read failed");
  }
  return { ok: true, factors: factors.length };
}

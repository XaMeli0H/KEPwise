"use server";

// Удаление своего аккаунта самим человеком (Профиль → «Удалить аккаунт», 273).
//
// Apple App Review 5.1.1(v): удалить аккаунт можно из самого приложения. Правовая
// сторона та же, что у удаления админом (`deleteMember` в team.ts): вход и личные
// данные учётной записи — человека, кадровая карточка и журналы — работодателя
// (§ 257 HGB, § 147 AO). Поэтому карточка сотрудника остаётся целиком и получает
// отметку «сам удалил аккаунт» (решение владельца 20.10).
//
// Порядок строгий: сначала все проверки и чтения, потом журнал, потом необратимое.
// Половинчатый отказ (членства сняты, учётная запись цела) называем своим кодом —
// fail-closed, как в deleteMember (L, 27.09).
import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { buildAuditEvent } from "@/lib/audit/event";
import { SCOPE_COOKIE } from "@/lib/auth/scope";
import { getSessionContext } from "@/lib/auth/session";
import { verifyOwnPassword } from "@/lib/auth/verify-password";
import { isDemoEmail } from "@/lib/demo/constants";
import { isDemoSession } from "@/lib/demo/guard";
import { PUSH_DEVICE_COOKIE } from "@/lib/push/cookie";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export async function deleteOwnAccount(password: string): Promise<{ ok: false; error: string } | never> {
  // qa-map: self — человек удаляет только себя; чужой аккаунт отсюда не достать.
  const session = await getSessionContext();
  if (!session) return { ok: false, error: "unauthorized" };
  // Демо-аккаунт общий на всех посетителей; платформенный админ — аккаунт платформы,
  // не сотрудника. Кнопки у них нет, это второй слой.
  if (isDemoEmail(session.email) || isDemoSession(session)) return { ok: false, error: "errDemoRestricted" };
  if (session.isPlatformAdmin) return { ok: false, error: "errAccountDeletePlatform" };

  // Пароль — сервисным ключом (M3, 27.09): публичный вход на проде упирается в
  // капчу Turnstile, и любой пароль был бы «неверным».
  const check = await verifyOwnPassword(session.email, password);
  if (check === "wrong") return { ok: false, error: "wrongPassword" };
  if (check === "rate_limited") return { ok: false, error: "loginErrorTooMany" };
  if (check !== "ok") return { ok: false, error: "error" };

  let admin;
  try {
    admin = createAdminClient();
  } catch {
    return { ok: false, error: "serviceKeyMissing" };
  }
  const me = session.userId;

  // Всё, что понадобится, читаем ДО первого необратимого шага.
  const [{ data: memberships, error: mErr }, { data: cards, error: cErr }, { data: blockers, error: bErr }] =
    await Promise.all([
      admin.from("organization_members").select("organization_id, is_owner").eq("user_id", me),
      admin.from("employees").select("id, organization_id").eq("user_id", me),
      admin.rpc("account_delete_blockers", { p_user: me }),
    ]);
  if (mErr || cErr || bErr) {
    console.error("[account/deleteOwn] read failed:", (mErr ?? cErr ?? bErr)?.message);
    return { ok: false, error: "error" };
  }
  // Владелец фирмы: фирму сначала надо передать другому (переключателя владения в
  // продукте нет — через поддержку). Решение владельца 20.10.
  if ((memberships ?? []).some((m) => m.is_owner)) return { ok: false, error: "errAccountDeleteOwner" };

  const keptFor = ((blockers ?? []) as string[]).filter(Boolean);
  const authDeleted = keptFor.length === 0;
  const orgIds = Array.from(new Set((memberships ?? []).map((m) => m.organization_id as string)));
  const cardByOrg = new Map((cards ?? []).map((c) => [c.organization_id as string, c.id as string]));

  // Журнал — до снятия членств и служебным ключом: cookie-клиентом после снятия
  // членств RLS audit_log вставку отвергнет. employeeId в payload — потому что в
  // ветке deleteUser каскад обнулит actor_id, и событие иначе не связать с человеком.
  if (orgIds.length) {
    const { error: auditErr } = await admin.from("audit_log").insert(
      orgIds.map((organizationId) =>
        buildAuditEvent({
          organizationId,
          actorId: me,
          entityType: "account",
          entityId: me,
          action: "account_self_deleted",
          payload: { employeeId: cardByOrg.get(organizationId) ?? null, authDeleted, keptFor },
        }),
      ),
    );
    if (auditErr) {
      console.error("[account/deleteOwn] audit failed:", auditErr.message);
      return { ok: false, error: "error" };
    }
  }

  // Необратимое. Членства — во всех фирмах и локациях разом; зависимые таблицы
  // каскадят или ставят null, триггер organization_members_push_drop снимает push.
  const { error: delErr } = await admin.from("organization_members").delete().eq("user_id", me).select("id");
  if (delErr) {
    console.error("[account/deleteOwn] memberships:", delErr.message);
    // Журнал append-only: событие «сам удалил» уже лежит, а членства целы и человек
    // работает дальше. Второе событие говорит, что удаление не состоялось.
    if (orgIds.length) {
      const { error: abortErr } = await admin.from("audit_log").insert(
        orgIds.map((organizationId) =>
          buildAuditEvent({
            organizationId,
            actorId: me,
            entityType: "account",
            entityId: me,
            action: "account_self_delete_aborted",
            payload: { step: "memberships" },
          }),
        ),
      );
      if (abortErr) console.error("[account/deleteOwn] abort audit:", abortErr.message);
    }
    return { ok: false, error: "error" };
  }
  // Карточки сотрудника остаются; связь с аккаунтом снимается, отметка ставится.
  const { error: empErr } = await admin
    .from("employees")
    .update({ user_id: null, account_self_deleted_at: new Date().toISOString() })
    .eq("user_id", me)
    .select("id");
  if (empErr) {
    console.error("[account/deleteOwn] employees:", empErr.message);
    return { ok: false, error: "errAccountDeleteHalfDone" };
  }
  // Страховка: в ветке «пустышка» каскада от auth.users не будет.
  const { error: pushErr } = await admin.from("push_subscriptions").delete().eq("user_id", me).select("id");
  if (pushErr) console.error("[account/deleteOwn] push:", pushErr.message);

  if (authDeleted) {
    const { error: dErr } = await admin.auth.admin.deleteUser(me);
    if (dErr) {
      console.error("[account/deleteOwn] auth delete failed:", dErr.message);
      return { ok: false, error: "errAccountDeleteHalfDone" };
    }
  } else {
    // Пустышка: на человеке держатся журналы на `restrict` (пробег, топливо,
    // ремонты, жалобы, склад — account_delete_blockers, 200). Войти нельзя, личных
    // данных нет, автор журналов сохранён как идентификатор.
    const [{ data: factors, error: lfErr }, { data: current, error: guErr }] = await Promise.all([
      admin.auth.admin.mfa.listFactors({ userId: me }),
      admin.auth.admin.getUserById(me),
    ]);
    // Fail-closed: без ответа GoTrue «пустышка» вышла бы с именем из приглашения или
    // с живым фактором, а экран сказал бы «удалено» (ревью гардов 20.10).
    if (lfErr || guErr || !current?.user) {
      console.error("[account/deleteOwn] auth read failed:", (lfErr ?? guErr)?.message ?? "no user");
      return { ok: false, error: "errAccountDeleteHalfDone" };
    }
    for (const f of factors?.factors ?? []) {
      const { error: fErr } = await admin.auth.admin.mfa.deleteFactor({ userId: me, id: f.id });
      if (fErr) {
        console.error("[account/deleteOwn] mfa factor:", fErr.message);
        return { ok: false, error: "errAccountDeleteHalfDone" };
      }
    }
    // GoTrue СЛИВАЕТ metadata, а не заменяет: `{}` оставил бы full_name из приглашения
    // (проверено 20.10). Ключ со значением null GoTrue удаляет — поэтому каждый
    // существующий ключ явно в null.
    const wipe = (meta: Record<string, unknown> | undefined) =>
      Object.fromEntries(Object.keys(meta ?? {}).map((k) => [k, null]));
    const { error: uErr } = await admin.auth.admin.updateUserById(me, {
      email: `deleted-${me}@kepwise.invalid`,
      email_confirm: true,
      password: randomBytes(32).toString("base64url"),
      phone: "",
      user_metadata: wipe(current.user.user_metadata),
      app_metadata: wipe(current.user.app_metadata),
      ban_duration: "876000h",
    });
    if (uErr) {
      console.error("[account/deleteOwn] auth shell failed:", uErr.message);
      return { ok: false, error: "errAccountDeleteHalfDone" };
    }
    const { error: pErr } = await admin
      .from("profiles")
      .update({ full_name: "", ai_consent_at: null, ai_consent_revoked_at: new Date().toISOString() })
      .eq("id", me)
      .select("id");
    if (pErr) console.error("[account/deleteOwn] profile:", pErr.message);
  }

  // Та же уборка, что в signOut(): cookie устройства, активной фирмы и «Все локации».
  // Ошибка auth.signOut() после deleteUser (пользователя уже нет) — не отказ.
  const store = await cookies();
  store.delete(PUSH_DEVICE_COOKIE);
  store.delete("kepwise-active-org");
  store.delete(SCOPE_COOKIE);
  const supabase = await createClient();
  await supabase.auth.signOut().catch(() => undefined);
  // Строка «Аккаунт удалён» на экране входа (login/page.tsx читает ?notice=).
  redirect("/login?notice=account_deleted");
}

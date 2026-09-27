// Сессии поддержки платформы — общая механика для действий кабинета
// (`actions/platform.ts`) и смены локации из шапки (`actions/depots.ts`).
//
// Живёт вне файлов с «use server»: экспорт оттуда стал бы вызываемым из
// браузера, а эти помощники доверяют переданному `adminUserId` и проверку
// «кто зовёт» оставляют гарду действия.
//
// Сессия — строка на ОРГАНИЗАЦИЮ (060): запись в депо RLS пропускает по
// `has_active_support_session(<id депо>)`. Проверки уровня компании (197)
// признают сессию на любой локации, построчные — только на своей. Поэтому
// смена локации внутри поддержки открывает сессию и на целевой локации, а
// «Завершить» закрывает все локации компании разом.
import type { createClient } from "@/lib/supabase/server";

type Supabase = Awaited<ReturnType<typeof createClient>>;

/**
 * Открыть режим поддержки, если активного нет. Идемпотентно: повторный вызов
 * при живой сессии ничего не делает, поэтому годится и для входа, и для
 * автопродления из оболочки. `expiresAt` — срок переносимой сессии при смене
 * локации (не дольше 60 минут от старта — check в 060); без него срок ставит БД.
 */
export async function ensureSupportSession(
  supabase: Supabase,
  adminUserId: string,
  orgId: string,
  reason: string,
  expiresAt?: string,
): Promise<boolean> {
  const { data: live } = await supabase
    .from("platform_support_sessions")
    .select("id")
    .eq("admin_user_id", adminUserId)
    .eq("organization_id", orgId)
    .is("ended_at", null)
    .gt("expires_at", new Date().toISOString())
    .limit(1)
    .maybeSingle();
  if (live) return true;

  const { error } = await supabase.from("platform_support_sessions").insert({
    admin_user_id: adminUserId,
    organization_id: orgId,
    reason,
    ...(expiresAt ? { expires_at: expiresAt } : {}),
  });
  // Молчать нельзя: без сессии запись в чужой орге тихо отвергается RLS, и это
  // выглядит как «кнопка не срабатывает».
  if (error) {
    console.error("[platform/ensureSupportSession] insert failed:", orgId, error.message);
    return false;
  }
  await supabase.from("platform_access_log").insert({
    admin_user_id: adminUserId,
    organization_id: orgId,
    action: "support_start",
    reason,
  });
  return true;
}

/**
 * Перенести режим поддержки на соседнюю локацию той же компании (шапка, 27.09).
 * Причина и срок — те же, что у живой сессии на текущей локации: это не новый
 * заход, а продолжение того же. Живой сессии нет — отказ (null): без неё
 * провайдер в чужой фирме только смотрит, а наблюдателю смена по cookie закрыта.
 * Принадлежность целевой локации к той же компании проверяет вызывающий
 * (`session.depots` — строки ИМЕННО этой компании).
 */
export async function carrySupportSession(
  supabase: Supabase,
  adminUserId: string,
  fromOrgId: string,
  toOrgId: string,
): Promise<boolean> {
  const { data: current } = await supabase
    .from("platform_support_sessions")
    .select("reason, expires_at")
    .eq("admin_user_id", adminUserId)
    .eq("organization_id", fromOrgId)
    .is("ended_at", null)
    .gt("expires_at", new Date().toISOString())
    .order("expires_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!current) return false;
  const reason = current.reason as string;
  // Вход в локацию — в журнал клиента, как вход из кабинета (`setActiveOrg`).
  await supabase.from("platform_access_log").insert({
    admin_user_id: adminUserId,
    organization_id: toOrgId,
    action: "enter_org",
    reason,
  });
  return ensureSupportSession(supabase, adminUserId, toOrgId, reason, current.expires_at as string);
}

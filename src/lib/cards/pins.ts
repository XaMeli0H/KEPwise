// PIN топливной карты. Таблица fuel_card_pins закрыта от PostgREST полностью
// (RLS без единой политики, миграция 080) — читать и писать можно только здесь,
// через service-role клиент, и только после проверки прав в server action.
// Каждый ПРОСМОТР пишется в append-only журнал fuel_card_pin_access.
import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";

export async function hasCardPin(orgId: string, cardId: string): Promise<boolean> {
  let admin;
  try {
    admin = createAdminClient();
  } catch {
    return false;
  }
  const { data } = await admin
    .from("fuel_card_pins")
    .select("card_id")
    .eq("organization_id", orgId)
    .eq("card_id", cardId)
    .maybeSingle();
  return !!data;
}

export async function setCardPin(
  orgId: string,
  cardId: string,
  pin: string,
  userId: string,
): Promise<boolean> {
  const admin = createAdminClient();
  const { error } = await admin.from("fuel_card_pins").upsert(
    {
      card_id: cardId,
      organization_id: orgId,
      pin,
      updated_at: new Date().toISOString(),
      updated_by: userId,
    },
    { onConflict: "card_id" },
  );
  return !error;
}

export async function clearCardPin(orgId: string, cardId: string): Promise<boolean> {
  const admin = createAdminClient();
  const { error } = await admin
    .from("fuel_card_pins")
    .delete()
    .eq("organization_id", orgId)
    .eq("card_id", cardId);
  return !error;
}

/**
 * Показать PIN и тут же записать просмотр в журнал.
 *
 * FAIL-CLOSED (ночной аудит 27.09): запись в `fuel_card_pin_access` проверяется, и
 * если она не легла — PIN не отдаётся. Раньше ошибка вставки игнорировалась, и PIN
 * уходил без следа, а комментарий «пишем до возврата» создавал видимость гарантии.
 */
export async function revealCardPin(
  orgId: string,
  cardId: string,
  userId: string,
): Promise<{ pin: string } | { error: "notFound" | "errPinLogFailed" | "error" }> {
  const admin = createAdminClient();
  const { data, error: readErr } = await admin
    .from("fuel_card_pins")
    .select("pin")
    .eq("organization_id", orgId)
    .eq("card_id", cardId)
    .maybeSingle();
  if (readErr) {
    console.error("[cards] pin read:", readErr.message);
    return { error: "error" };
  }
  if (!data) return { error: "notFound" };
  const { data: logged, error } = await admin
    .from("fuel_card_pin_access")
    .insert({ organization_id: orgId, card_id: cardId, user_id: userId })
    .select("id");
  if (error || !logged?.length) {
    console.error("[cards] pin access log:", error?.message ?? "0 rows");
    return { error: "errPinLogFailed" };
  }
  return { pin: data.pin as string };
}

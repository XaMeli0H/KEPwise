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

/** Показать PIN и тут же записать просмотр в журнал. */
export async function revealCardPin(
  orgId: string,
  cardId: string,
  userId: string,
): Promise<string | null> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("fuel_card_pins")
    .select("pin")
    .eq("organization_id", orgId)
    .eq("card_id", cardId)
    .maybeSingle();
  if (!data) return null;
  // Журнал — часть контракта «каждый просмотр виден»; пишем до возврата значения.
  await admin.from("fuel_card_pin_access").insert({
    organization_id: orgId,
    card_id: cardId,
    user_id: userId,
  });
  return data.pin as string;
}

"use server";

// Ставки минималки (§ 5.4 спека): платформа ведёт, фирмы читают. Запись — только
// служебным ключом после requirePlatform(): у таблицы нет политик записи для
// authenticated, а обычный клиент молча потерял бы правку. Только дописывается:
// ошибочную ставку отменяют с причиной (триггер 232 пропускает лишь колонки отмены).

import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { requirePlatform } from "@/lib/auth/platform-guard";
import { createAdminClient } from "@/lib/supabase/admin";
import { isValidRateInput } from "@/lib/worktime/rate-input";

const PATH = "/platform/minimum-wage";

export async function addMinimumWageRate(input: {
  validFrom: string;
  wageCents: number;
  minijobLimitCents: number;
  source: string;
}): Promise<void> {
  const session = await requirePlatform();
  if (!isValidRateInput(input)) throw new ActionError("errWageRateInvalid");
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("minimum_wage_rates")
    .insert({
      valid_from: input.validFrom,
      wage_cents: input.wageCents,
      minijob_limit_cents: input.minijobLimitCents,
      source: input.source.trim().slice(0, 500),
      created_by: session.userId,
    })
    .select("id");
  if (error) {
    // 23505: уникальная дата среди неотменённых ставок.
    if (error.code === "23505") throw new ActionError("errWageRateExists");
    throw new Error(error.message);
  }
  if (!data?.length) throw new ActionError("error");
  await admin.from("platform_access_log").insert({
    admin_user_id: session.userId,
    organization_id: null,
    action: "minimum_wage_add",
  });
  revalidatePath(PATH);
}

export async function voidMinimumWageRate(id: string, reason: string): Promise<void> {
  const session = await requirePlatform();
  const why = reason.trim();
  if (!why) throw new ActionError("errReasonRequired");
  const admin = createAdminClient();
  // Только ещё не отменённая: повторная отмена не перетирает первую причину.
  const { data, error } = await admin
    .from("minimum_wage_rates")
    .update({ voided_at: new Date().toISOString(), voided_by: session.userId, void_reason: why.slice(0, 500) })
    .eq("id", id)
    .is("voided_at", null)
    .select("id");
  if (error) throw new Error(error.message);
  if (!data?.length) throw new ActionError("error");
  await admin.from("platform_access_log").insert({
    admin_user_id: session.userId,
    organization_id: null,
    action: "minimum_wage_void",
  });
  revalidatePath(PATH);
}

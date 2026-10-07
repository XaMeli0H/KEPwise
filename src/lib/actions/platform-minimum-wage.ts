"use server";

// Ставки минималки (§ 5.4 спека): платформа ведёт, фирмы читают. Запись — только
// служебным ключом после requirePlatform(): у таблицы нет политик записи для
// authenticated, а обычный клиент молча потерял бы правку. Только дописывается:
// ошибочную ставку отменяют с причиной (триггер 232 пропускает лишь колонки отмены).

import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { requirePlatform } from "@/lib/auth/platform-guard";
import { createAdminClient } from "@/lib/supabase/admin";
import { isFirstOfMonth, isValidRateInput } from "@/lib/worktime/rate-input";

const PATH = "/platform/minimum-wage";

export async function addMinimumWageRate(input: {
  validFrom: string;
  wageCents: number;
  minijobLimitCents: number;
  source: string;
}): Promise<void> {
  const session = await requirePlatform();
  if (typeof input?.validFrom === "string" && /^\d{4}-\d{2}-\d{2}$/.test(input.validFrom) && !isFirstOfMonth(input.validFrom)) {
    throw new ActionError("errWageRateFirstOfMonth");
  }
  if (typeof input?.source !== "string" || !isValidRateInput(input)) throw new ActionError("errWageRateInvalid");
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
    console.error("[minimum-wage] add:", error.code ?? "", error.message);
    throw new ActionError("errSaveFailed");
  }
  if (!data?.length) throw new ActionError("errSaveFailed");
  // Журнал доступа платформы: не лёг — правка уже сделана, но след обязан остаться в логе.
  const { error: logErr } = await admin.from("platform_access_log").insert({
    admin_user_id: session.userId,
    organization_id: null,
    action: "minimum_wage_add",
  });
  if (logErr) console.error("[minimum-wage] platform_access_log add:", logErr.message);
  revalidatePath(PATH);
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function voidMinimumWageRate(id: string, reason: string): Promise<void> {
  const session = await requirePlatform();
  // Входы server action приходят от клиента как есть: не-строка уронила бы trim() TypeError'ом,
  // а не-uuid — запросом с 22P02 («Ошибка сохранения» вместо понятной причины).
  if (typeof id !== "string" || !UUID_RE.test(id)) throw new ActionError("errRecordGone");
  const why = typeof reason === "string" ? reason.trim() : "";
  if (!why) throw new ActionError("errReasonRequired");
  const admin = createAdminClient();
  // Только ещё не отменённая: повторная отмена не перетирает первую причину.
  const { data, error } = await admin
    .from("minimum_wage_rates")
    .update({ voided_at: new Date().toISOString(), voided_by: session.userId, void_reason: why.slice(0, 500) })
    .eq("id", id)
    .is("voided_at", null)
    .select("id");
  if (error) {
    console.error("[minimum-wage] void:", error.code ?? "", error.message);
    throw new ActionError("errSaveFailed");
  }
  // Ноль строк: ставка уже отменена (или её нет) — первую причину не перетираем.
  if (!data?.length) throw new ActionError("errWorktimeAlreadyVoided");
  const { error: logErr } = await admin.from("platform_access_log").insert({
    admin_user_id: session.userId,
    organization_id: null,
    action: "minimum_wage_void",
  });
  if (logErr) console.error("[minimum-wage] platform_access_log void:", logErr.message);
  revalidatePath(PATH);
}

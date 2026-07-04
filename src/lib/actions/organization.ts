"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { getSessionContext, isAdmin } from "@/lib/auth/session";
import { EUROPE_TIMEZONES } from "@/lib/i18n/datetime";

// Доступ провайдера «по согласию»: клиент включает/выключает поддержку. Только админ-область.
export async function setSupportAccess(enabled: boolean) {
  const session = await getSessionContext();
  if (!session || !isAdmin(session) || !session.organization) throw new Error("Forbidden");
  const supabase = await createClient();
  const { error } = await supabase
    .from("organizations")
    .update({
      support_access_enabled: enabled,
      // Фиксируем момент согласия при включении.
      ...(enabled ? { support_consent_at: new Date().toISOString() } : {}),
    })
    .eq("id", session.organization.id);
  if (error) throw new Error(error.message);
  revalidatePath("/settings");
}

// Принятие Договора обработки данных (AVV/DPA) — только админ-область.
// Фиксируем доказательство (когда, кто, с какого IP) для подотчётности DSGVO.
// Повторное принятие разрешено — просто перезаписываем.
export async function acceptAvv() {
  const session = await getSessionContext();
  if (!session || !isAdmin(session) || !session.organization) throw new Error("Forbidden");

  const forwarded = (await headers()).get("x-forwarded-for");
  const ip = forwarded ? forwarded.split(",")[0]!.trim() || null : null;

  const supabase = await createClient();
  const { error } = await supabase
    .from("organizations")
    .update({
      avv_accepted_at: new Date().toISOString(),
      avv_accepted_by: session.userId,
      avv_accepted_ip: ip,
    })
    .eq("id", session.organization.id);
  if (error) throw new Error(error.message);
  revalidatePath("/settings");
}

// Часовой пояс компании — только админ-область. Принимаем только из списка европейских.
export async function setOrgTimezone(timezone: string) {
  const session = await getSessionContext();
  if (!session || !isAdmin(session) || !session.organization) throw new Error("Forbidden");
  if (!EUROPE_TIMEZONES.some((z) => z.value === timezone)) throw new Error("Invalid timezone");

  const supabase = await createClient();
  const { error } = await supabase
    .from("organizations")
    .update({ timezone })
    .eq("id", session.organization.id);
  if (error) throw new Error(error.message);
  revalidatePath("/", "layout");
}

// Email бюро для отчётов о повреждениях — только админ-область. Пусто = не отправлять.
export async function setDamageReportEmail(email: string) {
  const session = await getSessionContext();
  if (!session || !isAdmin(session) || !session.organization) throw new Error("Forbidden");
  const value = email.trim();
  if (value.length > 320 || (value !== "" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value))) {
    throw new Error("Invalid email");
  }

  const supabase = await createClient();
  const { error } = await supabase
    .from("organizations")
    .update({ damage_report_email: value === "" ? null : value })
    .eq("id", session.organization.id);
  if (error) throw new Error(error.message);
  revalidatePath("/settings");
}

// Периодичность обходов (месяцы) — только админ-область.
export async function setInspectionInterval(months: number) {
  const session = await getSessionContext();
  if (!session || !isAdmin(session) || !session.organization) throw new Error("Forbidden");
  const value = Math.max(1, Math.round(months));

  const supabase = await createClient();
  const { error } = await supabase
    .from("organizations")
    .update({ inspection_interval_months: value })
    .eq("id", session.organization.id);
  if (error) throw new Error(error.message);
  revalidatePath("/settings");
  revalidatePath("/reminders");
  revalidatePath("/inspection");
}

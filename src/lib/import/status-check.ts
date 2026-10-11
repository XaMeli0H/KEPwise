// Статус машины из файла импорта при открытом ремонте (триггер 248, спек 2026-10-11 § 3.7): база
// колонку статуса приводит к ремонтной, остальные колонки строки сохранены. Строка файла не падает
// целиком — человек получает предупреждение по этой строке. Вызывают ПОСЛЕ успешного updateRow.
import type { SupabaseClient } from "@supabase/supabase-js";
import { statusWasHeld } from "@/lib/fleet/status-hold";
import { t, type Locale } from "@/lib/i18n/messages";

/** Текст предупреждения для строки или null, если со статусом всё в порядке. */
export async function importedStatusWarning(
  supabase: SupabaseClient,
  p: { orgId: string; vehicleId: string; requested: string | undefined; label: string; locale: Locale },
): Promise<string | null> {
  if (!p.requested) return null;
  const { data, error } = await supabase
    .from("vehicles")
    .select("status")
    .eq("id", p.vehicleId)
    .eq("organization_id", p.orgId)
    .maybeSingle();
  // Не прочитали — не молчим: статус мог не примениться.
  if (error || !data) return `${p.label}: ${t(p.locale, "importStatusCheckFailed")}`;
  return statusWasHeld(p.requested, data.status) ? `${p.label}: ${t(p.locale, "repairStatusHeldImport")}` : null;
}

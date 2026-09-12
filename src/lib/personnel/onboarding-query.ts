// Пункты приёма на работу из базы. Отдельный модуль, потому что читают их
// трое: экран настройки, карточка сотрудника и напоминания.
import { createClient } from "@/lib/supabase/server";
import type { OnboardingItemRow } from "./onboarding-items";

export async function getOnboardingItems(orgId: string): Promise<OnboardingItemRow[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("onboarding_items")
    .select("id, key, title, sort_order, is_active, is_default, item_group")
    .eq("organization_id", orgId)
    .order("sort_order", { ascending: true });

  return (data ?? []).map((row) => ({
    id: row.id as string,
    key: row.key as string,
    title: (row.title as string) ?? "",
    sortOrder: (row.sort_order as number) ?? 0,
    active: Boolean(row.is_active),
    isDefault: Boolean(row.is_default),
    group: row.item_group === "office" ? "office" : "field",
  }));
}

// Пункты приёма на работу из базы. Отдельный модуль, потому что читают их
// трое: экран настройки, карточка сотрудника и напоминания.
import { createClient } from "@/lib/supabase/server";
import { isJobRole } from "./job-roles";
import { ONBOARDING_GROUPS, type OnboardingGroup, type OnboardingGroupRoles, type OnboardingItemRow } from "./onboarding-items";

export async function getOnboardingItems(orgId: string): Promise<OnboardingItemRow[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("onboarding_items")
    .select("id, key, title, sort_order, is_active, is_default, item_group, introduced_at")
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
    // Когда пункт появился у фирмы (204): освобождает оформленных раньше — `exemptItemKeys`.
    introducedAt: (row.introduced_at as string | null) ?? null,
  }));
}

/**
 * Кому положена каждая колонка чек-листа (171).
 *
 * Строки нет — колонка положена ВСЕМ: так было до всякой настройки, и так
 * заводится новая компания. Пустой массив значит то же самое, поэтому отсутствие
 * строки и пустой список тут неразличимы намеренно.
 *
 * Неизвестную должность (осталась от старого списка) отбрасываем: она никому не
 * соответствует и лишь прятала бы колонку от всех.
 */
export async function getOnboardingGroupRoles(orgId: string): Promise<OnboardingGroupRoles> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("onboarding_group_roles")
    .select("item_group, roles")
    .eq("organization_id", orgId);
  // Отказ выборки — не «настройки нет»: молча вернуть «всем» значило бы показать
  // бухгалтеру операционный лист ровно там, где его выключили.
  if (error) throw new Error(`onboarding group roles: ${error.message}`);

  const out = Object.fromEntries(ONBOARDING_GROUPS.map((g) => [g, [] as string[]])) as OnboardingGroupRoles;
  for (const row of data ?? []) {
    const group = (row.item_group === "office" ? "office" : "field") as OnboardingGroup;
    out[group] = ((row.roles as string[] | null) ?? []).filter(isJobRole);
  }
  return out;
}

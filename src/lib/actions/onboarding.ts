"use server";

// Настройка приёма на работу: список пунктов компании.
//
// Это правила, а не работа с конкретным человеком, поэтому право — админское.
// Удалить можно всё, включая наши восемь: у компании свой процесс, и спорить с
// ним бессмысленно. Кнопка «вернуть исходный набор» существует ровно затем,
// чтобы удаление было не страшным.

import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { createClient } from "@/lib/supabase/server";
import { assertCanWrite, getSessionContext, isAdmin } from "@/lib/auth/session";
import { explainDbError } from "./explain-error";
import { isJobRole } from "@/lib/personnel/job-roles";

async function requireAdmin() {
  const session = await getSessionContext();
  if (!session || !isAdmin(session) || !session.organization) throw new ActionError("Forbidden");
  assertCanWrite(session);
  return session;
}

/**
 * Ключ своего пункта. Латиница из названия плюс хвост — на случай, когда
 * названия совпали или написаны не латиницей (у нас шесть языков, и «Спецовка»
 * даст пустой слаг).
 *
 * Ключ не показывается человеку, но живёт вечно: по нему лежат отметки в
 * `employees.onboarding`. Поэтому он неизменен после создания — переименование
 * названия ключа не трогает.
 */
function customKey(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 24);
  const tail = Math.random().toString(36).slice(2, 8);
  return slug ? `x_${slug}_${tail}` : `x_${tail}`;
}

/**
 * Ответственный обязан быть участником НАШЕЙ организации.
 *
 * Ссылка смотрит на `organization_members(id)` без пары по организации, так что
 * база чужой идентификатор пропустит. Последствия тихие и потому неприятные:
 * пункт перестаёт отмечаться всеми, кроме админа, напоминание уходит на того,
 * кого в организации нет, — и просто исчезает из ленты, включая красное
 * «просрочено». В конфигураторе при этом видно «Никто».
 */
async function cleanResponsible(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  memberId: string | null,
): Promise<string | null> {
  if (!memberId) return null;
  const { data } = await supabase
    .from("organization_members")
    .select("id")
    .eq("id", memberId)
    .eq("organization_id", orgId)
    .eq("is_active", true)
    .maybeSingle();
  return data ? memberId : null;
}

/** Должности отсеиваем по справочнику: чужое значение сделало бы пункт ничьим. */
function cleanRoles(roles: string[]): string[] {
  return [...new Set(roles.filter(isJobRole))];
}

/**
 * Срок пункта приёма — дни, а не годы. Верхняя граница нужна не от вредности:
 * без неё в поле уезжает 999999 (две с половиной тысячи лет), напоминание по
 * такому пункту не сработает никогда, и человек об этом не узнает.
 */
const MAX_DUE_DAYS = 365;

function cleanDueDays(value: number | null): number | null {
  if (value === null || !Number.isFinite(value)) return null;
  const days = Math.round(value);
  if (days <= 0) return null;
  return Math.min(days, MAX_DUE_DAYS);
}

export async function addOnboardingItem(input: {
  title: string;
  roles: string[];
  responsible: string | null;
  dueDays: number | null;
  group?: "field" | "office";
}) {
  const session = await requireAdmin();
  const title = input.title.trim().slice(0, 120);
  if (!title) throw new ActionError("onboardingItemNoTitle");
  const supabase = await createClient();
  const orgId = session.organization!.id;

  // Новый пункт встаёт в конец: порядок задаёт компания, и вклинивать чужую
  // строку в середину списка мы не вправе.
  const { data: last } = await supabase
    .from("onboarding_items")
    .select("sort_order")
    .eq("organization_id", orgId)
    .order("sort_order", { ascending: false })
    .limit(1)
    .maybeSingle();

  const { error } = await supabase.from("onboarding_items").insert({
    organization_id: orgId,
    key: customKey(title),
    title,
    sort_order: ((last?.sort_order as number) ?? 0) + 1,
    roles: cleanRoles(input.roles),
    responsible_member_id: await cleanResponsible(supabase, orgId, input.responsible),
    due_days: cleanDueDays(input.dueDays),
    is_default: false,
    item_group: input.group === "office" ? "office" : "field",
  });
  if (error) throw new Error(explainDbError(error));
  revalidatePath("/settings/onboarding");
}

export async function updateOnboardingItem(input: {
  id: string;
  title?: string;
  roles: string[];
  responsible: string | null;
  dueDays: number | null;
  active: boolean;
  group?: "field" | "office";
}) {
  const session = await requireAdmin();
  const supabase = await createClient();
  const orgId = session.organization!.id;
  const patch: Record<string, unknown> = {
    roles: cleanRoles(input.roles),
    responsible_member_id: await cleanResponsible(supabase, orgId, input.responsible),
    due_days: cleanDueDays(input.dueDays),
    is_active: input.active,
  };
  if (input.group !== undefined) patch.item_group = input.group === "office" ? "office" : "field";
  // Название наших пунктов не трогаем: у них подпись из словаря на шести
  // языках, и вписанный текст сделал бы карточку одноязычной.
  if (input.title !== undefined) patch.title = input.title.trim().slice(0, 120);

  const { error } = await supabase
    .from("onboarding_items")
    .update(patch)
    .eq("id", input.id)
    .eq("organization_id", orgId);
  if (error) throw new Error(explainDbError(error));
  revalidatePath("/settings/onboarding");
}

/**
 * Сколько карточек уже отмечены по этому пункту. Число показываем ПЕРЕД
 * удалением: сама отметка в `employees.onboarding` останется в базе, но из
 * карточек исчезнет, и человек должен понимать масштаб.
 */
export async function countOnboardingItemUsage(itemId: string): Promise<number> {
  const session = await requireAdmin();
  const supabase = await createClient();
  const orgId = session.organization!.id;

  const { data: item } = await supabase
    .from("onboarding_items")
    .select("key")
    .eq("id", itemId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!item) return 0;

  // Отметки лежат в jsonb плоскими ключами; фильтр по ключу делаем на сервере
  // базы, чтобы не тащить в приложение весь штат.
  const { count } = await supabase
    .from("employees")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", orgId)
    .not(`onboarding->>${item.key as string}`, "is", null);
  return count ?? 0;
}

export async function deleteOnboardingItem(itemId: string) {
  const session = await requireAdmin();
  const supabase = await createClient();
  const { error } = await supabase
    .from("onboarding_items")
    .delete()
    .eq("id", itemId)
    .eq("organization_id", session.organization!.id);
  if (error) throw new Error(explainDbError(error));
  revalidatePath("/settings/onboarding");
}

/**
 * Вернуть исходный набор. Восстанавливает удалённые из наших восьми и не
 * трогает пункты компании — «вернуть» здесь значит «доложить недостающее», а
 * не «стереть всё и начать заново».
 */
export async function restoreDefaultOnboardingItems() {
  const session = await requireAdmin();
  const supabase = await createClient();
  const { error } = await supabase.rpc("restore_default_onboarding_items", {
    p_org: session.organization!.id,
  });
  if (error) throw new Error(explainDbError(error));
  revalidatePath("/settings/onboarding");
}
